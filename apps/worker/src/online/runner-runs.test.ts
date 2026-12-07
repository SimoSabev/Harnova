import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RunnerCaps, StreamEvent } from "@mandat/contract";
import type { RunTaskInput, RunTaskOutput } from "../run.js";
import { claimNext } from "./coordination.js";
import { pgliteDb } from "./pglite-db.test-helper.js";
import { startHostedServer } from "./hosted-server.js";
import { remoteRun, RunnerLostError } from "./remote-run.js";
import { runnerApi } from "./runner-api.js";
import { RunnerClient } from "./runner-client.js";
import { runnerTaskOnce } from "./runner-tasks.js";
import { requeueForRunner } from "./workers.js";

// D-1022…D-1027: a task run through a connected computer, end to end on PGlite (all migrations) and a real HTTP server.
const A = "c0000000-0000-4000-8000-00000000000a";
const ANA = "c1000000-0000-4000-8000-000000000001";
const REPO = "c3000000-0000-4000-8000-000000000001";
const KEY = Buffer.from("k".repeat(48));
const W = "w_hosted0001";
const caps: RunnerCaps = { agents: [{ ref: "claude@simo", kind: "subscription", status: "ready", model: "claude-sonnet-5-5", label: "Claude Code · simo" }, { ref: "claude+ollama", kind: "local", status: "ready", model: "qwen3-coder", label: "Ollama · qwen3-coder" }], api_keys: false, slots: 1, version: "0.9.0" };

let db: Awaited<ReturnType<typeof pgliteDb>>;
let server: Server;
let url: string;
let tmp: string;
let mirror: string;
let runner: RunnerClient;
let runnerId: string;

const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, env: { PATH: process.env.PATH ?? "", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", HOME: os.tmpdir(), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).toString().trim();

async function asUser<T>(uid: string, q: string, p: unknown[] = []): Promise<T[]> {
  await db.query("set role authenticated");
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: uid, role: "authenticated" })]);
  try {
    return (await db.query<T>(q, p)).rows;
  } finally {
    await db.query("reset role");
  }
}

const contractFile = (dir: string): string => {
  const f = path.join(dir, `contract-${Math.random().toString(16).slice(2)}.json`);
  writeFileSync(f, JSON.stringify({ contract_hash: "sha256:" + "c".repeat(64), base_commit: git(mirror, "rev-parse", "HEAD") }));
  return f;
};
const input = (contractPath: string, events: StreamEvent[] = [], stop?: () => "conflict" | null): RunTaskInput => ({
  home: tmp, contractPath, agent: "claude", keep: false, json: true, mirror: "shop", mirrorPath: mirror,
  hidden: { dir: "tests/__hidden__", files: [{ path: "a.test.ts", data: Buffer.from("hidden!") }] },
  memoryBlock: "remember X",
  hooks: { onStream: (e) => events.push(e), ...(stop ? { stopRequested: stop } : {}) },
});

beforeAll(async () => {
  db = await pgliteDb();
  tmp = mkdtempSync(path.join(os.tmpdir(), "mandat-rr-"));
  const work = path.join(tmp, "work");
  mkdirSync(work);
  git(work, "init", "-q", "-b", "main");
  writeFileSync(path.join(work, "a.txt"), "a\n");
  git(work, "add", ".");
  git(work, "commit", "-qm", "base");
  mirror = path.join(tmp, "shop.git");
  git(tmp, "clone", "-q", "--mirror", work, mirror);
  await db.query(`insert into auth.users (id, email) values ('${ANA}', 'ana@a.invalid')`);
  await db.query(`insert into public.orgs (id, name) values ('${A}', 'a')`);
  await db.query(`insert into public.members (org_id, user_id, role, role_id) values ('${A}', '${ANA}', 'viewer', 'builtin:owner')`);
  await db.query(`insert into public.repos (id, org_id, provider, full_name, remote_url) values ('${REPO}', '${A}', 'local', 'local/shop', 'file://${mirror}')`);
  await db.query("insert into private.workers (id, host, storage, version, capacity) values ($1, 'vps-1', 'vps-1', '0.1.0', 2)", [W]);
  server = await startHostedServer({ runner: runnerApi({ db, jwtKey: KEY }) }, { host: "127.0.0.1", port: 0 });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const t = (await asUser<{ t: string }>(ANA, "select public.runner_registration_create($1::uuid, 'simo-mac') as t", [A]))[0]?.t ?? "";
  runner = new RunnerClient({ url });
  const reg = await runner.register({ token: t, name: "x", kinds: ["task"] });
  runnerId = reg.runner_id;
  runner.login(reg.runner_id, reg.secret);
}, 60_000);
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await db.end?.();
});

