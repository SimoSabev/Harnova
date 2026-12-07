import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { imageTags, realDockerRunner } from "@mandat/sandbox";
import { infraUserFor } from "@mandat/verify";
import { buildFixture } from "../fixtures.js";
import { repoRoot } from "../testing.js";
import { openDb } from "./db.js";
import type { Db } from "./db.js";
import { pgKeyStore } from "./keys.js";
import { startPostgres } from "./pg-container.test-helper.js";

// D-1040, D-1044: the hosted worker runs a REAL task, the way a server runs it. Nothing here is faked but the agent (a
// fake from packages/agents/fakes that makes one real model call) and Anthropic's API (a fake upstream that records the
// key it gets):
//   - Postgres 17 made by deploy/online/migrate.sh; the workers sign in as mandat_worker (D-931)
//   - llm-proxy started from deploy/docker-compose.worker.yml (org mode, no operator key; its secret in MANDAT_HOME)
//   - two `mandat worker` processes on this host with the environment deploy/worker/worker-env.sh makes, each running
//     its task in the real sandbox behind the real egress gate, on the shop fixture
// The org's key is sealed in the database (as the web's Settings → API keys does). Worker A takes the task, its agent
// calls the model through gate → proxy → upstream, and A is killed (SIGKILL) mid-run. Worker B sees A's heartbeat stop
// (45 s), takes the task back as attempt 2 (D-940) and finishes it: VERIFIED, one task_retry naming A, and the upstream
// saw only the org's key — the agent only ever had its mdt_ token.
const PID = process.pid;
const PG = `mandat-pghosted-${PID}`;
const PROJECT = `mandat-e2e-hosted-${PID}`;
const ALIAS = `mandat-e2e-proxy-${PID}`;
const ORG = "e2e00000-0000-4000-8000-000000000001";
const REPO = "e2e00000-0000-4000-8000-000000000002";
const TASK = "t_hosted_real";
const KEY = ["sk", "ant", "test", randomBytes(18).toString("base64url")].join("-"); // test value only
const KEK = randomBytes(32).toString("hex"); // test value only
const WORKER_PW = randomBytes(12).toString("hex");
const WEB_PW = randomBytes(12).toString("hex");
const docker = (...a: string[]) => spawnSync("docker", a, { encoding: "utf8" });

let pg: { url: string; stop(): void };
let admin: Db;
let home = "";
let envFile = "";
let overlay = "";
let upstream: http.Server;
const seen: string[] = [];
const procs: ChildProcess[] = [];
const ports = { admin: 0, inference: 0, a: 0, b: 0, pg: 0 };

