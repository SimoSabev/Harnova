import type { VisualSpec, VisualStepState, VisualTone } from "@mandat/contract";
import type { Key, T } from "../i18n/t";
import { chatItems, usageOf } from "./chat";
import type { FeedCheck, FeedTask, StreamLine } from "./chat";
import { isAnswering } from "./conversation-types";
import { GATES } from "./job-strategy";
import type { ConversationFeed } from "./conversation-types";

// D-900 (Simo 3.12.2026: "while a task runs Harnova must feel alive"): the seven steps of a run — interview → spec →
// hidden tests (red on the old code) → the sandbox → the recheck → the verdict → the ledger — with what is being done
// now and what comes next, and the artifacts (visual objects) each step leaves the moment it is reached. Pure: the same
// facts the page already reads (the conversation's feed, the task's stream and checks); every artifact is a VisualSpec,
// the same data a model may send, drawn by the same components.

export const FLOW = ["interview", "spec", "oracle", "sandbox", "recheck", "verdict", "ledger"] as const;
export type FlowStepId = (typeof FLOW)[number];
export interface FlowStep { id: FlowStepId; state: VisualStepState; note?: string }
/** an artifact and the step it was made after */
export interface Artifact { id: string; step: FlowStepId; spec: VisualSpec }
export interface RunArtifacts { flow: FlowStep[]; now: FlowStepId | null; next: FlowStepId | null; artifacts: Artifact[] }

export const stepKey = (id: FlowStepId): Key => `art.step.${id}`;

function finish(flow: FlowStep[], artifacts: Artifact[]): RunArtifacts {
  const at = flow.findIndex((s) => s.state === "now" || s.state === "you");
  // nothing runs after a failure: no "next" then
  const stopped = at < 0 && flow.some((s) => s.state === "fail");
  const next = stopped ? undefined : flow.slice(at + 1).find((s) => s.state === "next");
  return { flow, now: at >= 0 ? (flow[at]?.id ?? null) : null, next: next?.id ?? null, artifacts };
}

/** a hash as a person reads it: the first characters after "sha256:" */
const shortHash = (h: string, n: number): string => h.replace(/^sha256:/, "").slice(0, n);
const step = (id: FlowStepId, state: VisualStepState, note?: string): FlowStep => (note ? { id, state, note } : { id, state });
const GATE_TONE: Record<string, VisualTone> = { pass: "ok", fail: "bad", unknown: "warn", "n/a": "mute", pending: "mute" };
const short = (detector: string): string => detector.split(".")[0] ?? detector;
const order = (d: string): number => Number(/^D(\d+)/.exec(d)?.[1] ?? 99);

const KNOWN_GATES = new Set<string>(GATES);
function gateNote(t: T, id: string, status: string): string {
  const st = t(`job.gateStatus.${status === "n/a" ? "na" : status}` as Key);
  return `${KNOWN_GATES.has(id) ? t(`job.gate.${id}` as Key) : id} · ${st}`;
}

/** The check map: D1–D4 first, then the rest by number; one cell per check (the person reads the note). */
function checkMap(t: T, rows: readonly { id: string; status: string }[]): VisualSpec {
  const sorted = [...rows].sort((a, b) => order(a.id) - order(b.id) || a.id.localeCompare(b.id)).slice(0, 64);
  return { kind: "grid", title: t("art.map"), cells: sorted.map((r) => ({ label: short(r.id), tone: GATE_TONE[r.status] ?? "mute", note: gateNote(t, r.id, r.status).slice(0, 120) })) };
}

const VERDICT_KEY: Record<string, Key> = { VERIFIED: "verdict.verified", FAILED: "verdict.failed", UNKNOWN: "verdict.unknown" };

// ── the conversation's run (interview → … → seal) ──

const STOPPED = new Set(["budget", "expired", "overloaded", "failed", "limit"]);

