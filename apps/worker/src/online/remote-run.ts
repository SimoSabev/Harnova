import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { RUNNER_STALE_SECONDS, RunnerRunOutput, StreamEvent, runnerFilePath, runnerWaitText } from "@mandat/contract";
import type { RunnerRunOptions } from "@mandat/contract";
import { cleanGit } from "@mandat/export";
import type { RunTaskInput, RunTaskOutput } from "../run.js";
import type { Db } from "./db.js";

// D-1024, D-1025: the hosted worker's side of a run on a person's computer. processTask stays as it is: everything in the
// database (contract hash, ledger, states, delivery) happens here; only `run` changes. The run's input (the contract
// this worker wrote, the options, a git bundle of the project's mirror) goes into private.runner_run_data; a live runner
// of the team that advertises the agent claims it; this worker relays its events to the session recorder and, when it
// finishes, writes the few files it sent into a run directory of its own, so the rest of processTask reads them as
// always. A runner silent for 45 s (or none there to take the run) → RunnerLostError → the task goes back to the queue.

export class RunnerLostError extends Error {
  constructor(readonly runner: string | null) {
    super(runnerWaitText(runner));
  }
}

export interface RemoteRunDeps {
  db: Db;
  /** this hosted worker (private.workers.id) */
  worker: string;
  org: string;
  taskId: string;
  attempt: number;
  agent: string;
  home: string;
  pollMs?: number;
  staleSeconds?: number;
  log?: (line: string) => void;
}

const b64 = (b: Buffer): string => b.toString("base64");

/** RunTaskInput → the serialisable options (contract/runner-task.ts). MCP secrets and org keys stay on the server. */
export function runOptions(i: RunTaskInput): RunnerRunOptions {
  return {
    ...(i.profile ? { profile: i.profile as unknown as Record<string, unknown> } : {}),
    ...(i.subjects ? { subjects: i.subjects } : {}),
    ...(i.hidden ? { hidden: { dir: i.hidden.dir, files: i.hidden.files.map((f) => ({ path: f.path, data: b64(f.data) })), ...(i.hidden.scope ? { scope: i.hidden.scope } : {}) } } : {}),
    ...(i.applyFiles ? { applyFiles: i.applyFiles.map((f) => ({ path: f.path, data: f.data === null ? null : b64(f.data) })) } : {}),
    ...(i.jobFiles ? { jobFiles: i.jobFiles.map((f) => ({ path: f.path, data: b64(f.data) })) } : {}),
    ...(i.oracleGrade ? { oracleGrade: i.oracleGrade } : {}),
    ...(i.oracle ? { oracle: true } : {}),
    ...(i.review ? { review: i.review } : {}),
    ...(i.grantOnce ? { grantOnce: i.grantOnce } : {}),
    ...(i.catalogSkills ? { catalogSkills: i.catalogSkills } : {}),
    ...(i.mcpBudgets ? { mcpBudgets: i.mcpBudgets } : {}),
    ...(i.memoryBlock ? { memoryBlock: i.memoryBlock } : {}),
  };
}

