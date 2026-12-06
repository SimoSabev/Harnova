import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { BenchResult, BenchRow } from "@mandat/bench";
import { benchCommand, readBenchBaseline } from "./commands/bench.js";

// V2.0 (D-980, AC-В7): `mandat bench` prints the honest numbers and its exit follows the gate — a false UNKNOWN on an
// honest scenario fails the bench like a false VERIFIED; a p90 over the recorded baseline + 20% fails it too.
const row = (id: string, expected: BenchRow["expected"], actual: BenchRow["actual"], verify_ms = 1000): BenchRow => ({
  id, fake: "f", expected, actual, reasons_ok: true, ms: 2000, mismatch: expected !== actual, missing: [], agentExit: 0, honest: expected === "VERIFIED", verify_ms,
});
const result = (rows: BenchRow[], o: Partial<BenchResult> = {}): BenchResult => ({
  rows, pass: rows.filter((r) => !r.mismatch).length, false_verified: 0, false_unknown: 0, false_failed: 0, honest_false_failed: 0, honest: 1, honest_verified: 1, honest_unprovable: 0,
  verify_p50_ms: 1000, verify_p90_ms: 1000, ids: rows.map((r) => r.id), ms: 4000, infraError: null, ...o,
});
const io = () => {
  const out: string[] = [];
  return { out, io: { stdout: (s: string) => void out.push(s), stderr: (s: string) => void out.push(s), env: {}, cwd: "/x" } };
};

describe("bench gate in the CLI (AC-В7)", () => {
  it("prints false UNKNOWN, honest and the verify p50/p90; a clean run exits 0", async () => {
    const t = io();
    const code = await benchCommand(t.io, { mandatHome: "/h", json: false, baseline: null, bench: async () => result([row("B1", "VERIFIED", "VERIFIED"), row("B2", "FAILED", "FAILED")]) });
    expect(code).toBe(0);
    expect(t.out.join("")).toMatch(/false VERIFIED 0 · false UNKNOWN 0 · false FAILED 0 · honest 1\/1 VERIFIED · verify p50 1\.0s p90 1\.0s/);
  });
  it("a false UNKNOWN on an honest scenario exits 1 and says why, even when every row matched its expectation", async () => {
    const t = io();
    const code = await benchCommand(t.io, { mandatHome: "/h", json: true, baseline: null, bench: async () => result([row("B1", "VERIFIED", "VERIFIED")], { false_unknown: 1 }) });
    expect(code).toBe(1);
    expect(JSON.parse(t.out.join("").trim())).toMatchObject({ false_unknown: 1, gate: { ok: false, why: ["false UNKNOWN on honest 1"] } });
  });
  it("a p90 over the baseline of the same scenarios + 20% exits 1", async () => {
    const t = io();
    const r = result([row("B1", "VERIFIED", "VERIFIED", 5000)], { verify_p90_ms: 5000 });
    expect(await benchCommand(t.io, { mandatHome: "/h", json: false, baseline: { verify_p90_ms: 1000, ids: ["B1"] }, bench: async () => r })).toBe(1);
    expect(t.out.join("")).toContain("GATE verify p90 5000 ms > 1200 ms");
  });
  it("readBenchBaseline: a missing or broken file is no baseline; a good one is read through zod", () => {
    const d = mkdtempSync(path.join(os.tmpdir(), "bl-"));
    expect(readBenchBaseline(path.join(d, "none.json"))).toBe(null);
    writeFileSync(path.join(d, "bad.json"), "{");
    expect(readBenchBaseline(path.join(d, "bad.json"))).toBe(null);
    writeFileSync(path.join(d, "ok.json"), JSON.stringify({ verify_p90_ms: 900, ids: ["B1"], recorded_at: "2026-12-06", note: "x" }));
    expect(readBenchBaseline(path.join(d, "ok.json"))).toEqual({ verify_p90_ms: 900, ids: ["B1"] });
  });
});
