import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { memoryAdapter } from "better-auth/adapters/memory";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Verdict } from "@mandat/contract";
import { pushOrgKeys } from "@mandat/channels";
import { fakeGitHub } from "@mandat/gate-github";
import { createProxyServer, mintTaskToken } from "@mandat/llm-proxy";
import { beat, buildFixture, claimNext, openDb, orgKeyReader, pgKeyStore, reclaimLost, registerWorker, runDaemonOnce, serveProjectAdds } from "@mandat/worker";
import type { RunTaskInput, RunTaskOutput, WorkerIdentity } from "@mandat/worker";
import { startPostgres } from "../../../../worker/src/online/pg-container.test-helper";
import { postTask } from "./api";
import type { ApiDeps } from "./api";
import { RateLimiter } from "./guard";
import { membership } from "./queries";
import { asService } from "./sql";
import { createOnlineAuth, provisionProfile, sessionUser } from "./online/auth";
import { onlineKeys } from "./online/keys";
import { signUpOnline } from "./online/routes";
import { getSystemStatus } from "./system";

// D-953, step 5 of the cloud core: the online stack end to end on a real Postgres 17 made by deploy/online/migrate.sh.
// The web signs in to the database as mandat_web and the workers as mandat_worker (their own roles, D-926, D-931):
//   sign-up (Better Auth form → the profile's org) → an Anthropic key sealed in the org (Settings → API keys) →
//   "Add project" (queued by the web, cloned by a worker) → a task (POST /api/tasks) → worker A takes it and dies
//   mid-task (claimed, RUNNING, no more heartbeats) → System status says so → worker B takes it back (attempt 2) and
//   finishes it → VERIFIED, one task_retry in the ledger, and the run's one LLM call reached the fake upstream through
//   the real llm-proxy with the profile's own key — never the key itself in the agent's hands, only an mdt_ token.
// The agent is the fake run (no sandbox; the sandbox path with the same proxy is org-keys-e2e.test.ts and the Docker
// tests of the worker). Better Auth's tables are in memory here (its pg adapter is Better Auth's own business); the
// profile it makes is provisioned into Postgres exactly as online (provisionProfile).
const NAME = `mandat-pgstack-${process.pid}`;
const PASSWORD = "correct-horse-battery-staple"; // test value only
const WEB_PW = randomBytes(12).toString("hex"); // test values only, for this throw-away database
const WORKER_PW = randomBytes(12).toString("hex");
const KEY = ["sk", "ant", "test", randomBytes(18).toString("base64url")].join("-"); // test value only
const KEK = randomBytes(32);
const BASE = "http://online.test";
let pgc: { url: string; stop(): void };
let webPool: pg.Pool;
const workerDbs: ReturnType<typeof openDb>[] = [];
const servers: http.Server[] = [];
let home: string;

const url = (user: string, pw: string) => pgc.url.replace("postgres:postgres@", `${user}:${pw}@`);
async function listen(s: http.Server): Promise<number> {
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  return (s.address() as AddressInfo).port;
}

beforeAll(async () => {
  pgc = startPostgres(NAME);
  const admin = openDb(pgc.url);
  for (let k = 0; k < 60; k++) {
    try {
      await admin.query("select 1");
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  await admin.end();
  const root = path.resolve(import.meta.dirname, "../../../../..");
  const m = spawnSync("docker", ["run", "--rm", "--network", `container:${NAME}`, "-e", "PGHOST=127.0.0.1", "-e", "PGUSER=postgres", "-e", "PGPASSWORD=postgres", "-e", "PGDATABASE=postgres",
    "-e", "MANDAT_WEB_DB_PASSWORD", "-e", "MANDAT_WORKER_DB_PASSWORD",
    "-v", `${path.join(root, "supabase")}:/mandat/supabase:ro`, "-v", `${path.join(root, "deploy/online")}:/mandat/bin:ro`, "postgres:17.6-alpine", "sh", "/mandat/bin/migrate.sh"],
  { encoding: "utf8", env: { ...process.env, MANDAT_WEB_DB_PASSWORD: WEB_PW, MANDAT_WORKER_DB_PASSWORD: WORKER_PW } });
  expect(m.stdout, m.stderr).toContain("migrations up to date");
  webPool = new pg.Pool({ connectionString: url("mandat_web", WEB_PW), max: 4 });
  home = mkdtempSync(path.join(os.tmpdir(), "mandat-stack-"));
}, 300_000);
afterAll(async () => {
  for (const s of servers) await new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); });
  for (const d of workerDbs) await d.end().catch(() => undefined);
  await webPool?.end().catch(() => undefined);
  pgc?.stop();
  if (home) rmSync(home, { recursive: true, force: true });
});

