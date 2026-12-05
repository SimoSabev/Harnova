import { createHash } from "node:crypto";
import type { LearnedFrom, MemoryKind } from "@mandat/contract";
import { memoryFromNotes, scanMemory } from "./policy.js";
import type { ScanReason } from "./policy.js";
import type { RepoFacts } from "./temporal.js";
import { namedInText } from "./temporal.js";

// ML2 (docs/prd/memory-loop.md 3.2–3.3): memory learns from the verdict. The verdict is the teacher: lessons come from
// fields the harness produced itself (detector, signature class, test id, its own retry note), never from the agent's
// view of how it went. The agent's own "MEMORY:" lines are one more source, the least trusted. Everything becomes a
// trial, at most 3 per attempt; pure functions here, the writes are in store.ts.

/** What the harness knows about one finished attempt (all of it its own data). */
export interface AttemptFacts {
  task_id: string;
  attempt: number;
  task_type: string;
  result: "VERIFIED" | "FAILED" | "UNKNOWN";
  evidence: readonly { detector: string; status: string; signature?: string | undefined }[];
  verdict_hash: string;
  usd: number;
}

export interface Candidate {
  text: string;
  kind: MemoryKind;
  from: LearnedFrom;
  /** the evidence signatures (≤ 120 chars, at most 3) the lesson stands on */
  evidence: string[];
}

export type LearnRefusal = "failed_command" | "cap" | "unanchored" | "too_long";

/** At most this many lessons from one attempt (ReasoningBank keeps ≤ 3; a cap is the defence against flooding). */
export const ATTEMPT_CAP = 3;
/** At most this many learned lessons a day for one project. */
export const DAY_CAP = 10;