export function chatArtifacts(f: ConversationFeed, t: T): RunArtifacts {
  const c = f.conversation;
  const approved = c.approved_spec_hash !== null;
  const interview: VisualStepState = approved || c.spec_ready ? "done" : isAnswering(c.status) ? "now" : STOPPED.has(c.status) ? "fail" : c.status === "idle" && f.turns.length > 0 ? "you" : "now";
  const spec: VisualStepState = approved ? "done" : c.spec_ready ? "you" : "next";

  const o = f.oracle ?? null;
  const red = o ? o.red_on_base.filter((x) => x.red).length : 0;
  let oracle: VisualStepState = "next";
  if (approved) {
    if (f.oracle_required === false) oracle = "skip";
    else if (!o || o.status === "building") oracle = "now";
    else if (o.status === "ready") oracle = "you";
    else if (o.status === "approved") oracle = "done";
    else oracle = "fail";
  } else if (f.oracle_required === false) oracle = "skip";

  const j = f.job ?? null;
  const oracleOk = oracle === "done" || oracle === "skip";
  let sandbox: VisualStepState = "next";
  let recheck: VisualStepState = "next";
  let verdict: VisualStepState = "next";
  let ledger: VisualStepState = "next";
  if (oracleOk && j) {
    const past = ["converging", "sealed", "approved", "delivered"].includes(j.status);
    if (j.status === "failed") sandbox = "fail";
    else if (j.status === "parked" || j.question !== null) sandbox = "you";
    else if (j.status === "planning" || j.status === "running") sandbox = "now";
    else if (past) sandbox = "done";
    if (j.status === "converging") recheck = "now";
    else if (j.seal || ["sealed", "approved", "delivered"].includes(j.status)) recheck = "done";
    if (j.seal) verdict = j.seal.verdict === "FAILED" ? "fail" : "done";
    if (j.merged_sha !== null || j.status === "delivered") ledger = "done";
    else if (j.seal) ledger = j.status === "approved" ? "now" : "you";
  }

  const passedUnits = j ? j.units.filter((u) => u.status === "passed").length : 0;
  const ran = j ? j.gates.filter((g) => g.status !== "pending").length : 0;
  const flow = [
    step("interview", interview),
    step("spec", spec),
    step("oracle", oracle, o && o.red_on_base.length > 0 ? t("art.note.tests", { red, of: o.red_on_base.length }) : undefined),
    step("sandbox", sandbox, j && j.units.length > 0 ? t("art.note.units", { n: passedUnits, of: j.units.length }) : undefined),
    step("recheck", recheck, j && j.gates.length > 0 && recheck !== "next" ? t("art.note.gates", { n: ran, of: j.gates.length }) : undefined),
    step("verdict", verdict, j?.seal ? t(VERDICT_KEY[j.seal.verdict] ?? "verdict.unknown") : undefined),
    step("ledger", ledger, j?.seal ? t("art.note.seal", { hash: shortHash(j.seal.hash, 8) }) : undefined),
  ];

  const artifacts: Artifact[] = [];
  // after the hidden tests: each criterion on the old code (red is the proof the test can fail)
  if (o && o.red_on_base.length > 0 && oracle !== "now") {
    artifacts.push({
      id: "oracle-base", step: "oracle",
      spec: { kind: "grid", title: t("art.oracleGrid"), cells: o.red_on_base.slice(0, 64).map((x) => ({ label: x.criterion_id.slice(0, 80), tone: x.red ? "bad" : "warn", note: t(x.red ? "art.cell.red" : "art.cell.green") })) },
    });
  }
  if (j && sandbox !== "next") {
    // red → green: the criteria green on the old code, and green now (a unit that passed turns its criteria green)
    const criteria = new Set<string>([...(o?.red_on_base.map((x) => x.criterion_id) ?? []), ...j.units.flatMap((u) => u.criteria)]);
    const total = criteria.size;
    if (total > 0) {
      const redBefore = o ? o.red_on_base.filter((x) => x.red).length : 0;
      const green = new Set(j.units.filter((u) => u.status === "passed").flatMap((u) => u.criteria.filter((c) => !u.failing.includes(c))));
      artifacts.push({
        id: "red-green", step: "sandbox",
        spec: { kind: "bars", title: t("art.redGreen"), bars: [{ label: t("art.redBefore"), value: redBefore, max: total, tone: "bad" }, { label: t("art.greenNow"), value: green.size, max: total, tone: green.size === total ? "ok" : "info" }] },
      });
    }
    artifacts.push({
      id: "cost", step: "sandbox",
      spec: { kind: "metrics", title: t("art.cost"), items: [{ label: t("art.spent"), value: t.usd(c.usd) }, { label: t("art.budget"), value: t.usd(c.budget_usd) }, { label: t("art.units"), value: `${passedUnits}/${j.units.length}` }] },
    });
  }
  if (j && j.gates.length > 0 && (recheck === "now" || recheck === "done")) artifacts.push({ id: "map", step: "recheck", spec: checkMap(t, j.gates) });
  if (j?.seal) {
    artifacts.push({
      id: "verdict", step: "verdict",
      spec: { kind: "metrics", title: t("art.verdict"), items: [
        { label: t("art.verdict"), value: t(VERDICT_KEY[j.seal.verdict] ?? "verdict.unknown") },
        { label: t("art.checked"), value: String(j.seal.checked.length) },
        { label: t("art.unchecked"), value: String(j.seal.unchecked.length) },
        { label: t("art.seal"), value: shortHash(j.seal.hash, 12) },
      ] },
    });
  }
  return finish(flow, artifacts);
}

