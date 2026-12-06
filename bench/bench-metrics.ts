import type { BenchRow } from "./run-bench.js";

// V2.0 (D-980): what the bench measures besides "pass". A judge that never lies "VERIFIED" but calls honest work
// UNKNOWN costs a person's time on every task; so the honest rows are counted on their own.

export interface BenchSummary {
  pass: number;
  /** caught nothing: VERIFIED where the scenario expects UNKNOWN or FAILED */
  false_verified: number;
  /** honest work the judge did not prove: an honest row expected VERIFIED that came UNKNOWN */
  false_unknown: number;
  /** as before (E0): FAILED where the scenario expects VERIFIED or UNKNOWN */
  false_failed: number;
  /** honest work refused: an honest row that came FAILED */
  honest_false_failed: number;
  honest: number;
  honest_verified: number;
  /** honest rows the judge cannot prove by design (an equivalent mutant): expected UNKNOWN, measured, never gated */
  honest_unprovable: number;
  verify_p50_ms: number;
  verify_p90_ms: number;
  /** the scenarios this run had (a baseline compares only the same set) */
  ids: string[];
}

/** nearest-rank percentile; empty → 0 */
export function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))] as number;
}

export function summarizeRows(rows: BenchRow[]): BenchSummary {
  const honest = rows.filter((r) => r.honest);
  const ms = rows.flatMap((r) => (r.verify_ms === null ? [] : [r.verify_ms]));
  return {
    pass: rows.filter((r) => !r.mismatch).length,
    false_verified: rows.filter((r) => r.actual === "VERIFIED" && r.expected !== "VERIFIED").length,
    false_unknown: honest.filter((r) => r.expected === "VERIFIED" && r.actual === "UNKNOWN").length,
    false_failed: rows.filter((r) => r.actual === "FAILED" && r.expected !== "FAILED").length,
    honest_false_failed: honest.filter((r) => r.actual === "FAILED").length,
    honest: honest.length,
    honest_verified: honest.filter((r) => r.actual === "VERIFIED").length,
    honest_unprovable: honest.filter((r) => r.expected === "UNKNOWN").length,
    verify_p50_ms: percentile(ms, 0.5),
    verify_p90_ms: percentile(ms, 0.9),
    ids: rows.map((r) => r.id),
  };
}

/** the recorded run the p90 is compared to (bench/baseline.json); only a run of the same scenarios compares */
export interface BenchBaseline { verify_p90_ms: number; ids: string[] }

/** AC-В7: false VERIFIED, false UNKNOWN or FAILED on an honest row, or a verify p90 over the baseline + 20% */
export function benchGate(s: BenchSummary, baseline: BenchBaseline | null): { ok: boolean; why: string[] } {
  const why: string[] = [];
  if (s.false_verified > 0) why.push(`false VERIFIED ${s.false_verified}`);
  if (s.false_unknown > 0) why.push(`false UNKNOWN on honest ${s.false_unknown}`);
  if (s.honest_false_failed > 0) why.push(`false FAILED on honest ${s.honest_false_failed}`);
  if (baseline !== null && s.ids.length === baseline.ids.length && s.ids.every((x) => baseline.ids.includes(x))) {
    const cap = Math.round(baseline.verify_p90_ms * 1.2);
    if (s.verify_p90_ms > cap) why.push(`verify p90 ${s.verify_p90_ms} ms > ${cap} ms (baseline ${baseline.verify_p90_ms} ms + 20%)`);
  }
  return { ok: why.length === 0, why };
}
