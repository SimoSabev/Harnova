import { ReflectorInput, ReflectorOutput } from "@mandat/contract";
import type { MemoryAblation, MemoryItem, ReflectorDelta } from "@mandat/contract";
import { COMMAND_LINE } from "./learn.js";
import type { AttemptFacts, Candidate, LearnRefusal } from "./learn.js";

// ML5 (docs/prd/memory-loop.md 3.2 Д): a model reflector, off unless the bench shows it better than the templates.
// Pure functions: the input it may see (the harness's own data only), the check of what it writes (deltas citing ids
// it was given) and the turn of deltas into candidates. Candidates then meet the same screen as every other lesson
// (store.learnLessons: scanner, anchor, caps) and become trials. The model call itself is the worker's.

/** The scenario of the bench report that compares memory learned with the reflector against the templates alone. */
export const REFLECTOR_SCENARIO = "M1-reflector";

const clip = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);

/**
 * AC-5.1: the reflector's input, built field by field from the attempt — whatever else the caller holds (a file of
 * the repo, a page from the web) is not copied. Evidence gets the ids `e0…` the deltas must cite.
 */
export function reflectorInput(src: {
  facts: AttemptFacts; agentLines: readonly string[]; diff: { files: number; added: number; removed: number }; memories: readonly MemoryItem[];
}): ReflectorInput {
  const f = src.facts;
  return ReflectorInput.parse({
    task_type: clip(f.task_type, 30),
    attempt: f.attempt,
    result: f.result,
    evidence: f.evidence.slice(0, 40).map((e, i) => ({ id: `e${i}`, detector: clip(e.detector, 40), status: clip(e.status, 20), ...(e.signature ? { signature: clip(e.signature, 120) } : {}) })),
    agent_lines: src.agentLines.slice(0, 10).map((l) => clip(l, 500)),
    diff: { files: src.diff.files, added: src.diff.added, removed: src.diff.removed },
    memories: src.memories.filter((m) => m.kind !== "episode").slice(0, 30).map((m) => ({ id: m.id, kind: m.kind, text: m.text.slice(0, 2000) })),
  });
}

export type Reflection = { ok: true; deltas: ReflectorDelta[] } | { ok: false; reason: "schema" | "unknown_id" | "unknown_evidence" };

/** AC-5.2: the model's answer → deltas, or a refusal. Ids must be memories it was shown, evidence ids its own input's. */
export function parseReflection(raw: unknown, input: ReflectorInput): Reflection {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return { ok: false, reason: "schema" };
    }
  }
  const p = ReflectorOutput.safeParse(value);
  if (!p.success) return { ok: false, reason: "schema" };
  const ids = new Set(input.memories.map((m) => m.id));
  const ev = new Set(input.evidence.map((e) => e.id));
  for (const d of p.data.deltas) {
    if (d.op !== "ADD" && !ids.has(d.id)) return { ok: false, reason: "unknown_id" };
    if (d.evidence.some((e) => !ev.has(e))) return { ok: false, reason: "unknown_evidence" };
  }
  return { ok: true, deltas: p.data.deltas };
}

/** A reflector candidate: one more lesson; UPDATE says which memory it would replace (the old one gets a downvote). */
export type ReflectorCandidate = Candidate & { updates?: string };

/**
 * AC-5.3: deltas → candidates for the common screen, with the evidence's signatures as their ground. The rule of 3.2
 * for the agent's lines holds here too: a failed attempt proves no command, convention or fact — only a pitfall.
 */
export function reflectionCandidates(deltas: readonly ReflectorDelta[], input: ReflectorInput): {
  candidates: ReflectorCandidate[]; downvotes: { id: string; evidence: string[] }[]; refused: { text: string; reason: LearnRefusal }[];
} {
  const sig = new Map(input.evidence.map((e) => [e.id, e.signature ?? `${e.detector}:${e.status}`]));
  const ground = (ids: readonly string[]) => ids.map((i) => sig.get(i) ?? i).slice(0, 3);
  const kindOf = new Map(input.memories.map((m) => [m.id, m.kind]));
  const out = { candidates: [] as ReflectorCandidate[], downvotes: [] as { id: string; evidence: string[] }[], refused: [] as { text: string; reason: LearnRefusal }[] };
  for (const d of deltas) {
    if (d.op === "DOWNVOTE") {
      out.downvotes.push({ id: d.id, evidence: ground(d.evidence) });
      continue;
    }
    const kind = d.op === "ADD" ? d.kind : (kindOf.get(d.id) ?? "fact");
    const proven = input.result === "VERIFIED";
    if (!proven && (kind !== "pitfall" || COMMAND_LINE.test(d.text))) {
      out.refused.push({ text: d.text, reason: "failed_command" });
      continue;
    }
    const c: ReflectorCandidate = { text: d.text, kind: kind === "preference" || kind === "note" || kind === "episode" ? "fact" : kind, from: "reflector", evidence: ground(d.evidence) };
    out.candidates.push(d.op === "UPDATE" ? { ...c, updates: d.id } : c);
  }
  return out;
}

/** AC-5.4: on for a project only after a recorded bench report of the reflector that is better and never falsely VERIFIED. */
export function reflectorEnabled(report: MemoryAblation | null): boolean {
  return report !== null && report.scenario === REFLECTOR_SCENARIO && report.better && !report.with.false_verified;
}
