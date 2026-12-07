import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { RUNNER_BEAT_SECONDS, RUNNER_RESULT_MAX_BYTES, agentOf } from "@mandat/contract";
import type { HarnessProfile, RunnerCaps, RunnerRunOutput, RunnerTaskRun, StreamEvent } from "@mandat/contract";
import { cleanGit } from "@mandat/export";
import type { DockerRunner } from "@mandat/sandbox";
import { runTask } from "../run.js";
import type { RunTaskInput, RunTaskOutput } from "../run.js";
import type { RunnerClient } from "./runner-client.js";
import { RunnerHttpError } from "./runner-client.js";

// D-1024: the computer's side of a task run. It claims a run of an agent it advertised, fetches the project as a git
// bundle (checked against the hash in the claim), runs the unchanged runTask in its own Docker with its own CLI login
// (D-295: the harness never reads that login), streams the agent's events, and sends back the output and only the files
// the hosted worker reads after a run. A cancel in a beat's answer stops the agent like a same-file conflict does.

export interface RunnerTaskDeps {
  client: RunnerClient;
  /** this computer's MANDAT_HOME (images, profiles, connections, its own ledger) */
  home: string;
  caps: () => Promise<RunnerCaps>;
  run?: (i: RunTaskInput) => Promise<RunTaskOutput>;
  docker?: DockerRunner;
  /** test seam: run every claimed run with this agent (a fake), whatever the ref says */
  agentOverride?: RunTaskInput["agent"];
  flushMs?: number;
  beatMs?: number;
  log?: (line: string) => void;
}

const RESULT_FILES = ["export/diff.patch", "verify/report-b.json", "notes.txt", ...[0, 1, 2, 3, 4].flatMap((n) => [`ui/route-${n}.png`, `ui/base-route-${n}.png`])];

/** The run's files for the hosted worker: the whitelist, smallest budget first to the text files; screenshots only if they fit. */
export function resultFiles(runDir: string | null): { path: string; data: string }[] {
  if (!runDir) return [];
  const out: { path: string; data: string }[] = [];
  let bytes = 0;
  for (const rel of RESULT_FILES) {
    const f = path.join(runDir, rel);
    if (!existsSync(f) || !statSync(f).isFile()) continue;
    const size = statSync(f).size;
    if (bytes + size > RUNNER_RESULT_MAX_BYTES) continue;
    bytes += size;
    out.push({ path: rel, data: readFileSync(f).toString("base64") });
  }
  return out;
}

/** RunTaskOutput → JSON for the hosted worker (no run directory: it is this computer's) */
export function outputJson(o: RunTaskOutput): RunnerRunOutput {
  const { runDir: _runDir, oracle, ...rest } = o;
  const oracleJson = oracle ? (oracle.ok ? { ...oracle, tests: oracle.tests.map((t) => ({ path: t.path, data: t.data.toString("base64") })) } : oracle) : undefined;
  return JSON.parse(JSON.stringify({ ...rest, ...(oracleJson ? { oracle: oracleJson } : {}) })) as RunnerRunOutput;
}

const fromB64 = (s: string): Buffer => Buffer.from(s, "base64");

