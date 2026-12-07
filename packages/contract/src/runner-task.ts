import { z } from "zod";
import { AgentEnding } from "./run-status.js";
import { ModelId, parseAgentRef } from "./connections.js";
import { LimitWindow } from "./limit-windows.js";
import { Sha256, Verdict } from "./schemas.js";

// D-1022…D-1025: "Свързан компютър". A person's own computer (desktop app or `pnpm mandat runner connect`) joins the
// online org as a runner of kind "task". It runs the agent of a task whose agent is a subscription (<cli>@<account>,
// D-295/D-464) or a saved connection such as a local model (<cli>+<id>, D-393): the hosted server never holds that
// login and never reaches the person's localhost (D-1021). The hosted worker keeps the task and everything in the
// database; only the run (contract → sandbox → export → verdict) happens on the computer, through /api/runner/runs/*.

/** D-1022: an agent the hosted workers cannot run: a subscription login or a saved connection lives on a person's computer */
export function agentNeedsRunner(agent: string): boolean {
  const r = parseAgentRef(agent);
  return r !== null && "via" in r && (r.via.kind === "account" || r.via.kind === "connection");
}

const RunnerAgentRef = z.string().max(64).refine(agentNeedsRunner, "only a subscription or a saved connection");
// a label or status a person reads; never anything that looks like a key or a token (AGENTS.md rule 5)
const SafeLabel = z.string().min(1).max(60).regex(/^[^\n\r\t]*$/).refine((s) => !/mdt_|sk-|oat01|mrs_|mrr_|Bearer/i.test(s), "secret-looking text");

/** D-1023: what a computer can run — names and status only (never a token, a key or a path) */
export const RunnerAgentCap = z
  .object({
    ref: RunnerAgentRef,
    kind: z.enum(["subscription", "local", "connection"]),
    /** ready = signed in / the local server answered at the last look; signed_out = the CLI said it is not logged in */
    status: z.enum(["ready", "signed_out", "unreachable"]),
    /** the model the computer runs for it (the contract's channel names it); null = the CLI's own default */
    model: ModelId.nullable(),
    label: SafeLabel,
  })
  .strict();
export type RunnerAgentCap = z.infer<typeof RunnerAgentCap>;

export const RunnerCaps = z
  .object({
    agents: z.array(RunnerAgentCap).max(40),
    /** the computer also takes tasks paid with its own API keys (its own llm-proxy); off by default */
    api_keys: z.boolean(),
    slots: z.number().int().min(0).max(8),
    version: z.string().min(1).max(40).regex(/^[A-Za-z0-9._+-]+$/),
  })
  .strict();
export type RunnerCaps = z.infer<typeof RunnerCaps>;

export const RunnerHeartbeatBody = z.object({ caps: RunnerCaps.optional() }).strict();
export type RunnerHeartbeatBody = z.infer<typeof RunnerHeartbeatBody>;

/** a runner that has not beaten for this long is offline; its run goes back to the queue (as a worker's task, D-940) */
export const RUNNER_STALE_SECONDS = 45;
export const RUNNER_BEAT_SECONDS = 10;

export type RunnerRunRoute = { kind: "run_claim" } | { kind: "run_bundle" | "run_beat" | "run_events" | "run_result" | "run_failed"; id: string };

/** The run routes, or null. Only POST; the query string is ignored; a run id is a uuid. */
export function runnerRunRoute(method: string, url: string): RunnerRunRoute | null {
  if (method !== "POST") return null;
  const p = url.split("?")[0] ?? "";
  if (p === "/api/runner/runs/claim") return { kind: "run_claim" };
  const m = /^\/api\/runner\/runs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(bundle|beat|events|result|failed)$/.exec(p);
  return m ? { kind: `run_${m[2]}` as RunnerRunRoute["kind"], id: m[1] as string } as RunnerRunRoute : null;
}

const B64 = z.string().max(8 * 1024 * 1024).regex(/^[A-Za-z0-9+/]*={0,2}$/);
const RelPath = z.string().min(1).max(300).refine((p) => !p.startsWith("/") && !p.split("/").some((s) => s === ".." || s === ""), "relative path without ..");
const B64File = z.object({ path: RelPath, data: B64 }).strict();
const B64FileOrDelete = z.object({ path: RelPath, data: B64.nullable() }).strict();

