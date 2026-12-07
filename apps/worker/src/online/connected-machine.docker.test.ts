import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RunnerCaps } from "@mandat/contract";
import { fakeGitHub } from "@mandat/gate-github";
import { buildFixture } from "../fixtures.js";
import { dockerEnv, repoRoot } from "../testing.js";
import { runDaemonOnce } from "./daemon.js";
import type { DaemonDeps } from "./daemon.js";
import { openDb } from "./db.js";
import type { Db } from "./db.js";
import { startHostedServer } from "./hosted-server.js";
import { startPostgres } from "./pg-container.test-helper.js";
import { runnerApi } from "./runner-api.js";
import { RunnerClient } from "./runner-client.js";
import { runnerTaskLoop } from "./runner-tasks.js";
import { DEMO_ORG_ID, DEMO_OWNER_ID, DEMO_REPO_ID, seedMinimal } from "./seed.js";
import { registerWorker } from "./workers.js";

// D-1022…D-1027 end to end on a real Postgres 17 and real sandboxes: the hosted worker (the online server's daemon) and
// one connected computer (the runner loop over HTTP, its own home, a fake subscription agent and a fake local model —
// the fake agent stands in for the CLI that is signed in there). A subscription task and a local-model task go to the
// computer and come out VERIFIED; an API-key task stays with the hosted worker; a computer killed mid-run loses the run
// after 45 s and the task goes back to the queue, where the hosted worker leaves it waiting for the computer.
const NAME = `mandat-pgcm-${process.pid}`;
const W = "w_hostedcm01";
const KEY = Buffer.from("j".repeat(48));
const caps: RunnerCaps = {
  agents: [
    { ref: "claude@fake", kind: "subscription", status: "ready", model: null, label: "Claude Code · fake" },
    { ref: "claude+ollama", kind: "local", status: "ready", model: "qwen3-coder", label: "Ollama · qwen3-coder" },
  ],
  api_keys: false, slots: 1, version: "0.9.0",
};

let db: Db;
let server: Server;
let url = "";
const home = mkdtempSync(path.join(os.tmpdir(), "mandat-cm-hosted-"));
const runnerHome = mkdtempSync(path.join(os.tmpdir(), "mandat-cm-pc-"));
let creds: { id: string; secret: string };

// one copy of the demo shop per task: a VERIFIED fix at level 0 goes into main by itself (D-367), so a second task on
// the same project would find nothing left to fix
const REPOS = [DEMO_REPO_ID, "d0000000-0000-4000-8000-0000000000b2", "d0000000-0000-4000-8000-0000000000b3"] as const;
const task = (id: string, agent: string, repo: string = DEMO_REPO_ID) =>
  db.query("insert into public.tasks (id, org_id, repo_id, type, agent, text) values ($1, $2, $3, 'bugfix', $4, 'Fix the discount')", [id, DEMO_ORG_ID, repo, agent]);
const row = async (id: string) =>
  (await db.query<{ state: string; last_result: string | null; retry_reason: string | null; wait_reason: string | null; attempt: number; claimed_by: string | null }>("select state, last_result, retry_reason, wait_reason, attempt, claimed_by from public.tasks where id = $1", [id])).rows[0];
const runsOf = async (id: string) => (await db.query<{ state: string; runner_name: string | null }>("select state, runner_name from public.runner_runs where task_id = $1 order by attempt", [id])).rows;
const deps = (): DaemonDeps => ({ db, home, gh: fakeGitHub({ repos: { "mandat-demo/shop": {} } }), ghRepo: "mandat-demo/shop", claimAs: { worker: W, storage: "vps-1" }, remoteRuns: { worker: W, pollMs: 250 } });
const client = (): RunnerClient => {
  const c = new RunnerClient({ url });
  c.login(creds.id, creds.secret);
  return c;
};
/** the connected computer: its loop until stopped */
function computer(): { stop(): Promise<void> } {
  const ac = new AbortController();
  const done = runnerTaskLoop({ client: client(), home: runnerHome, caps: async () => caps, agentOverride: "fake:honest-fix", signal: ac.signal, pollMs: 300, beatMs: 2000, log: () => undefined });
  return { stop: async () => (ac.abort(), await done) };
}