describe("the online stack end to end (D-953, docker)", () => {
  it("sign-up → key → project → task → worker A dies mid-task → worker B finishes it: VERIFIED, paid with the profile's key", async () => {
    // --- the fake Anthropic API and the real proxy (org mode, no operator key)
    const seen: string[] = [];
    const upstream = await listen(http.createServer((req, res) => {
      seen.push(String(req.headers["x-api-key"]));
      req.resume();
      req.on("end", () => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [{ type: "text", text: "done" }], stop_reason: "end_turn", usage: { input_tokens: 1000, output_tokens: 100 } })));
    }));
    const secret = randomBytes(32);
    mkdirSync(path.join(home, "proxy"), { recursive: true });
    const secretPath = path.join(home, "proxy", "secret");
    writeFileSync(secretPath, secret);
    const proxy = createProxyServer({ secret, apiKey: "", upstream: `http://127.0.0.1:${upstream}`, usageLogPath: path.join(home, "proxy-usage.jsonl"), allowHttpUpstream: true, orgKeys: { operatorFallback: false } });
    const inference = await listen(proxy.inference);
    const adminPort = await listen(proxy.admin);

    // --- 1. sign-up: the web's form → Better Auth → the profile and its org in Postgres (as mandat_web)
    const auth = createOnlineAuth({ database: memoryAdapter({ user: [], session: [], account: [], verification: [] }), secret: "test-secret-not-real-0123456789abcdef0123456789", baseURL: BASE, github: null, provision: (p) => provisionProfile(webPool, p) });
    const signup = await signUpOnline(auth, new Request(`${BASE}/api/auth/signup`, { method: "POST", headers: { origin: BASE, "x-forwarded-for": "192.0.2.10" }, body: new URLSearchParams({ name: "Ана", email: "ana@stack.test", password: PASSWORD }) }));
    expect(signup.status).toBe(303);
    const cookie = signup.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const uid = (await sessionUser(auth, new Headers({ cookie }))) ?? "";
    expect(uid).toMatch(/^[0-9a-f-]{36}$/);
    const org = (await membership(webPool, uid))?.org_id ?? "";
    expect(org).toMatch(/^[0-9a-f-]{36}$/);
    const who = () => Promise.resolve({ uid, org });

    // --- the two workers (one disk: they share the mirrors), as mandat_worker
    const wdb = () => {
      const d = openDb(url("mandat_worker", WORKER_PW));
      workerDbs.push(d);
      return d;
    };
    const A: WorkerIdentity = { id: "w_stackAAAAAA", host: "vps-1", storage: "vps-1", version: "0.1.0", capacity: 1 };
    const B: WorkerIdentity = { id: "w_stackBBBBBB", host: "vps-1", storage: "vps-1", version: "0.1.0", capacity: 1 };
    const dbA = wdb();
    const dbB = wdb();
    await registerWorker(dbA, A);
    await registerWorker(dbB, B);

    // --- 2. the key: Settings → API keys (sealed under the KEK in the org)
    const keys = onlineKeys({ db: webPool, kek: KEK, who, projectWaitMs: 20_000 });
    const added = await keys.addConnection({ provider: "anthropic", key: KEY, models: ["claude-sonnet-5-5"], defaultModel: "claude-sonnet-5-5" });
    expect(added).not.toBeNull();
    expect(JSON.stringify(added)).not.toContain(KEY);

    // --- 3. "Add project": the web queues it and waits; worker B clones it (github.com stood in for by the demo mirror)
    const fx = buildFixture({ repoRoot: path.resolve(import.meta.dirname, "../../../../.."), mandatHome: home, force: false, name: "demo-shop" });
    const serving = (async () => {
      for (let k = 0; k < 100; k++) {
        if (await serveProjectAdds({ db: dbB, home, kek: KEK, source: () => fx.mirror, storage: B.storage })) return;
        await new Promise((r) => setTimeout(r, 100));
      }
    })();
    const project = await keys.addProjectUrl?.("https://github.com/ana/shop");
    await serving;
    expect(project).toMatchObject({ ok: true });
    const svc = <T>(q: string, p: unknown[]) => asService(webPool, async (sql) => (await sql.query<T>(q, p)).rows);
    const repo = (await svc<{ storage: string }>("select storage from public.repos where org_id = $1::uuid", [org]))[0];
    expect(repo?.storage).toBe("vps-1");

    // --- 4. the task: POST /api/tasks as the signed-in profile
    const csrf = "c".repeat(43);
    const deps: ApiDeps = { db: webPool, user: () => Promise.resolve(uid), secondFactor: () => Promise.resolve(null), createLimiter: new RateLimiter(10, 60_000) };
    const created = await postTask(new Request("http://localhost:3000/api/tasks", { method: "POST", headers: { host: "localhost:3000", origin: "http://localhost:3000", cookie: `mandat_csrf=${csrf}`, "x-mandat-csrf": csrf, "content-type": "application/json" }, body: JSON.stringify({ type: "free", agent: "claude", text: "Fix the discount over 50" }) }), deps);
    expect(created.status, await created.clone().text()).toBeLessThan(300);
    const task = (await svc<{ id: string }>("select id from public.tasks where org_id = $1::uuid", [org]))[0]?.id ?? "";
    expect(task).not.toBe("");

    // --- 5. worker A takes it and dies mid-task: claimed, RUNNING, its heartbeat stops
    expect(await claimNext(dbA, { worker: A.id, storage: A.storage })).toBe(task);
    await dbA.query("update public.tasks set state = 'RUNNING', seq = seq + 1 where id = $1", [task]);
    await dbA.query("update private.workers set beat_at = now() - interval '2 minutes' where id = $1", [A.id]);
    // the person's System status: one worker online (B), A's silence shows
    const st = (await (await getSystemStatus(new Request("http://localhost:3000/api/status"), deps)).json()) as { health: string; status: { workers_online: number } };
    expect(st.status.workers_online).toBe(1);

    // --- 6. worker B takes the dead worker's task back and runs it to a verdict
    await beat(dbB, B.id, { running: 0, proxyOk: true });
    expect((await reclaimLost(dbB, { self: B.id })).map((x) => [x.task_id, x.kind, x.from])).toEqual([[task, "requeued", A.id]]);
    const agentSaw: string[] = [];
    const run = async (i: RunTaskInput): Promise<RunTaskOutput> => {
      // the fake agent: the run's keys go to the proxy, the agent gets a token for this org and makes one call
      if (!i.orgKeys) throw new Error("no org keys for the run");
      await pushOrgKeys({ proxyAdminUrl: `http://127.0.0.1:${adminPort}`, secretPath, org: i.orgKeys });
      const runId = `r_${"0123456789ABCDEFGHJKMNPQRS".split("").sort(() => Math.random() - 0.5).join("")}`;
      const token = mintTaskToken(secret, { t: task, r: runId, a: 1, e: Math.floor(Date.now() / 1000) + 3600, b: 1, n: randomBytes(8).toString("hex"), o: i.orgKeys.id });
      agentSaw.push(token);
      const r = await fetch(`http://127.0.0.1:${inference}/v1/messages`, { method: "POST", headers: { "x-api-key": token, "content-type": "application/json", "anthropic-version": "2023-06-01" }, body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }] }) });
      expect(r.status).toBe(200);
      await r.text();
      const attempt = (await dbB.query<{ attempt: number }>("select attempt from public.tasks where id = $1", [task])).rows[0]?.attempt ?? 0;
      const runDir = path.join(home, "runs", runId);
      mkdirSync(path.join(runDir, "export"), { recursive: true });
      writeFileSync(path.join(runDir, "export", "diff.patch"), "diff --git a/src/cart.ts b/src/cart.ts\n");
      const verdict = Verdict.parse({
        run_id: runId, task_id: task, attempt, agent: "claude", result: "VERIFIED", reasons: [],
        evidence: [{ detector: "D1.base_tests", phase: 1, status: "pass", summary: "20/20", data: {}, source: "sandbox:verify", agent_visible: true }],
        contract_hash: `sha256:${"a".repeat(64)}`, base_sha: fx.sha, tree_sha: "b".repeat(40), diff_hash: `sha256:${"c".repeat(64)}`, integrity: "ok",
        usage: { usd: 0.01, input_tokens: 1000, output_tokens: 100, requests: 1 }, timings_ms: { provision: 0, install: 0, agent: 0, export: 0, verify: 0, verdict: 0, total: 0 }, created_at: new Date().toISOString(),
      });
      return { verdict, exit: 0, runDir, ledger: { from: 1, to: 3 }, agentExit: 0 };
    };
    const orgKeys = orgKeyReader({ MANDAT_ORG_KEYS: "1" }, (o) => pgKeyStore(dbB, o, KEK));
    expect(await runDaemonOnce({ db: dbB, home, gh: fakeGitHub({ repos: { "ana/shop": {} } }), ghRepo: "ana/shop", run, ...(orgKeys ? { orgKeys } : {}), claimAs: { worker: B.id, storage: B.storage } })).toBe(task);

    // --- the outcome, as the person's org sees it (read through the web's own role switch)
    const t = (await svc<{ attempt: number; last_result: string; retry_reason: string }>("select attempt, last_result, retry_reason from public.tasks where id = $1", [task]))[0];
    expect(t).toMatchObject({ attempt: 2, last_result: "VERIFIED", retry_reason: "worker_lost" });
    const v = await svc<{ attempt: number; result: string }>("select attempt, result from public.verdicts where task_id = $1", [task]);
    expect(v).toEqual([{ attempt: 2, result: "VERIFIED" }]);
    const retries = await svc<{ payload: { worker: string } }>("select payload from public.ledger where task_id = $1 and kind = 'task_retry'", [task]);
    expect(retries.map((r) => r.payload.worker)).toEqual([A.id]);
    // paid with the profile's own key, which the agent never held
    expect(seen).toEqual([KEY]);
    expect(agentSaw.every((x) => x.startsWith("mdt_") && !x.includes(KEY))).toBe(true);
    // the dead worker is fenced: if it came back it would hear 'stopped'
    expect(await beat(dbA, A.id, { running: 1, proxyOk: null })).toBe("stopped");
  });
});