/** D-1024: what processTask hands runTask besides the contract — serialisable; MCP secrets and org keys never leave the server */
export const RunnerRunOptions = z
  .object({
    profile: z.record(z.string(), z.unknown()).optional(),
    subjects: z.array(z.string().max(80)).max(10).optional(),
    hidden: z.object({ dir: z.string().max(200), files: z.array(B64File).max(500), scope: z.array(z.string().max(300)).max(500).optional() }).strict().optional(),
    applyFiles: z.array(B64FileOrDelete).max(2000).optional(),
    jobFiles: z.array(z.string().max(300)).max(2000).optional(),
    oracleGrade: z.object({ threshold: z.number() }).strict().optional(),
    oracle: z.boolean().optional(),
    review: z.literal("advisory").optional(),
    grantOnce: z.array(z.string().max(200)).max(50).optional(),
    catalogSkills: z.record(z.string(), z.string().max(200_000)).optional(),
    mcpBudgets: z.record(z.string(), z.number()).optional(),
    memoryBlock: z.string().max(200_000).optional(),
  })
  .strict();
export type RunnerRunOptions = z.infer<typeof RunnerRunOptions>;

export const RunnerTaskRun = z
  .object({
    run_id: z.string().uuid(),
    task_id: z.string().min(1).max(80),
    attempt: z.number().int().positive(),
    agent: RunnerAgentRef,
    /** the contract the hosted worker wrote and hashed (the runner checks it with the Contract schema before it runs) */
    contract: z.record(z.string(), z.unknown()),
    options: RunnerRunOptions,
    /** the hash of the git bundle of the project's mirror (POST …/bundle); the runner checks it before it unpacks */
    bundle_sha256: Sha256,
  })
  .strict();
export type RunnerTaskRun = z.infer<typeof RunnerTaskRun>;

export const RunnerRunClaimBody = z.object({ limit: z.number().int().min(1).max(4).default(1) }).strict();
export const RunnerRunClaimReply = z.object({ runs: z.array(RunnerTaskRun).max(4) }).strict();
export type RunnerRunClaimReply = z.infer<typeof RunnerRunClaimReply>;
export const RunnerRunBeatReply = z.object({ cancel: z.boolean() }).strict();

/** the agent's live stream (StreamEvent each; the server drops what does not parse) */
export const RunnerRunEventsBody = z.object({ events: z.array(z.record(z.string(), z.unknown())).max(200), usd: z.number().min(0).max(10_000).optional() }).strict();
export type RunnerRunEventsBody = z.infer<typeof RunnerRunEventsBody>;

/** the files of a run directory the worker reads after a run (daemon.ts, job-task.ts); nothing else comes back */
export const runnerFilePath = z.string().regex(/^(export\/diff\.patch|verify\/report-b\.json|notes\.txt|ui\/(base-)?route-[0-4]\.png)$/);
export const RUNNER_RESULT_MAX_BYTES = 4 * 1024 * 1024;

const OracleOut = z.union([
  z.object({ ok: z.literal(true), tests: z.array(B64File).max(500), problems: z.array(z.unknown()).max(500), base: z.unknown().nullable(), api: z.string().max(200_000).optional(), baseFiles: z.array(z.string().max(300)).max(20_000).optional() }).strict(),
  z.object({ ok: z.literal(false), code: z.string().max(100) }).strict(),
]);

/** RunTaskOutput as JSON (run.ts); runDir is the server's, the ledger range is the computer's own ledger */
export const RunnerRunOutput = z
  .object({
    verdict: Verdict.nullable(),
    exit: z.union([z.literal(0), z.literal(2), z.literal(3), z.literal(5), z.literal(10), z.literal(20), z.literal(130)]),
    ledger: z.object({ from: z.number().int(), to: z.number().int() }).strict().nullable(),
    agentExit: z.number().int().nullable(),
    error: z.object({ code: z.string().regex(/^E_[A-Z_]{1,60}$/), message: z.string().max(500) }).strict().optional(),
    limit: z.object({ retry_after_s: z.number().nullable(), resets_at: z.string().max(40).nullable() }).optional(),
    windows: z.array(LimitWindow).max(8).optional(),
    authFailed: z.boolean().optional(),
    asks: z.array(z.object({ tool: z.string().max(200), reason: z.string().max(500) }).strict()).max(50).optional(),
    agentEnd: AgentEnding.optional(),
    stopped: z.enum(["timeout", "budget_stop", "conflict", "no_tools", "disk_full"]).optional(),
    oracle: OracleOut.optional(),
  })
  .strict();
export type RunnerRunOutput = z.infer<typeof RunnerRunOutput>;

export const RunnerRunResultBody = z
  .object({ output: RunnerRunOutput, files: z.array(z.object({ path: runnerFilePath, data: B64 }).strict()).max(11) })
  .strict()
  .refine((b) => new Set(b.files.map((f) => f.path)).size === b.files.length, "one entry per file");
export type RunnerRunResultBody = z.infer<typeof RunnerRunResultBody>;
export const RunnerRunFailedBody = z.object({ error: z.string().min(1).max(300) }).strict();

/** D-1027: what a task that waits for a computer says (the web and the worker log) */
export function runnerWaitText(name: string | null): string {
  return name ? `чака компютъра ${name}` : "чака свързан компютър";
}