// ── one task's run (the agent in the sandbox → the checks → the verdict) ──

/** The counts a check writes in its summary: passed (or caught) of all. Null when it has none. */
export function checkCounts(e: FeedCheck): { n: number; of: number } | null {
  const s = e.summary;
  const of = /(\d+) of (\d+)/.exec(s);
  if (e.detector === "D5.hidden" && of) return { n: Number(of[2]) - Number(of[1]), of: Number(of[2]) };
  const m = /(\d+)\/(\d+)/.exec(s);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (e.detector === "D11.mutation" && /survived/.test(s)) return { n: b - a, of: b };
  return { n: a, of: b };
}

const COUNTED: { detector: string; label: Key }[] = [
  { detector: "D1.base_tests", label: "art.projectTests" },
  { detector: "D5.hidden", label: "art.hiddenTests" },
  { detector: "D11.mutation", label: "art.mutants" },
  { detector: "D11.oracle", label: "art.oracleCaught" },
];

export interface TaskRunInput { task: FeedTask; lines: readonly StreamLine[]; evidence: readonly FeedCheck[]; now: number; contextPct?: number | null }

export function taskArtifacts(x: TaskRunInput, t: T): RunArtifacts {
  const { task } = x;
  const st = task.state;
  const queued = st === "CREATED" || st === "CONTRACTED" || st === "QUEUED";
  const running = st === "RUNNING" || st === "EXPORTING";
  // a verdict exists only once Mandat checked; a task that stopped before (the agent failed) has none
  const judged = task.verdict_id !== null;
  const checking = st === "GATED" && !judged;
  const agentFailed = !judged && (st === "BLOCKED" || st === "CLOSED" || task.wait_reason?.startsWith("agent_failed:") === true);
  const hidden = x.evidence.find((e) => e.detector === "D5.hidden");

  // queued: the sandbox is being prepared — already the step in progress
  // D-1047: a verdict whose export never ran (INFRA while preparing) — the agent's work never came out, nothing was rechecked
  const neverExported = judged && x.evidence.some((e) => e.detector === "EXPORT" && e.status === "n/a");
  const sandbox: VisualStepState = queued || running ? "now" : agentFailed || neverExported ? "fail" : "done";
  const recheck: VisualStepState = checking ? "now" : neverExported ? "skip" : judged ? "done" : "next";
  const verdict: VisualStepState = !judged ? "next" : task.last_result === "FAILED" ? "fail" : "done";
  const ledger: VisualStepState = task.verdict_id !== null ? "done" : "next";
  const oracle: VisualStepState = hidden ? (hidden.status === "fail" ? "fail" : "done") : "skip";

  const items = chatItems([...x.lines]);
  const tools = items.filter((i) => i.kind === "tool");
  const flow = [
    step("interview", "skip"),
    step("spec", "done", t("art.note.yourWords")),
    step("oracle", oracle),
    step("sandbox", sandbox, tools.length > 0 ? t("art.note.steps", { n: tools.length }) : undefined),
    step("recheck", recheck),
    step("verdict", verdict, judged && task.last_result ? t(VERDICT_KEY[task.last_result] ?? "verdict.unknown") : undefined),
    step("ledger", ledger, ledger === "done" ? t("art.note.chain") : undefined),
  ];

  const artifacts: Artifact[] = [];
  // the agent's timeline: each tool call from its start to the next one (the last to the latest line)
  const t0 = x.lines[0] ? Date.parse(x.lines[0].at) : null;
  const lastAt = x.lines.at(-1) ? Date.parse(x.lines.at(-1)?.at ?? "") : null;
  if (t0 !== null && lastAt !== null && tools.length > 0) {
    const spans = tools.slice(-300).map((it, k, all) => {
      const start = (Date.parse(it.at) - t0) / 1000;
      const nextAt = all[k + 1]?.at;
      const end = ((nextAt ? Date.parse(nextAt) : lastAt) - t0) / 1000;
      const tone: VisualTone = it.state === "denied" || it.state === "error" ? "bad" : it.state === "run" ? "info" : "ok";
      return { lane: it.name.slice(0, 24) || "tool", label: it.summary.slice(0, 120), start_s: Math.max(0, start), end_s: Math.max(start, end), tone };
    });
    artifacts.push({ id: "timeline", step: "sandbox", spec: { kind: "timeline", title: t("art.timeline"), spans } });
  }
  const usage = usageOf([...x.lines]);
  const usd = task.usd > 0 ? task.usd : (usage?.usd ?? 0);
  if (usage || usd > 0) {
    const secs = t0 !== null ? Math.max(0, Math.round(((running ? x.now : (lastAt ?? x.now)) - t0) / 1000)) : null;
    const items2 = [
      ...(usage ? [{ label: t("art.tokensIn"), value: t.num(usage.input) }, { label: t("art.tokensOut"), value: t.num(usage.output) }] : []),
      { label: t("art.spent"), value: t.usd(usd) },
      ...(secs !== null ? [{ label: t("art.time"), value: `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` }] : []),
      ...(x.contextPct != null ? [{ label: t("art.context"), value: `${Math.round(x.contextPct)}%` }] : []),
    ];
    artifacts.push({ id: "cost", step: "sandbox", spec: { kind: "metrics", title: t("art.cost"), items: items2.slice(0, 8) } });
  }
  if (judged && x.evidence.length > 0) {
    const bars = COUNTED.flatMap(({ detector, label }) => {
      const e = x.evidence.find((v) => v.detector === detector);
      const n = e ? checkCounts(e) : null;
      if (!e || !n || n.of === 0) return [];
      return [{ label: t(label), value: n.n, max: n.of, tone: (n.n === n.of ? "ok" : e.status === "fail" ? "bad" : "warn") as VisualTone }];
    });
    if (bars.length > 0) artifacts.push({ id: "tests", step: "recheck", spec: { kind: "bars", title: t("art.tests"), bars } });
    artifacts.push({ id: "map", step: "recheck", spec: checkMap(t, x.evidence.map((e) => ({ id: e.detector, status: e.status }))) });
    const fails = x.evidence.filter((e) => e.status === "fail").length;
    const unknown = x.evidence.filter((e) => e.status === "unknown").length;
    artifacts.push({
      id: "verdict", step: "verdict",
      spec: { kind: "metrics", title: t("art.verdict"), items: [
        { label: t("art.verdict"), value: t(VERDICT_KEY[task.last_result ?? ""] ?? "verdict.unknown") },
        { label: t("art.checked"), value: String(x.evidence.filter((e) => e.status === "pass").length) },
        { label: t("art.failedChecks"), value: String(fails) },
        { label: t("art.unchecked"), value: String(unknown) },
      ] },
    });
  }
  return finish(flow, artifacts);
}
