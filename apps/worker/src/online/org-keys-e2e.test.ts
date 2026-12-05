import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { parseVitestReport } from "@mandat/contract";
import { fakeGitHub } from "@mandat/gate-github";
import { adminBearer, createProxyServer } from "@mandat/llm-proxy";
import type { RunGate, TestProcedureResult } from "@mandat/verify";
import { FakeDocker, fixtureReport, repoRoot, shopCopy } from "../fake-docker.test-helper.js";
import { buildFixture } from "../fixtures.js";
import { runDaemonOnce } from "./daemon.js";
import { orgKeyReader, pgKeyStore } from "./keys.js";
import { pgliteDb } from "./pglite-db.test-helper.js";
import { DEMO_ORG_ID, DEMO_REPO_ID, seedMinimal } from "./seed.js";

// D-919 (e2e, no real key, no Docker): a run the web queued pays with its profile's own key the whole way.
// The web's part: the profile's key sealed in its org (pgKeyStore under the KEK — the same call the online web's
// Settings → API keys makes, apps/web/src/lib/server/online/keys.ts) and the task row. The worker's part: the daemon
// claims the task and runs it (runTask; Docker is faked, the agent makes one LLM call with what its container got).
// The proxy is the real one in org mode WITHOUT the operator's fallback, and the upstream is a fake Anthropic API that
// records which key reached it.
const ORG_B = "b0000000-0000-4000-8000-00000000000b";
const k = (who: string) => ["sk", "ant", "test", who, randomBytes(18).toString("base64url")].join("-"); // test values only
const KEY_A = k("a");
const KEY_B = k("b");
const servers: http.Server[] = [];
afterAll(async () => {
  for (const s of servers) await new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); });
});
async function listen(s: http.Server): Promise<number> {
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  return (s.address() as AddressInfo).port;
}

const BASE_RAW = fixtureReport("base-1fail.json");
const ALL_PASS_RAW = (() => {
  const j = JSON.parse(BASE_RAW) as { success: boolean; numFailedTests: number; numPassedTests: number; testResults: { status: string; assertionResults: { status: string; failureMessages: string[] }[] }[] };
  for (const f of j.testResults) {
    f.status = "passed";
    for (const a of f.assertionResults) {
      a.status = "passed";
      a.failureMessages = [];
    }
  }
  return JSON.stringify({ ...j, success: true, numFailedTests: 0, numPassedTests: 20 });
})();
const ok = (raw: string): TestProcedureResult => ({ ok: true, exit: 0, timedOut: false, raw, report: parseVitestReport(raw, "/m/work") });
const gate = (ctx: { runDir: string; runId: string; tree: string }): Promise<RunGate> => {
  const log = path.join(ctx.runDir, "gate", ctx.tree === "agent" ? "" : `${ctx.tree}/`, "log", "events.jsonl");
  mkdirSync(path.dirname(log), { recursive: true });
  return Promise.resolve({ ip: "172.30.0.2", net: `n-${ctx.runId}`, name: `g-${ctx.runId}`, paths: { policyDir: "", logDir: path.dirname(log), log, resolv: "", hosts: "" }, setPolicy: () => Promise.resolve(), stop: () => Promise.resolve() });
};