async function freePort(): Promise<number> {
  const s = http.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  const p = (s.address() as AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return p;
}
const compose = (...a: string[]) => spawnSync("docker", ["compose", "-p", PROJECT, "--env-file", envFile, "-f", path.join(repoRoot, "deploy/docker-compose.worker.yml"), "-f", overlay, ...a], { encoding: "utf8", timeout: 300_000 });

/** The worker's environment exactly as deploy/worker/worker-env.sh writes it for the systemd unit, plus this test's name. */
function workerEnv(host: string, port: number): Record<string, string> {
  const out = path.join(home, `worker-${host}.env`);
  const r = spawnSync("sh", [path.join(repoRoot, "deploy/worker/worker-env.sh"), envFile, out], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", MANDAT_HOME: home } });
  expect(r.status, r.stderr).toBe(0);
  const env = Object.fromEntries(readFileSync(out, "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  return {
    ...env,
    MANDAT_WORKER_HOST: host,
    MANDAT_WEBHOOK_PORT: String(port),
    // the jobs that would start other containers or reach the internet stay off in the test
    MANDAT_RESEARCH: "0", MANDAT_CHAT: "0", MANDAT_BASELINE: "0", MANDAT_MCP_VET: "0", MANDAT_EVOLVE_BENCH: "0", MANDAT_MEMORY_ABLATION: "0",
    HOME: process.env.HOME ?? os.homedir(), PATH: process.env.PATH ?? "", TMPDIR: os.tmpdir(),
    ...(process.env.DOCKER_HOST ? { DOCKER_HOST: process.env.DOCKER_HOST } : {}),
  };
}
function startWorker(host: string, port: number): ChildProcess {
  const log = createWriteStream(path.join(home, `worker-${host}.log`));
  const p = spawn("node", [path.join(repoRoot, "packages/cli/dist/main.js"), "worker"], { cwd: repoRoot, env: workerEnv(host, port), stdio: ["ignore", "pipe", "pipe"] });
  p.stdout?.pipe(log);
  p.stderr?.pipe(log);
  procs.push(p);
  return p;
}
async function until<T>(what: string, ms: number, f: () => Promise<T | null | undefined | false>): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f().catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}; logs in ${home}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

beforeAll(async () => {
  pg = startPostgres(PG);
  admin = openDb(pg.url);
  await until("postgres", 60_000, async () => (await admin.query("select 1"), true));
  await admin.query("create database mandat");
  const m = spawnSync("docker", ["run", "--rm", "--network", `container:${PG}`, "-e", "PGHOST=127.0.0.1", "-e", "PGUSER=postgres", "-e", "PGPASSWORD=postgres", "-e", "PGDATABASE=mandat",
    "-e", "MANDAT_WEB_DB_PASSWORD", "-e", "MANDAT_WORKER_DB_PASSWORD",
    "-v", `${path.join(repoRoot, "supabase")}:/mandat/supabase:ro`, "-v", `${path.join(repoRoot, "deploy/online")}:/mandat/bin:ro`, "postgres:17.6-alpine", "sh", "/mandat/bin/migrate.sh"],
  { encoding: "utf8", env: { ...process.env, MANDAT_WEB_DB_PASSWORD: WEB_PW, MANDAT_WORKER_DB_PASSWORD: WORKER_PW } });
  expect(m.stdout, m.stderr).toContain("migrations up to date");
  await admin.end();
  admin = openDb(pg.url.replace(/\/postgres$/, "/mandat"));
  ports.pg = Number(/:(\d+)\/postgres$/.exec(pg.url)?.[1]);

  // the fake Anthropic API, reachable from the proxy container (host.docker.internal)
  upstream = http.createServer((req, res) => {
    seen.push(String(req.headers["x-api-key"]));
    req.resume();
    req.on("end", () => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 100, output_tokens: 10 } })));
  });
  await new Promise<void>((r) => upstream.listen(0, "0.0.0.0", () => r()));

  // the worker's folder on this host, the proxy's secret in it (as deploy.sh makes it), the operator's env file
  home = mkdtempSync(path.join(os.tmpdir(), "mandat-hosted-"));
  mkdirSync(path.join(home, "proxy"), { recursive: true });
  writeFileSync(path.join(home, "proxy", "secret"), randomBytes(32), { mode: 0o600 });
  ports.admin = await freePort();
  ports.inference = await freePort();
  ports.a = await freePort();
  ports.b = await freePort();
  const user = (await infraUserFor(realDockerRunner())).user;
  envFile = path.join(home, "operator.env");
  writeFileSync(envFile, [
    `MANDAT_WORKER_DB_PASSWORD=${WORKER_PW}`, `MANDAT_PG_PORT=${ports.pg}`, `MANDAT_KEK=${KEK}`, "MANDAT_STORAGE_ID=e2e-disk",
    `MANDAT_PROXY_ADMIN_PORT=${ports.admin}`, `MANDAT_PROXY_INFERENCE_PORT=${ports.inference}`, `MANDAT_GATE_LLM_PROXY=${ALIAS}`,
    // what deploy.sh exports for compose
    `MANDAT_HOME=${home}`, `MANDAT_INFRA_USER=${user}`, `MANDAT_LLM_PROXY_IMAGE=${(await imageTags(repoRoot)).proxy}`,
    "MANDAT_DB_HOST=unused", "MANDAT_DB_ADMIN_USER=unused", "MANDAT_DB_ADMIN_PASSWORD=unused", "MANDAT_WEB_DB_PASSWORD=unused", "MANDAT_SEARXNG_SECRET=unused",
  ].join("\n") + "\n", { mode: 0o600 });
  // only the upstream differs from production: the fake API on this host instead of api.anthropic.com
  overlay = path.join(home, "compose.test.yml");
  writeFileSync(overlay, `services:\n  llm-proxy:\n    environment:\n      MANDAT_UPSTREAM_ANTHROPIC: "http://host.docker.internal:${(upstream.address() as AddressInfo).port}"\n      MANDAT_PROXY_ALLOW_INSECURE_UPSTREAM: "1"\n    extra_hosts: ["host.docker.internal:host-gateway"]\n`);
  const up = compose("up", "-d", "--wait", "--wait-timeout", "120", "llm-proxy");
  expect(up.status, up.stderr).toBe(0);

  // the web's part: the org, its project (the shop fixture's mirror on this disk), its sealed key and the task
  const fx = buildFixture({ repoRoot, mandatHome: home, force: false, name: "demo-shop" });
  await admin.query("insert into public.orgs (id, name) values ($1, 'e2e')", [ORG]);
  await admin.query("insert into public.repos (id, org_id, provider, full_name, remote_url, default_branch, storage) values ($1, $2, 'local', 'e2e/shop', $3, 'main', 'e2e-disk')", [REPO, ORG, `file://${fx.mirror}`]);
  await pgKeyStore(admin, ORG, Buffer.from(KEK, "hex")).put("anthropic", KEY);
  await admin.query("insert into public.tasks (id, org_id, repo_id, type, agent, text) values ($1, $2, $3, 'bugfix', 'fake:proxy-fix', 'Fix the discount over 50')", [TASK, ORG, REPO]);
}, 600_000);