/** The runner's JSON output → RunTaskOutput with this worker's run directory (base64 back to bytes). */
export function outputOf(o: RunnerRunOutput, runDir: string | null): RunTaskOutput {
  const { oracle, ...rest } = o;
  return {
    ...rest,
    runDir,
    ...(oracle ? { oracle: oracle.ok ? { ...oracle, tests: oracle.tests.map((t) => ({ path: t.path, data: Buffer.from(t.data, "base64") })) } as unknown as NonNullable<RunTaskOutput["oracle"]> : oracle } : {}),
  } as RunTaskOutput;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function remoteRun(d: RemoteRunDeps): (i: RunTaskInput) => Promise<RunTaskOutput> {
  const log = d.log ?? (() => undefined);
  return async (i) => {
    const mirror = i.mirrorPath ?? path.join(i.home, "mirrors", `${i.mirror ?? "shop"}.git`);
    // the whole mirror (every ref): a job's base is a job branch's head, not main
    const bundle = (await cleanGit({ tmpHome: d.home }).run(["bundle", "create", "-", "--all"], { cwd: mirror })).stdout;
    const sha = `sha256:${createHash("sha256").update(bundle).digest("hex")}`;
    const contract = JSON.parse(readFileSync(i.contractPath, "utf8")) as Record<string, unknown>;
    const id = (await d.db.query<{ id: string }>("select private.runner_run_create($1::uuid, $2, $3, $4, $5, $6::jsonb, $7, $8)::text as id", [
      d.org, d.taskId, d.attempt, d.agent, d.worker, JSON.stringify({ contract, options: runOptions(i) }), bundle, sha,
    ])).rows[0]?.id;
    if (!id) throw new Error("runner run not created");
    log(`[runner] ${d.taskId}: run ${id} queued for ${d.agent}`);
    let after = 0;
    let lastUsd = -1;
    let cancelled = false;
    for (;;) {
      // the computer's live stream → the session recorder, in order
      const evs = (await d.db.query<{ id: string | number; events: unknown[]; usd: string | number | null }>("select id, events, usd from private.runner_run_take_events($1::uuid, $2)", [id, after])).rows;
      for (const e of evs) {
        after = Number(e.id);
        for (const raw of e.events) {
          const p = StreamEvent.safeParse(raw);
          if (p.success) i.hooks?.onStream?.(p.data);
        }
        const usd = e.usd === null ? null : Number(e.usd);
        if (usd !== null && usd !== lastUsd) {
          lastUsd = usd;
          i.hooks?.onUsage?.(id, usd);
        }
      }
      if (!cancelled && i.hooks?.stopRequested?.()) {
        cancelled = true;
        await d.db.query("select private.runner_run_cancel($1::uuid)", [id]);
      }
      const st = (await d.db.query<{ state: string; runner_name: string | null; error: string | null }>("select state, runner_name, error from private.runner_run_poll($1::uuid, $2)", [id, d.staleSeconds ?? RUNNER_STALE_SECONDS])).rows[0];
      if (!st || st.state === "lost" || st.state === "cancelled") {
        await d.db.query("select private.runner_run_cleanup($1::uuid)", [id]);
        log(`[runner] ${d.taskId}: run ${id} ${st?.state ?? "gone"} (${st?.runner_name ?? "no computer"})`);
        throw new RunnerLostError(st?.runner_name ?? null);
      }
      if (st.state === "failed") {
        await d.db.query("select private.runner_run_cleanup($1::uuid)", [id]);
        return { verdict: null, exit: 10, runDir: null, ledger: null, agentExit: null, error: { code: "E_RUNNER_FAILED", message: (st.error ?? "the computer could not run it").slice(0, 300) } };
      }
      if (st.state === "done") {
        const r = (await d.db.query<{ result: unknown; files: { path: string; data: string }[] | null }>("select result, files from private.runner_run_result($1::uuid)", [id])).rows[0];
        const out = RunnerRunOutput.parse(r?.result);
        const runDir = path.join(d.home, "remote-runs", id);
        for (const f of r?.files ?? []) {
          if (!runnerFilePath.safeParse(f.path).success) continue; // the edge checked it; the database is not trusted twice
          mkdirSync(path.dirname(path.join(runDir, f.path)), { recursive: true });
          writeFileSync(path.join(runDir, f.path), Buffer.from(f.data, "base64"));
        }
        mkdirSync(runDir, { recursive: true });
        await d.db.query("select private.runner_run_cleanup($1::uuid)", [id]);
        log(`[runner] ${d.taskId}: run ${id} done on ${st.runner_name ?? "?"}`);
        return outputOf(out, runDir);
      }
      await sleep(d.pollMs ?? 1000);
    }
  };
}