describe("a run paid with the profile's own key, web → worker → proxy → upstream (D-919)", () => {
  it("the upstream sees A's key and nothing else; the agent saw only its mdt_ token; the proxy counted the run", async () => {
    // the fake Anthropic API
    const seen: string[] = [];
    const upstream = await listen(http.createServer((req, res) => {
      seen.push(String(req.headers["x-api-key"]));
      req.resume();
      req.on("end", () => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [{ type: "text", text: "done" }], stop_reason: "end_turn", usage: { input_tokens: 1000, output_tokens: 100 } })));
    }));
    // the worker's home: the shop mirror and the proxy's secret (the proxy container and the worker share it online)
    const home = mkdtempSync(path.join(os.tmpdir(), "mandat-orgk-e2e-"));
    const fx = buildFixture({ repoRoot, mandatHome: home, force: false, name: "demo-shop" });
    mkdirSync(path.join(home, "proxy"), { recursive: true });
    const secret = randomBytes(32);
    writeFileSync(path.join(home, "proxy", "secret"), secret);
    const proxy = createProxyServer({ secret, apiKey: "", upstream: `http://127.0.0.1:${upstream}`, usageLogPath: path.join(home, "proxy-usage.jsonl"), allowHttpUpstream: true, orgKeys: { operatorFallback: false } });
    const inference = await listen(proxy.inference);
    const admin = await listen(proxy.admin);

    // the web's part: two profiles' keys sealed in their orgs, and A's task
    const db = await pgliteDb();
    try {
      await seedMinimal(db, { remoteUrl: `file://${fx.mirror}` });
      await db.query("insert into public.orgs (id, name) values ($1::uuid, 'B')", [ORG_B]);
      const kek = randomBytes(32);
      await pgKeyStore(db, DEMO_ORG_ID, kek).put("anthropic", KEY_A);
      await pgKeyStore(db, ORG_B, kek).put("anthropic", KEY_B);
      await db.query("insert into public.tasks (id, org_id, repo_id, type, agent, text) values ('t_paid', $1, $2, 'bugfix', 'claude', 'Fix the discount')", [DEMO_ORG_ID, DEMO_REPO_ID]);

      // the worker's part
      const env = { MANDAT_ORG_KEYS: "1", MANDAT_PROXY_ADMIN_HOST: "127.0.0.1", MANDAT_PROXY_ADMIN_PORT: String(admin), MANDAT_PROXY_INFERENCE_PORT: String(inference) };
      const agentReplies: number[] = [];
      const docker = new FakeDocker({
        head: () => shopCopy((d) => writeFileSync(path.join(d, "src/cart.ts"), readFileSync(path.join(d, "src/cart.ts"), "utf8").replace("= 50000;", "= 5000;"))),
        // the agent in its sandbox: the gate forwards its call to the proxy's inference port (no key, only its token)
        agentCall: async (e) => {
          const r = await fetch(`http://127.0.0.1:${inference}/v1/messages`, { method: "POST", headers: { "x-api-key": e.ANTHROPIC_API_KEY ?? "", "content-type": "application/json", "anthropic-version": "2023-06-01" }, body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }] }) });
          agentReplies.push(r.status);
          await r.text();
        },
      });
      const orgKeys = orgKeyReader(env, (org) => pgKeyStore(db, org, kek));
      expect(orgKeys).toBeDefined();
      await runDaemonOnce({
        db, home, gh: fakeGitHub({ repos: { "mandat-demo/shop": {} } }), ghRepo: "mandat-demo/shop", docker,
        ...(orgKeys ? { orgKeys } : {}),
        runInternals: {
          repoRoot, env, images: { sandbox: "mandat-sandbox:cc2.1.302-test", gate: "mandat-egress-gate:v0.1.0-test", proxy: "mandat-llm-proxy:v0.1.0-test" },
          gitVersion: () => "2.47.1", startGate: gate, ipv6Sysctl: true, infraUser: "1000:1000", usagePollMs: 10,
          runTests: (i) => Promise.resolve(ok(i.tree === "base" ? BASE_RAW : ALL_PASS_RAW)),
        },
      });

      expect(agentReplies).toEqual([200]);
      expect(seen).toEqual([KEY_A]);
      expect(docker.token).toMatch(/^mdt_/);
      expect(JSON.stringify(docker.calls)).not.toContain(KEY_A);
      expect(JSON.stringify(docker.calls)).not.toContain(KEY_B);
      // the run went its whole way to a verdict (which one is not this test's business: the faked head tree is the bare
      // shop copy, not the demo mirror's checkout), and the proxy counted the call against this run's budget
      expect((await db.query<{ n: number }>("select count(*)::int as n from public.verdicts where task_id = 't_paid'")).rows[0]?.n).toBe(1);
      const runId = (await db.query<{ run_id: string }>("select run_id from public.verdicts where task_id = 't_paid'")).rows[0]?.run_id ?? "";
      const usage = await fetch(`http://127.0.0.1:${admin}/admin/usage?run_id=${runId}`, { headers: { authorization: `Bearer ${adminBearer(secret)}` } }).then((r) => r.json() as Promise<{ requests: number; usd: number }>);
      expect(usage.requests).toBe(1);
      expect(usage.usd).toBeGreaterThan(0);
    } finally {
      await db.end();
    }
  });
});