afterAll(async () => {
  for (const p of procs) if (p.exitCode === null) p.kill("SIGKILL");
  // the killed worker's run leaves its containers behind (as on a server whose worker died); the test removes them
  const runs = home ? (() => { try { return readdirSync(path.join(home, "runs")); } catch { return []; } })() : [];
  for (const r of runs) {
    const ids = docker("ps", "-aq", "--filter", `label=mandat.run=${r}`).stdout.split("\n").filter(Boolean);
    if (ids.length > 0) docker("rm", "-f", ...ids);
    for (const n of docker("network", "ls", "-q", "--filter", `label=mandat.run=${r}`).stdout.split("\n").filter(Boolean)) docker("network", "rm", n);
  }
  if (envFile) compose("rm", "-sf", "llm-proxy");
  await admin?.end().catch(() => undefined);
  pg?.stop();
  await new Promise<void>((r) => (upstream ? upstream.close(() => r()) : r()));
  if (home && process.env.MANDAT_KEEP_E2E !== "1") rmSync(home, { recursive: true, force: true });
});

describe("the hosted worker runs a real task (D-1040, D-1044, docker)", () => {
  it("worker A takes it, calls the model through gate → proxy with the org's key, dies; worker B finishes it: VERIFIED", async () => {
    const q = async <T>(sql: string, p: unknown[] = []) => (await admin.query<T>(sql, p)).rows;
    const a = startWorker("e2e-a", ports.a);
    const aId = await until("worker A in the registry", 60_000, async () => (await q<{ id: string }>("select id from private.workers where host = 'e2e-a' and state = 'online'"))[0]?.id);
    // A claimed it and its agent made the model call (the fake lingers 20 s after it): kill A mid-run
    await until("A running the task", 300_000, async () => (await q<{ claimed_by: string; state: string }>("select claimed_by, state from public.tasks where id = $1", [TASK]))[0]?.claimed_by === aId);
    await until("the agent's model call", 300_000, async () => seen.length >= 1);
    a.kill("SIGKILL");
    await until("A gone", 10_000, async () => a.exitCode !== null || a.signalCode !== null);
    expect((await q<{ state: string }>("select state from public.tasks where id = $1", [TASK]))[0]?.state).toBe("RUNNING");

    // B: A's heartbeat is 45 s stale → its task back in the queue (attempt 2) → B runs it to a verdict
    const b = startWorker("e2e-b", ports.b);
    const verdict = await until("B's verdict", 600_000, async () => (await q<{ attempt: number; result: string }>("select attempt, result from public.verdicts where task_id = $1", [TASK]))[0]);
    expect(verdict).toEqual({ attempt: 2, result: "VERIFIED" });
    const bId = (await q<{ id: string }>("select id from private.workers where host = 'e2e-b'"))[0]?.id;
    const t = (await q<{ attempt: number; last_result: string; retry_reason: string }>("select attempt, last_result, retry_reason from public.tasks where id = $1", [TASK]))[0];
    expect(t).toMatchObject({ attempt: 2, last_result: "VERIFIED", retry_reason: "worker_lost" });
    const retries = await q<{ payload: { worker: string } }>("select payload from public.ledger where task_id = $1 and kind = 'task_retry'", [TASK]);
    expect(retries.map((r) => r.payload.worker)).toEqual([aId]);
    expect(bId).toBeDefined();
    expect(bId).not.toBe(aId);

    // the model calls of both attempts reached the upstream with the org's key, and with nothing else
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(new Set(seen)).toEqual(new Set([KEY]));
    // the key never reached a run's files (the agent saw its mdt_ token only, AGENTS.md rule 2)
    const files = spawnSync("grep", ["-rl", KEY, path.join(home, "runs")], { encoding: "utf8" });
    expect(files.stdout).toBe("");

    // B stops as systemd would stop it (SIGTERM): nothing in flight, so it drains at once and marks itself stopped
    b.kill("SIGTERM");
    await until("B stopped", 60_000, async () => b.exitCode !== null);
    expect(b.exitCode).toBe(0);
    expect((await q<{ state: string }>("select state from private.workers where id = $1", [bId]))[0]?.state).toBe("stopped");
  }, 1_500_000);
});