describe("connected machine: routing (D-1022)", () => {
  it("the heartbeat stores the capabilities; a subscription task is claimed only while a computer for it is live", async () => {
    await db.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, created_at) values ('t_rr_sub', $1, $2, 'bugfix', 'claude@simo', 'x', now() - interval '1 hour'), ('t_rr_key', $1, $2, 'bugfix', 'claude', 'x', now())", [A, REPO]);
    await db.query("update public.runners set last_seen_at = now() - interval '2 minutes' where id = $1", [runnerId]);
    // no live computer: the hosted worker passes the subscription task over and takes the key task
    expect(await claimNext(db, { worker: W, storage: "vps-1" }, { runnerGate: true })).toBe("t_rr_key");
    expect(await claimNext(db, { worker: W, storage: "vps-1" }, { runnerGate: true })).toBeNull();
    const hb = await runner.heartbeat(caps);
    expect(hb.kinds).toEqual(["task"]);
    const row = (await db.query<{ agents: string[]; caps: RunnerCaps }>("select agents, caps from public.runners where id = $1", [runnerId])).rows[0];
    expect(row?.agents).toEqual(["claude+ollama", "claude@simo"]);
    expect(row?.caps.agents[0]?.label).toBe("Claude Code · simo");
    expect(await claimNext(db, { worker: W, storage: "vps-1" }, { runnerGate: true })).toBe("t_rr_sub");
  });
  it("a heartbeat with a token-looking capability is refused (400) and stores nothing", async () => {
    await expect(runner.heartbeat({ ...caps, agents: [{ ...caps.agents[0], label: "sk-ant-oat01-xyz" }] } as RunnerCaps)).rejects.toMatchObject({ status: 400 });
  });
});