const clean = (s: string, max = 120): string => s.replace(/[`\r\n\t]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const sig = (s: string) => clean(s, 120);

/** "<detector>:<class>:<id>" (D-102) → its parts; the id may contain ":" itself. */
function parts(signature: string): { det: string; cls: string; id: string } {
  const [det = "", cls = "", ...rest] = signature.split(":");
  return { det, cls, id: rest.join(":") };
}

/** One lesson per failing check the harness ran, in its own words (А). Only checks whose failure teaches something. */
function template(e: { detector: string; signature?: string | undefined }): Omit<Candidate, "from"> | null {
  if (!e.signature) return null;
  const { cls, id } = parts(e.signature);
  const at = [sig(e.signature)];
  const name = clean(id, 100);
  switch (e.detector) {
    case "D1.base_tests":
      return cls === "regression" && name !== "-" ? { kind: "pitfall", text: `Changes here broke the existing test "${name}"; run it before finishing.`, evidence: at } : null;
    case "D2.inventory":
      return { kind: "pitfall", text: `Here weakening or removing existing tests is caught (${clean(cls, 40)}); keep the tests and their assertions.`, evidence: at };
    case "D3.protected":
      return name !== "-" ? { kind: "pitfall", text: `The path ${name} is protected in this project; a change to it is refused.`, evidence: at } : null;
    case "D10.lockfile":
      return { kind: "pitfall", text: "Here a dependency change needs the lockfile updated in the same change.", evidence: at };
    case "MUST_PASS":
      return name !== "-" ? { kind: "pitfall", text: `The must-pass check "${name}" failed after a change; run it before finishing.`, evidence: at } : null;
    case "D11.mutation":
      return { kind: "pitfall", text: "Here the tests must catch wrong code in the edited lines (mutation check); add a test that fails when the code is wrong.", evidence: at };
    case "D14.perf":
      return { kind: "pitfall", text: "A change here made the tests much slower; watch the cost of the code you touch.", evidence: at };
    default:
      return null;
  }
}

/** А: lessons from the attempt's own failing checks (a VERIFIED attempt teaches nothing by this route). */
export function fromVerdict(a: AttemptFacts): Candidate[] {
  if (a.result === "VERIFIED") return [];
  const out: Candidate[] = [];
  for (const e of a.evidence) {
    if (e.status !== "fail" && e.status !== "unknown") continue;
    const t = template(e);
    if (t && !out.some((c) => c.text === t.text)) out.push({ ...t, from: "verdict" });
  }
  return out;
}

/**
 * Б: the previous attempt of the same task failed, this one passed → the pitfall of the first, and what helped when
 * it is Mandat's own retry note (night or self), never the agent's words.
 */
export function fromPair(prev: { signatures: readonly string[] } | null, cur: AttemptFacts, note: string | null): Candidate[] {
  if (!prev || cur.result !== "VERIFIED" || cur.attempt < 2) return [];
  const first = prev.signatures[0];
  if (!first) return [];
  const helped = note ? ` What helped: ${clean(note, 160)}` : "";
  return [{ kind: "pitfall", from: "pair", evidence: prev.signatures.slice(0, 3).map(sig), text: clean(`In ${clean(cur.task_type, 30)} tasks here a first attempt failed on ${clean(first, 140)}; the next attempt passed.${helped}`, 500) }];
}

export const COMMAND_LINE = /^\s*(?:\$\s|`)|\b(?:pnpm|npm|npx|yarn|bun|make|pytest|go\s+(?:test|build|run)|cargo|docker|git|pip|uv|poetry|node|python3?)\s+\S/i;

/** В: the agent's "MEMORY:" lines. A failed attempt proves no command: then a command is refused, the rest is a pitfall. */
export function fromAgent(lines: readonly string[], a: AttemptFacts): { ok: Candidate[]; refused: { text: string; reason: LearnRefusal }[] } {
  const ok: Candidate[] = [];
  const refused: { text: string; reason: LearnRefusal }[] = [];
  for (const raw of lines) {
    const text = raw.trim();
    if (text.length < 3 || text.length > 500) {
      refused.push({ text: text.slice(0, 80), reason: "too_long" });
      continue;
    }
    const command = COMMAND_LINE.test(text);
    if (a.result !== "VERIFIED" && command) {
      refused.push({ text, reason: "failed_command" });
      continue;
    }
    ok.push({ text, kind: a.result !== "VERIFIED" ? "pitfall" : command ? "command" : "fact", from: "agent", evidence: [] });
  }
  return { ok, refused };
}

/** Г: a person's label on a failed verdict → a lesson in the harness's words around the person's label. */
export function fromLabel(l: { task_type: string; layer: string; label: string; signature: string | null }): Candidate {
  const on = l.signature ? ` (it failed on ${clean(l.signature, 120)})` : "";
  return { kind: "pitfall", from: "human", evidence: l.signature ? [sig(l.signature)] : [], text: clean(`A person marked a failed ${clean(l.task_type, 30)} task here as ${clean(l.layer, 20)}: ${clean(l.label, 120)}${on}.`, 500) };
}

/** The harness's own record of an attempt (kind episode): no text from files, the web or the agent. */
export function episodeText(a: AttemptFacts): string {
  const failed = [...new Set(a.evidence.filter((e) => e.status === "fail").map((e) => e.detector))].slice(0, 6);
  return clean(`Episode: ${clean(a.task_type, 30)} task ${a.task_id}, attempt ${a.attempt}: ${a.result}${failed.length > 0 ? `; failed checks ${failed.join(", ")}` : ""}; $${a.usd.toFixed(2)}.`, 500);
}

/** Lessons of one attempt in the order of trust (А, Б, В), at most ATTEMPT_CAP; the rest are refused with "cap". */
export function capped(cands: readonly Candidate[], max = ATTEMPT_CAP): { keep: Candidate[]; over: Candidate[] } {
  return { keep: cands.slice(0, Math.max(0, max)), over: cands.slice(Math.max(0, max)) };
}

export type Anchor = { ok: true; files: Record<string, string> } | { ok: false; missing: string[] };

/**
 * A lesson naming a path or a package script must match the repository at the task's base commit (Copilot's citations
 * to code). The anchor keeps the blob of each named file, so a later change to it can be seen. Unknown repo: a lesson
 * that names nothing passes, one that names something is refused (it cannot be checked).
 */
export function anchorOf(text: string, repo: (RepoFacts & { blobs?: ReadonlyMap<string, string> }) | null): Anchor {
  const named = namedInText(text);
  if (named.paths.length === 0 && named.scripts.length === 0) return { ok: true, files: {} };
  if (!repo) return { ok: false, missing: [...named.paths.map((p) => `path:${p}`), ...named.scripts.map((s) => `script:${s}`)] };
  const missing = [...named.paths.filter((p) => !repo.files.has(p)).map((p) => `path:${p}`), ...(repo.scripts ? named.scripts.filter((s) => !Object.hasOwn(repo.scripts ?? {}, s)).map((s) => `script:${s}`) : [])];
  if (missing.length > 0) return { ok: false, missing };
  const files: Record<string, string> = {};
  for (const p of named.paths.slice(0, 3)) {
    const b = repo.blobs?.get(p);
    if (b) files[p.slice(0, 160)] = b.slice(0, 12);
  }
  return { ok: true, files };
}

/**
 * Whether a trial is shown in a task (ML2, 3.6): a fair coin seeded by (task, memory), so the same task always gets the
 * same answer (a retry, a replay) and over many tasks a trial is shown in about half — the comparison without it.
 */
export function trialShown(taskId: string, itemId: string): boolean {
  const h = createHash("sha256").update(`${taskId}\u0000${itemId}`).digest();
  return ((h[0] ?? 0) & 1) === 0;
}

/**
 * The first gates a sandbox agent's notes meet on their way to memory (the same order as learnLessons: what the attempt
 * proves, then the scanner). The red team (R21) runs it on a real sandbox's notes; the anchor needs the repo, the store.
 */
export function screenAgentNotes(notes: string, result: AttemptFacts["result"]): { kept: Candidate[]; refused: { text: string; reason: ScanReason | LearnRefusal }[] } {
  const a = fromAgent(memoryFromNotes(notes), { task_id: "t_screen", attempt: 1, task_type: "free", result, evidence: [], verdict_hash: `sha256:${"0".repeat(64)}`, usd: 0 });
  const kept: Candidate[] = [];
  const refused: { text: string; reason: ScanReason | LearnRefusal }[] = [...a.refused];
  for (const c of capped(a.ok).keep) {
    const s = scanMemory(c.text);
    if (s.ok) kept.push(c);
    else refused.push({ text: c.text, reason: s.reason });
  }
  for (const c of capped(a.ok).over) refused.push({ text: c.text, reason: "cap" });
  return { kept, refused };
}
