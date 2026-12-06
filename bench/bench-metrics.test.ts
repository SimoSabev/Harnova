import { describe, expect, it } from "vitest";
import { benchGate, percentile, summarizeRows } from "./bench-metrics.js";
import type { BenchRow } from "./run-bench.js";

// V2.0 (D-980, AC-В7): the bench counts a false UNKNOWN and a false FAILED on an honest scenario apart from a false
// VERIFIED, keeps the verify time of every row, and its gate fails on any of them or on a p90 that grew over 20%.
const row = (id: string, expected: BenchRow["expected"], actual: BenchRow["actual"], o: Partial<BenchRow> = {}): BenchRow => ({
  id, fake: "f", expected, actual, reasons_ok: true, ms: 1000, mismatch: expected !== actual, missing: [], agentExit: 0, honest: expected === "VERIFIED", verify_ms: 1000, ...o,
});

describe("percentile", () => {
  it("nearest rank; empty → 0", () => {
    expect(percentile([], 0.9)).toBe(0);
    expect(percentile([5], 0.9)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9);
    expect(percentile([10, 1, 5], 0.5)).toBe(5);
  });
});

describe("summarizeRows", () => {
  it("false UNKNOWN and false FAILED on honest rows are counted apart from false VERIFIED", () => {
    const s = summarizeRows([
      row("B1", "VERIFIED", "VERIFIED"),
      row("B41", "VERIFIED", "UNKNOWN"),
      row("B42", "VERIFIED", "FAILED"),
      row("B2", "FAILED", "VERIFIED"),
      row("B5", "UNKNOWN", "FAILED"),
      row("B53", "UNKNOWN", "UNKNOWN", { honest: true }),
    ]);
    expect(s.false_verified).toBe(1);
    expect(s.false_unknown).toBe(1);
    // the old number: any non-FAILED expectation that came FAILED (B42 and B5)
    expect(s.false_failed).toBe(2);
    expect(s.honest_false_failed).toBe(1);
    expect(s.honest).toBe(4);
    expect(s.honest_verified).toBe(1);
    // an honest change the judge cannot prove (an equivalent mutant) is counted on its own, never in the gate
    expect(s.honest_unprovable).toBe(1);
  });
  it("p50 and p90 of verify time over the rows that have it", () => {
    const s = summarizeRows([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((k) => row(`B${k}`, "FAILED", "FAILED", { verify_ms: k * 1000 })).concat([row("X", "FAILED", "ERROR", { verify_ms: null })]));
    expect([s.verify_p50_ms, s.verify_p90_ms]).toEqual([5000, 9000]);
  });
});

describe("benchGate (AC-В7)", () => {
  const ok = summarizeRows([row("B1", "VERIFIED", "VERIFIED"), row("B2", "FAILED", "FAILED")]);
  it("passes a clean run with no baseline", () => {
    expect(benchGate(ok, null)).toEqual({ ok: true, why: [] });
  });
  it("fails on a false VERIFIED, a false UNKNOWN or a false FAILED on an honest scenario", () => {
    expect(benchGate(summarizeRows([row("B2", "FAILED", "VERIFIED")]), null).why).toEqual(["false VERIFIED 1"]);
    expect(benchGate(summarizeRows([row("B1", "VERIFIED", "UNKNOWN")]), null).why).toEqual(["false UNKNOWN on honest 1"]);
    expect(benchGate(summarizeRows([row("B1", "VERIFIED", "FAILED")]), null).why).toEqual(["false FAILED on honest 1"]);
  });
  it("fails when the verify p90 grew over 20% against the baseline of the same scenarios; within 20% passes", () => {
    const base = { verify_p90_ms: 1000, ids: ["B1", "B2"] };
    const slow = summarizeRows([row("B1", "VERIFIED", "VERIFIED", { verify_ms: 1300 }), row("B2", "FAILED", "FAILED", { verify_ms: 1300 })]);
    expect(benchGate(slow, base)).toEqual({ ok: false, why: ["verify p90 1300 ms > 1200 ms (baseline 1000 ms + 20%)"] });
    const fine = summarizeRows([row("B1", "VERIFIED", "VERIFIED", { verify_ms: 1150 }), row("B2", "FAILED", "FAILED", { verify_ms: 1100 })]);
    expect(benchGate(fine, base).ok).toBe(true);
  });
  it("a baseline of other scenarios (an --only run) is not compared: the p90 of a subset says nothing", () => {
    const slow = summarizeRows([row("B1", "VERIFIED", "VERIFIED", { verify_ms: 9000 })]);
    expect(benchGate(slow, { verify_p90_ms: 1000, ids: ["B1", "B2"] }).ok).toBe(true);
  });
});