describe("connected machine: a run through the computer (D-1024)", () => {
  it("contract, options and the project go to the computer; events and the run's files come back; VERIFIED", async () => {
    await runner.heartbeat(caps);
    const events: StreamEvent[] = [];
    let seen: { contract: unknown; hidden: string | undefined; memory: string | undefined; head: string } | null = null;
    const fakeRun = async (i: RunTaskInput): Promise<RunTaskOutput> => {
      const c = JSON.parse(readFileSync(i.contractPath, "utf8")) as { base_commit: string };
      seen = { contract: c, hidden: i.hidden?.files[0]?.data.toString(), memory: i.memoryBlock ?? undefined, head: git(i.mirrorPath ?? "", "rev-parse", c.base_commit) };
      i.hooks?.onStream?.({ kind: "text", ts: new Date().toISOString(), seq: 1, session: "r1", parent: null, text: "working", tool: null, usage: null, result: null });
      const runDir = path.join(i.home, "runs", "r1");
      mkdirSync(path.join(runDir, "export"), { recursive: true });
      writeFileSync(path.join(runDir, "export", "diff.patch"), "diff --git a/a.txt b/a.txt\n");
      writeFileSync(path.join(runDir, "notes.txt"), "MEMORY: x\n");
      writeFileSync(path.join(runDir, "secret.log"), "never leaves");
      return { verdict: null, exit: 0, runDir, ledger: { from: 1, to: 3 }, agentExit: 0 };
    };
    const hosted = remoteRun({ db, worker: W, org: A, taskId: "t_rr_sub", attempt: 1, agent: "claude@simo", home: tmp, pollMs: 50, staleSeconds: 45 })(input(contractFile(tmp), events));
    const runnerHome = path.join(tmp, "runner-home");
    let did = 0;
    for (let i = 0; i < 40 && did === 0; i++) {
      did = await runnerTaskOnce({ client: runner, home: runnerHome, caps: async () => caps, run: fakeRun, flushMs: 10 });
      if (did === 0) await new Promise((r) => setTimeout(r, 50));
    }
    expect(did).toBe(1);
    const out = await hosted;
    expect(seen).not.toBeNull();
    expect(seen!.hidden).toBe("hidden!");
    expect(seen!.memory).toBe("remember X");
    expect(seen!.head).toMatch(/^[0-9a-f]{40}$/);
    expect(out.exit).toBe(0);
    expect(out.ledger).toEqual({ from: 1, to: 3 });
    expect(out.runDir).not.toBeNull();
    expect(readFileSync(path.join(out.runDir ?? "", "export", "diff.patch"), "utf8")).toContain("a.txt");
    expect(existsSync(path.join(out.runDir ?? "", "notes.txt"))).toBe(true);
    expect(existsSync(path.join(out.runDir ?? "", "secret.log"))).toBe(false);
    expect(events.some((e) => (e as unknown as { text?: string }).text === "working")).toBe(true);
    const run = (await db.query<{ state: string; runner_name: string }>("select state, runner_name from public.runner_runs where task_id = 't_rr_sub'")).rows[0];
    expect(run).toEqual({ state: "done", runner_name: "simo-mac" });
    // the data (input with the hidden tests, the bundle) is gone once the hosted worker took the result
    expect((await db.query("select 1 from private.runner_run_data d join public.runner_runs q on q.id = d.run_id where q.task_id = 't_rr_sub'")).rows).toHaveLength(0);
  }, 30_000);
  it("a computer that stops beating loses the run; the hosted worker hears whom the task waits for", async () => {
    await runner.heartbeat(caps);
    const hosted = remoteRun({ db, worker: W, org: A, taskId: "t_rr_sub", attempt: 2, agent: "claude@simo", home: tmp, pollMs: 50, staleSeconds: 1 })(input(contractFile(tmp)));
    const caught = hosted.catch((e: unknown) => e);
    // the computer claims the run and then goes silent (killed)
    for (let i = 0; i < 40; i++) {
      if ((await runner.claimRuns(1)).length > 0) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const e = await caught;
    expect(e).toBeInstanceOf(RunnerLostError);
    expect((e as RunnerLostError).runner).toBe("simo-mac");
    expect((await db.query<{ state: string }>("select state from public.runner_runs where task_id = 't_rr_sub' and attempt = 2")).rows[0]?.state).toBe("lost");
  }, 30_000);
  it("the lost run's task goes back to the queue with a new attempt and waits for the computer", async () => {
    await db.query("update public.tasks set state = 'RUNNING', claimed_by = $1, attempt = 2, attempts_max = 3 where id = 't_rr_sub'", [W]);
    expect(await requeueForRunner(db, { taskId: "t_rr_sub", self: W, runner: "simo-mac" })).toEqual({ task_id: "t_rr_sub", kind: "requeued", from: W });
    const t = (await db.query<{ state: string; attempt: number; retry_reason: string; claimed_by: string | null }>("select state, attempt, retry_reason, claimed_by from public.tasks where id = 't_rr_sub'")).rows[0];
    expect(t).toEqual({ state: "CREATED", attempt: 3, retry_reason: "runner_lost", claimed_by: null });
    // the hosted worker itself is not fenced (it did nothing wrong)
    expect((await db.query<{ state: string }>("select state from private.workers where id = $1", [W])).rows[0]?.state).toBe("online");
    await db.query("update public.runners set last_seen_at = now() - interval '2 minutes' where id = $1", [runnerId]);
    expect(await claimNext(db, { worker: W, storage: "vps-1" }, { runnerGate: true })).toBeNull();
  });
});