beforeAll(async () => {
  await dockerEnv();
  db = openDb(startPostgres(NAME).url);
  for (let k = 0; k < 60; k++) {
    try {
      await db.query("select 1");
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  await db.query(readFileSync(path.join(repoRoot, "supabase/shim/supabase-shim.sql"), "utf8"));
  const dir = path.join(repoRoot, "supabase/migrations");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await db.query(readFileSync(path.join(dir, f), "utf8"));
  const fx = buildFixture({ repoRoot, mandatHome: home, force: false, name: "demo-shop" });
  await seedMinimal(db, { remoteUrl: `file://${fx.mirror}` });
  for (const [k, repo] of REPOS.slice(1).entries()) {
    const copy = path.join(home, `shop-copy-${k}.git`);
    cpSync(fx.mirror, copy, { recursive: true });
    await db.query("insert into public.repos (id, org_id, provider, full_name, remote_url, default_branch) values ($1, $2, 'local', $3, $4, 'main')", [repo, DEMO_ORG_ID, `mandat-demo/shop${k + 2}`, `file://${copy}`]);
    await db.query("insert into public.task_types (org_id, repo_id, name, risk_class) select org_id, $1, name, risk_class from public.task_types where repo_id = $2", [repo, DEMO_REPO_ID]);
  }
  await db.query("update public.members set role_id = 'builtin:owner' where user_id = $1", [DEMO_OWNER_ID]);
  await registerWorker(db, { id: W, host: "vps-1", storage: "vps-1", version: "0.1.0", capacity: 2 });
  server = await startHostedServer({ runner: runnerApi({ db, jwtKey: KEY }) }, { host: "127.0.0.1", port: 0 });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // the owner makes a one-time token in the web (Settings → Connected computers); the computer trades it once
  const c = await db.connect();
  let token: string;
  try {
    await c.query("begin");
    await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: DEMO_OWNER_ID, role: "authenticated" })]);
    token = (await c.query<{ t: string }>("select public.runner_registration_create($1::uuid, 'simo-mac', 60) as t", [DEMO_ORG_ID])).rows[0]?.t ?? "";
    await c.query("commit");
  } finally {
    c.release();
  }
  const reg = await new RunnerClient({ url }).register({ token, name: "simo-mac", kinds: ["task"] });
  creds = { id: reg.runner_id, secret: reg.secret };
}, 300_000);
afterAll(async () => {
  await new Promise((r) => server?.close(r));
  await db?.end();
  spawnSync("docker", ["rm", "-f", NAME]);
});

describe("a connected computer runs the team's subscription and local-model tasks (docker)", () => {
  it("routed to the computer, VERIFIED there; the API-key task runs on the hosted worker", async () => {
    await task("t_cm_sub", "claude@fake");
    await new Promise((r) => setTimeout(r, 20));
    await task("t_cm_local", "claude+ollama", REPOS[1]);
    await new Promise((r) => setTimeout(r, 20));
    await task("t_cm_key", "fake:honest-fix", REPOS[2]);
    const pc = computer();
    try {
      for (let i = 0; i < 40 && (await db.query("select 1 from public.runners where id = $1 and last_seen_at > now() - interval '5 seconds' and agents @> '{claude@fake}'", [creds.id])).rows.length === 0; i++) await new Promise((r) => setTimeout(r, 250));
      expect(await runDaemonOnce(deps())).toBe("t_cm_sub");
      expect(await runDaemonOnce(deps())).toBe("t_cm_local");
      expect(await runDaemonOnce(deps())).toBe("t_cm_key");
    } finally {
      await pc.stop();
    }
    for (const id of ["t_cm_sub", "t_cm_local", "t_cm_key"]) expect(await row(id), id).toMatchObject({ last_result: "VERIFIED" });
    expect(await runsOf("t_cm_sub")).toEqual([{ state: "done", runner_name: "simo-mac" }]);
    expect(await runsOf("t_cm_local")).toEqual([{ state: "done", runner_name: "simo-mac" }]);
    expect(await runsOf("t_cm_key")).toEqual([]); // never left the hosted worker
  }, 1_200_000);

  it("the computer killed mid-run: after 45 s the task is back in the queue and waits for it; the hosted worker does not take it", async () => {
    await task("t_cm_lost", "claude@fake");
    const killed = client();
    await killed.heartbeat(caps);
    const hosted = runDaemonOnce(deps());
    // the computer claims the run and dies before it beats again (no heartbeat, no result)
    let claimed = 0;
    for (let i = 0; i < 200 && claimed === 0; i++) {
      claimed = (await killed.claimRuns(1)).length;
      if (claimed === 0) await new Promise((r) => setTimeout(r, 250));
    }
    expect(claimed).toBe(1);
    const t0 = Date.now();
    expect(await hosted).toBe("t_cm_lost");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(40_000);
    expect(await row("t_cm_lost")).toMatchObject({ state: "CREATED", retry_reason: "runner_lost", attempt: 2, claimed_by: null });
    expect((await runsOf("t_cm_lost")).map((r) => r.state)).toEqual(["lost"]);
    expect((await db.query<{ state: string }>("select state from private.workers where id = $1", [W])).rows[0]?.state).toBe("online");
    // the computer is silent: the hosted worker leaves the task in the queue (it never runs a subscription itself)
    await new Promise((r) => setTimeout(r, 2000));
    expect(await runDaemonOnce(deps())).toBeNull();
    expect((await row("t_cm_lost"))?.state).toBe("CREATED");
  }, 600_000);
});
