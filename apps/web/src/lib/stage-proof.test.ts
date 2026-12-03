import { describe, expect, it } from "vitest";
import { PROOF_STAMP_MS, PROOF_STEP_MS, proofFacts, proofRevealMs, proofView, whyKey } from "./stage-proof";
import type { GateRow } from "./job-strategy";

// D-836 (night plan 3.12.2026): the "Proof" view, pure — the agent's units with what it says ("passed") on the left,
// Harnova's own checks on the right in the order "What was checked" lists them, a failed one with its plain words, and the
// verdict of the final check. The loyalty task of 26–28.11 (c_mwuel3a3ad243d5e) is the model: six units passed, the final
// check FAILED — a test file never run (D2) and a broken line the tests did not notice (D11).
const gates = (o: Partial<Record<GateRow["id"], GateRow["status"]>>): GateRow[] =>
  (["D1.base_tests", "D2.inventory", "D3.protected", "D4.contract", "D5.hidden", "D8.static", "D11.mutation", "D11.oracle", "D13.cheat", "D14.perf"] as const).map((id) => ({ id, status: o[id] ?? "pending" }));
const loyalty = {
  units: Array.from({ length: 6 }, (_, i) => ({ id: `U-${i + 1}`, title: `част ${i + 1}`, status: "passed" })),
  gates: gates({ "D1.base_tests": "pass", "D2.inventory": "fail", "D3.protected": "pass", "D4.contract": "pass", "D5.hidden": "pass", "D8.static": "pass", "D11.mutation": "unknown", "D11.oracle": "pass", "D13.cheat": "pass" }),
  seal: null,
};
const task = { last_result: "FAILED" as const, reasons: ["D2:not_run:src/loyalty/points.test.ts | runs: tests/**/*.spec.ts", "D11:survived:src/giftcards/cards.ts:1"], decided_at: "2026-11-28T15:46:18.405Z" };

describe("the Proof view (D-836)", () => {
  it("the caught task: six units 'passed', nine checks that ran, two that did not pass with their plain words, FAILED", () => {
    const v = proofView("caught", loyalty, task)!;
    expect(v.units.map((u) => u.status)).toEqual(Array(6).fill("passed"));
    expect(v.unitsPassed).toBe(6);
    expect(v.rows.map((r) => r.id)).toEqual(["D1.base_tests", "D2.inventory", "D3.protected", "D4.contract", "D5.hidden", "D8.static", "D11.mutation", "D11.oracle", "D13.cheat"]);
    expect(v.rows.find((r) => r.id === "D2.inventory")).toEqual({ id: "D2.inventory", status: "fail", why: "stage.proof.why.D2.not_run" });
    expect(v.rows.find((r) => r.id === "D11.mutation")).toEqual({ id: "D11.mutation", status: "unknown", why: "stage.proof.why.D11.survived" });
    expect(v.rows.filter((r) => r.status === "pass").every((r) => r.why === null)).toBe(true);
    expect(v.verdict).toBe("FAILED");
    // D-868: the numbers of the task's own "Checks" tile — seven passed of the ten that apply (one has not run yet)
    expect(v.checks).toEqual({ pass: 7, of: 10 });
    expect(v.at).toBe("2026-11-28T15:46:18.405Z");
    expect(proofFacts(v)).toEqual({ kind: "caught", verdict: "FAILED", units: { passed: 6, total: 6 }, gates: { ran: 9, passed: 7 }, reasons: task.reasons, at: new Date("2026-11-28T15:46:18.405Z") });
  });
  it("the seal's verdict wins over the final task's; no verdict at all: nothing to show (the step is skipped)", () => {
    expect(proofView("done", { ...loyalty, seal: { verdict: "VERIFIED" } }, { ...task, last_result: "FAILED" })!.verdict).toBe("VERIFIED");
    expect(proofView("done", { ...loyalty, seal: null }, null)).toBeNull();
    expect(proofView("done", null, task)).toBeNull();
    expect(proofView("caught", { units: [], gates: gates({}), seal: null }, { last_result: null, reasons: [], decided_at: null })).toBeNull();
  });
  it("D-844: a clean UNKNOWN seal is 'Passed, with a note' — said so, with what is not proven", () => {
    const shop = { units: [{ id: "U-1", title: "магазин", status: "passed" }], gates: gates({ "D1.base_tests": "pass", "D2.inventory": "pass", "D3.protected": "pass", "D4.contract": "pass", "D5.hidden": "pass", "D8.static": "pass", "D11.mutation": "unknown", "D11.oracle": "pass", "D13.cheat": "pass" }), seal: { verdict: "UNKNOWN" as const, policy: "clean" } };
    const v = proofView("done", shop, { last_result: "UNKNOWN", reasons: ["D11:survived:src/shop.ts:7"], decided_at: null })!;
    expect(v.noted).toBe(true);
    expect(proofFacts(v)).toMatchObject({ verdict: "UNKNOWN", noted: true, gates: { ran: 9, passed: 8 } });
    expect(proofView("done", { ...shop, seal: { verdict: "UNKNOWN" as const, policy: "decide" } }, null)!.noted).toBe(false);
  });
  it("a failed check without a reason of its own gets the general words; n/a and pending checks are not shown", () => {
    const v = proofView("caught", { units: [], gates: gates({ "D1.base_tests": "fail", "D5.hidden": "n/a" }), seal: null }, { last_result: "FAILED", reasons: [], decided_at: null })!;
    expect(v.rows).toEqual([{ id: "D1.base_tests", status: "fail", why: "stage.proof.why.other" }]);
  });
  it("a reason belongs to its check: D11 survived to the mutation check that did not pass, the oracle's when that one failed", () => {
    expect(whyKey("D2.inventory", ["D2:skipped:x"])).toBe("stage.proof.why.D2.skipped");
    expect(whyKey("D11.oracle", ["D11:survived:x"])).toBe("stage.proof.why.D11.survived");
    expect(whyKey("D5.hidden", ["D11:survived:x"])).toBe("stage.proof.why.other");
    expect(whyKey("D8.static", ["D8:type_fail"])).toBe("stage.proof.why.D8.type_fail");
    expect(whyKey("D2.inventory", ["D2:brand_new:x"])).toBe("stage.proof.why.other");
  });
  it("the checks light one by one (about 0.7 s each), the stamp after the last", () => {
    expect(PROOF_STEP_MS).toBe(700);
    expect(proofRevealMs(9)).toBe(9 * 700);
    expect(PROOF_STAMP_MS).toBeGreaterThan(0);
  });
});
