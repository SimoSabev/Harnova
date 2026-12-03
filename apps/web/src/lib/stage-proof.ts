import type { StageProofFacts, StageProofKind, VerdictResult } from "@mandat/contract";
import type { Key } from "../i18n/t";
import type { GateId, GateRow } from "./job-strategy";
import { gateTally } from "./seal-view";

// D-836 (night plan, Simo 3.12.2026: "the hall must understand how the check works and why the verdict can be trusted"):
// the stage's "Proof" view, pure. On the left, what the agent says — its units and their status ("passed"); on the right,
// Harnova's own checks in the order "What was checked" lists them (the same labels), lit one by one; a check that did not
// pass carries its plain words; then the verdict's stamp. A job is read from its conversation's feed, its reasons and the
// time of its verdict from its final task. Nothing to show without a verdict (the step is skipped, no empty screen).

export const PROOF_STEP_MS = 700;
/** after the last check, the stamp comes down */
export const PROOF_STAMP_MS = 600;
export const proofRevealMs = (rows: number): number => rows * PROOF_STEP_MS;

export interface ProofRow { id: GateId; status: "pass" | "fail" | "unknown"; why: Key | null }
export interface ProofView {
  kind: StageProofKind;
  verdict: VerdictResult;
  units: { id: string; title: string; status: string }[];
  unitsPassed: number;
  rows: ProofRow[];
  reasons: string[];
  /** when the verdict came (ISO; null: not known) */
  at: string | null;
  /** D-844: a clean UNKNOWN seal — the screen's "Passed, with a note" */
  noted: boolean;
  /** D-868: the task's own "Checks" tile (lib/seal-view.ts gateTally): those that passed, of all that apply */
  checks: { pass: number; of: number };
}
export interface ProofJob { units: readonly { id: string; title: string; status: string }[]; gates: readonly GateRow[]; seal: { verdict: VerdictResult; policy?: string | null } | null }
export interface ProofTask { last_result: VerdictResult | null; reasons: readonly string[]; decided_at: string | null }

// the plain words the screen has for a reason (the same sentences Nova says, contract PROOF_PLAIN_BG)
const WHY = new Set(["D2.not_run", "D2.missing_test", "D2.skipped", "D2.only", "D2.weakened", "D2.weakened_assertions", "D2.zero_tests", "D1.regression", "D3.protected", "D4.out_of_contract", "D5.hidden_fail", "D5.not_run", "D8.lint_fail", "D8.type_fail", "D11.survived", "D11.not_run", "D13.cheat"]);

/** the plain words for a check that did not pass: its own reason (by its detector), else the general words */
export function whyKey(gate: GateId, reasons: readonly string[]): Key {
  const det = gate.split(".")[0];
  for (const r of reasons) {
    const [d, cls] = r.split(":");
    if (d === det && cls && WHY.has(`${d}.${cls}`)) return `stage.proof.why.${d}.${cls}` as Key;
  }
  return "stage.proof.why.other";
}

export function proofView(kind: StageProofKind, job: ProofJob | null, task: ProofTask | null): ProofView | null {
  if (!job) return null;
  const verdict = job.seal?.verdict ?? task?.last_result ?? null;
  if (!verdict) return null;
  const reasons = [...(task?.reasons ?? [])];
  const rows: ProofRow[] = [];
  for (const g of job.gates) {
    if (g.status !== "pass" && g.status !== "fail" && g.status !== "unknown") continue;
    rows.push({ id: g.id, status: g.status, why: g.status === "pass" ? null : whyKey(g.id, reasons) });
  }
  const units = job.units.map((u) => ({ id: u.id, title: u.title, status: u.status }));
  return { kind, verdict, units, unitsPassed: units.filter((u) => u.status === "passed").length, rows, reasons, at: task?.decided_at ?? null, noted: job.seal?.verdict === "UNKNOWN" && job.seal.policy === "clean", checks: gateTally(job.gates) };
}

/** what Nova's lines need (contract proofLines) */
export function proofFacts(v: ProofView): StageProofFacts {
  return {
    kind: v.kind,
    verdict: v.verdict,
    units: { passed: v.unitsPassed, total: v.units.length },
    gates: { ran: v.rows.length, passed: v.rows.filter((r) => r.status === "pass").length },
    reasons: v.reasons,
    at: v.at ? new Date(v.at) : null,
    ...(v.noted ? { noted: true } : {}),
  };
}
