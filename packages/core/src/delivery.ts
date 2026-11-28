import type { VerdictResult, VerifyMode } from "@mandat/contract";
import { sealPolicy, untestedOf } from "./job.js";
import type { JobEvidence } from "./job.js";

// Демо промпт т. 6.3 / спец. т. 8: what the gate does with a verdict at a given effective level. Pure.
export type WaitReason = "unknown" | "risk_cap" | "level_up" | "ruleset_missing" | "d7_missing" | "merge_blocked";
export type DeliveryAction =
  | { kind: "none" }
  | { kind: "branch_only" }
  | { kind: "draft_pr" }
  | { kind: "pr_then_auto_merge"; notify: boolean }
  | { kind: "hold"; wait_reason: WaitReason };

/**
 * D-791 (D-740 for a single task, within D-741): an UNKNOWN whose every reason is a surviving mutant (the seal policy
 * "clean") and that has at least one changed line to show as its note. An equivalent mutant can never be killed, so a
 * person may approve it with one tap; it never goes into main by itself (autoApply stays VERIFIED-only).
 */
export function notedUnknown(v: { result: VerdictResult; reasons: readonly string[]; evidence: readonly JobEvidence[] }): boolean {
  return v.result === "UNKNOWN" && sealPolicy(v.result, v.reasons) === "clean" && untestedOf(v.evidence).length > 0;
}

/** noted (D-791): the UNKNOWN is a notedUnknown — it gets a branch for a person, never a PR that merges by itself */
export function decideDelivery(i: { result: VerdictResult; effectiveLevel: 0 | 1 | 2 | 3; mode: VerifyMode; origin: "mandat" | "external_pr"; noted?: boolean }): DeliveryAction {
  // An external PR already exists: Mandat only posts its check run, never a branch/PR/ready/merge.
  if (i.origin === "external_pr" || i.mode === "external") return { kind: "none" };
  if (i.result === "FAILED") return { kind: "none" };
  if (i.result === "UNKNOWN") return i.noted === true ? { kind: "branch_only" } : { kind: "hold", wait_reason: "unknown" };
  switch (i.effectiveLevel) {
    case 0:
      return { kind: "branch_only" };
    case 1:
      return { kind: "draft_pr" };
    case 2:
      return { kind: "pr_then_auto_merge", notify: true };
    case 3:
      return { kind: "pr_then_auto_merge", notify: false };
  }
}

/** After VERIFY_2 (D7 for head_sha): level ≥ 2 merges; ≤ 1 holds with the reason that capped it (т. 6.3). */
export function afterVerify2(i: { level: 0 | 1 | 2 | 3; reasons: string[] }): { kind: "merge" } | { kind: "hold"; wait_reason: WaitReason } {
  if (i.level >= 2) return { kind: "merge" };
  if (i.reasons.includes("d7_missing")) return { kind: "hold", wait_reason: "d7_missing" };
  if (i.reasons.includes("ruleset_missing")) return { kind: "hold", wait_reason: "ruleset_missing" };
  if (i.reasons.includes("unknown")) return { kind: "hold", wait_reason: "unknown" };
  if (i.reasons.includes("risk_cap")) return { kind: "hold", wait_reason: "risk_cap" };
  return { kind: "hold", wait_reason: "level_up" };
}