async function runOne(d: RunnerTaskDeps, r: RunnerTaskRun): Promise<void> {
  const log = d.log ?? (() => undefined);
  const dir = path.join(d.home, "runner", r.run_id);
  mkdirSync(dir, { recursive: true });
  let cancel = false;
  let lost = false;
  const events: StreamEvent[] = [];
  let usd: number | undefined;
  const flush = async () => {
    if (lost || (events.length === 0 && usd === undefined)) return;
    const batch = events.splice(0, 200);
    await d.client.runEvents(r.run_id, { events: batch as unknown as Record<string, unknown>[], ...(usd !== undefined ? { usd } : {}) }).catch((e: unknown) => {
      if (e instanceof RunnerHttpError && e.status === 409) lost = true;
    });
  };
  const beat = setInterval(() => {
    void d.client.runBeat(r.run_id).then((b) => (cancel = cancel || b.cancel)).catch((e: unknown) => {
      if (e instanceof RunnerHttpError && e.status === 409) lost = true;
    });
  }, d.beatMs ?? RUNNER_BEAT_SECONDS * 1000);
  const flusher = setInterval(() => void flush(), d.flushMs ?? 1000);
  try {
    const bundle = await d.client.runBundle(r.run_id);
    if (`sha256:${createHash("sha256").update(bundle).digest("hex")}` !== r.bundle_sha256) throw new Error("bundle hash mismatch");
    const bundleFile = path.join(dir, "project.bundle");
    writeFileSync(bundleFile, bundle);
    const mirrorPath = path.join(dir, "project.git");
    const cloned = await cleanGit({ tmpHome: dir }).run(["clone", "-q", "--mirror", bundleFile, mirrorPath], { cwd: dir });
    if (cloned.code !== 0) throw new Error("bundle did not unpack");
    const contractPath = path.join(dir, "contract.json");
    writeFileSync(contractPath, JSON.stringify(r.contract, null, 2) + "\n");
    const o = r.options;
    const cli = agentOf(r.agent);
    if (!cli) throw new Error("unknown agent");
    log(`[runner] ${r.task_id}: running ${r.agent} (attempt ${r.attempt})`);
    const out = await (d.run ?? runTask)({
      home: d.home, contractPath, agent: d.agentOverride ?? cli, keep: false, json: true, mirror: "project", mirrorPath,
      ...(d.docker ? { docker: d.docker } : {}),
      hooks: { onStream: (e) => void events.push(e), onUsage: (_id, u) => void (usd = u), stopRequested: () => (cancel ? "conflict" : null) },
      ...(o.profile ? { profile: o.profile as unknown as HarnessProfile } : {}),
      ...(o.subjects ? { subjects: o.subjects } : {}),
      ...(o.hidden ? { hidden: { dir: o.hidden.dir, files: o.hidden.files.map((f) => ({ path: f.path, data: fromB64(f.data) })), ...(o.hidden.scope ? { scope: o.hidden.scope } : {}) } } : {}),
      ...(o.applyFiles ? { applyFiles: o.applyFiles.map((f) => ({ path: f.path, data: f.data === null ? null : fromB64(f.data) })) } : {}),
      ...(o.jobFiles ? { jobFiles: o.jobFiles.map((f) => ({ path: f.path, data: fromB64(f.data) })) } : {}),
      ...(o.oracleGrade ? { oracleGrade: o.oracleGrade } : {}),
      ...(o.oracle ? { oracle: true } : {}),
      ...(o.review ? { review: o.review } : {}),
      ...(o.grantOnce ? { grantOnce: o.grantOnce } : {}),
      ...(o.catalogSkills ? { catalogSkills: o.catalogSkills } : {}),
      ...(o.mcpBudgets ? { mcpBudgets: o.mcpBudgets } : {}),
      ...(o.memoryBlock ? { memoryBlock: o.memoryBlock } : {}),
    });
    clearInterval(flusher);
    await flush();
    if (lost) {
      log(`[runner] ${r.task_id}: the server gave the run to the queue meanwhile; result dropped`);
      return;
    }
    await d.client.runResult(r.run_id, { output: outputJson(out), files: resultFiles(out.runDir) });
    log(`[runner] ${r.task_id}: done (${out.verdict?.result ?? out.error?.code ?? "no verdict"})`);
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 300);
    log(`[runner] ${r.task_id}: failed: ${msg}`);
    await d.client.runFailed(r.run_id, msg).catch(() => undefined);
  } finally {
    clearInterval(beat);
    clearInterval(flusher);
    rmSync(dir, { recursive: true, force: true });
  }
}

/** One pass: a heartbeat with the capabilities, then at most one claimed run, to its end. Returns how many ran. */
export async function runnerTaskOnce(d: RunnerTaskDeps): Promise<number> {
  await d.client.heartbeat(await d.caps());
  const runs = await d.client.claimRuns(1);
  for (const r of runs) await runOne(d, r);
  return runs.length;
}

/** The computer's loop until the signal: a pass every pollMs while idle (the heartbeat keeps it live for routing). */
export async function runnerTaskLoop(d: RunnerTaskDeps & { signal: AbortSignal; pollMs?: number }): Promise<void> {
  while (!d.signal.aborted) {
    let n = 0;
    try {
      n = await runnerTaskOnce(d);
    } catch (e) {
      if (e instanceof RunnerHttpError && e.status === 401) throw e; // revoked: stop, the person must connect again
      d.log?.(`[runner] ${e instanceof Error ? e.message.slice(0, 200) : "error"}`);
    }
    if (n === 0) await new Promise<void>((r) => {
      const t = setTimeout(r, d.pollMs ?? RUNNER_BEAT_SECONDS * 1000);
      d.signal.addEventListener("abort", () => (clearTimeout(t), r()), { once: true });
    });
  }
}
