import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hostedProfileName, parseVitestReport } from "@mandat/contract";
import { fakeGitHub } from "@mandat/gate-github";
import type { RunGate, TestProcedureResult } from "@mandat/verify";
import { FakeDocker, fixtureReport, repoRoot, shopCopy } from "../fake-docker.test-helper.js";
import { buildFixture } from "../fixtures.js";
import { runDaemonOnce } from "./daemon.js";
import { pgliteDb } from "./pglite-db.test-helper.js";
import { DEMO_ORG_ID, DEMO_REPO_ID, seedMinimal } from "./seed.js";
import { registerWorker } from "./workers.js";

// D-1074 (e2e, no Docker, no real login): a team signed its Claude subscription in on the hosted server (D-1072/D-1073).
// Its task of claude@lichno is claimed by the hosted worker on that storage — not handed to a connected computer — and
// the agent's container mounts the team's own profile volume (named from the account's id), never another team's of the
// same name, and gets no API key.
const ORG_B = "b0000000-0000-4000-8000-00000000000b";
const W = "w_hosted-sub-1";
const BASE_RAW = fixtureReport("base-1fail.json");
const ok = (raw: string): TestProcedureResult => ({ ok: true, exit: 0, timedOut: false, raw, report: parseVitestReport(raw, "/m/work") });
const gate = (ctx: { runDir: string; runId: string; tree: string }): Promise<RunGate> => {
  const log = path.join(ctx.runDir, "gate", ctx.tree === "agent" ? "" : `${ctx.tree}/`, "log", "events.jsonl");
  mkdirSync(path.dirname(log), { recursive: true });
  return Promise.resolve({ ip: "172.30.0.2", net: `n-${ctx.runId}`, name: `g-${ctx.runId}`, paths: { policyDir: "", logDir: path.dirname(log), log, resolv: "", hosts: "" }, setPolicy: () => Promise.resolve(), stop: () => Promise.resolve() });
};

describe("a subscription signed in on the hosted server runs there (D-1074)", () => {
  it("claimed here, the team's own profile mounted in the agent's container, no key, no computer", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "mandat-hosted-sub-"));
    const fx = buildFixture({ repoRoot, mandatHome: home, force: false, name: "demo-shop" });
    const db = await pgliteDb();
    try {
      await seedMinimal(db, { remoteUrl: `file://${fx.mirror}` });
      await db.query("insert into public.orgs (id, name) values ($1::uuid, 'B')", [ORG_B]);
      await registerWorker(db, { id: W, host: "vps-1", storage: "vps-1", version: "0.1.0", capacity: 1 });
      const mine = (await db.query<{ id: string }>("insert into public.subscription_accounts (org_id, cli, name, state, storage) values ($1, 'claude', 'lichno', 'signed_in', 'vps-1') returning id::text as id", [DEMO_ORG_ID])).rows[0]!.id;
      const theirs = (await db.query<{ id: string }>("insert into public.subscription_accounts (org_id, cli, name, state, storage) values ($1, 'claude', 'lichno', 'signed_in', 'vps-1') returning id::text as id", [ORG_B])).rows[0]!.id;
      await db.query("insert into public.tasks (id, org_id, repo_id, type, agent, text) values ('t_hosted_sub', $1, $2, 'bugfix', 'claude@lichno', 'Fix the discount')", [DEMO_ORG_ID, DEMO_REPO_ID]);
      const docker = new FakeDocker({ head: () => shopCopy((d) => writeFileSync(path.join(d, "src/cart.ts"), readFileSync(path.join(d, "src/cart.ts"), "utf8").replace("= 50000;", "= 5000;"))) });
      const id = await runDaemonOnce({
        db, home, gh: fakeGitHub({ repos: { "mandat-demo/shop": {} } }), ghRepo: "mandat-demo/shop", docker,
        claimAs: { worker: W, storage: "vps-1" }, remoteRuns: { worker: W },
        runInternals: {
          repoRoot, env: {}, images: { sandbox: "mandat-sandbox:cc2.1.302-test", gate: "mandat-egress-gate:v0.1.0-test", proxy: "mandat-llm-proxy:v0.1.0-test" },
          gitVersion: () => "2.47.1", startGate: gate, ipv6Sysctl: true, infraUser: "1000:1000", usagePollMs: 10,
          runTests: () => Promise.resolve(ok(BASE_RAW)),
        },
      });
      expect(id).toBe("t_hosted_sub");
      const all = JSON.stringify(docker.calls);
      expect(all).toContain(`mandat-profile-claude-${hostedProfileName(mine)}:/home/agent/.claude-profile`);
      expect(all).not.toContain(hostedProfileName(theirs));
      expect(all).not.toContain("mandat-profile-claude-lichno");
      const agent = docker.calls.find((c) => c.args.some((a) => a.includes(`mandat-profile-claude-${hostedProfileName(mine)}`)) && c.args[0] === "run" && !c.args.includes("none"));
      expect(Object.keys(agent?.env ?? {}).filter((k) => /API_KEY|AUTH_TOKEN/.test(k))).toEqual([]);
      expect((await db.query("select id from public.runner_runs where task_id = 't_hosted_sub'")).rows).toEqual([]);
      expect((await db.query<{ n: number }>("select count(*)::int as n from public.verdicts where task_id = 't_hosted_sub'")).rows[0]?.n).toBe(1);
    } finally {
      await db.end();
    }
  }, 120_000);
});
