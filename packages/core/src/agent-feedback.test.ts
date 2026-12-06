import { describe, expect, it } from "vitest";
import type { Evidence } from "@mandat/contract";
import { FEEDBACK_MAX, agentFeedback } from "./agent-feedback.js";
import { ev } from "./evidence.js";

// V2.1 (D-985, PRD 6.2): what the agent learns after a failed attempt comes from one function with a positive list.
// The visible (its own tests, typecheck, lint, the contract) comes back as the real output, bounded; the hidden never
// does — not a line of a hidden file, not its path, not a hash, not the id of a hidden test (AC-В3, AC-В4).
const HIDDEN_BODY = "expect(discountCents(20000)).toBe(2000)";
const HIDDEN_PATH = "tests/__hidden__/cart.spec.ts";
const HIDDEN_ID = `${HIDDEN_PATH} > hidden > applies 10% at 200 EUR`;
const quiet = (e: Evidence): Evidence => ({ ...e, agent_visible: false });

describe("agentFeedback (D-985)", () => {
  it("a red typecheck: the compiler's own lines, at most 20, in a code block", () => {
    const lines = Array.from({ length: 30 }, (_, k) => `src/cart.ts(${k + 1},1): error TS2322: Type 'string' is not assignable to type 'number'.`);
    const f = agentFeedback([ev("D8.static", "fail", "typecheck failed", { failed: ["typecheck"], skipped: [], output: { typecheck: lines.join("\n") } }, { cls: "type_fail", id: "-" })]);
    expect(f).toContain("typecheck failed on your change:");
    expect(f).toContain("src/cart.ts(1,1): error TS2322");
    expect(f).toContain("src/cart.ts(20,1)");
    expect(f).not.toContain("src/cart.ts(21,1)");
  });
  it("a broken old test: its id and its first message; at most 3 tests", () => {
    const regs = ["t > a", "t > b", "t > c", "t > d"];
    const f = agentFeedback([ev("D1.base_tests", "fail", "4 regression(s)", { regressions: regs, messages: Object.fromEntries(regs.map((r) => [r, `AssertionError: expected 0 to be 500 (${r})`])) }, { cls: "regression", id: "t > a" })]);
    expect(f).toContain("An existing test now fails: `t > a`");
    expect(f).toContain("AssertionError: expected 0 to be 500 (t > a)");
    expect(f).toContain("`t > c`");
    expect(f).not.toContain("`t > d`");
    expect(f).toContain("and 1 more");
  });
  it("the contract: the exact paths out of it; a must-pass test with its message", () => {
    const f = agentFeedback([
      ev("D4.contract", "fail", "1 path(s) out of contract", { paths: ["README.md"] }, { cls: "out_of_contract", id: "README.md" }),
      ev("MUST_PASS", "fail", "1", { not_passed: ["tests/cart.spec.ts > cart > applies 10% over 50"], messages: { "tests/cart.spec.ts > cart > applies 10% over 50": "expected 0 to be 1000" } }, { cls: "not_passed", id: "x" }),
    ]);
    expect(f).toContain("You changed files outside the task's allowed paths: `README.md`. Undo those changes.");
    expect(f).toContain("must pass and does not: `tests/cart.spec.ts > cart > applies 10% over 50` — expected 0 to be 1000");
  });
  it("AC-В3/В4: hidden tests give a count and nothing else — no body, path, hash or id, even when the evidence carries them", () => {
    const d5 = quiet(ev("D5.hidden", "fail", "1 hidden test failed", { failed: [HIDDEN_ID], files: 1, body: HIDDEN_BODY, path: HIDDEN_PATH, messages: { [HIDDEN_ID]: HIDDEN_BODY } }, { cls: "hidden_fail", id: "h1a2b3c4d" }));
    const oracle = quiet(ev("D11.oracle", "unknown", "hidden tests miss 1/3 mutants", { survived: [{ path: "src/cart.ts", line: 10 }], hidden: [HIDDEN_ID] }, { cls: "oracle_too_weak", id: "1/3" }));
    // a visible-looking detector that someone filled with hidden data is still refused once marked agent_visible: false
    const leaky = quiet(ev("D1.base_tests", "fail", "x", { regressions: [HIDDEN_ID], messages: { [HIDDEN_ID]: HIDDEN_BODY } }, { cls: "regression", id: HIDDEN_ID }));
    const f = agentFeedback([d5, oracle, leaky]);
    expect(f).toContain("1 hidden check failed");
    for (const secret of [HIDDEN_BODY, HIDDEN_PATH, HIDDEN_ID, "__hidden__", "h1a2b3c4d", "applies 10% at 200 EUR", "1/3"]) expect(f).not.toContain(secret);
  });
  it("a visible message that quotes a hidden path is dropped (a test may import from anywhere)", () => {
    const f = agentFeedback([ev("D1.base_tests", "fail", "1", { regressions: ["t > a"], messages: { "t > a": `Error at ${HIDDEN_PATH}:3` } }, { cls: "regression", id: "t > a" })]);
    expect(f).toContain("`t > a`");
    expect(f).not.toContain("__hidden__");
  });
  it("unknown detectors and passing evidence say nothing; the whole note is bounded", () => {
    expect(agentFeedback([ev("D1.base_tests", "pass", "12/12"), { ...ev("D7.ci", "fail", "x", { log: "secret" }) }])).toBe("");
    const big = "x".repeat(300);
    const f = agentFeedback([ev("D8.static", "fail", "lint failed", { failed: ["lint", "typecheck"], skipped: [], output: { lint: Array(20).fill(big).join("\n"), typecheck: Array(20).fill(big).join("\n") } }, { cls: "lint_fail", id: "-" })]);
    expect(Buffer.byteLength(f)).toBeLessThanOrEqual(FEEDBACK_MAX);
  });
  it("respects a smaller budget (the online note is 1200 characters, D-713)", () => {
    const lines = Array.from({ length: 20 }, (_, k) => `src/a.ts(${k},1): error TS1: ${"y".repeat(80)}`);
    const f = agentFeedback([ev("D8.static", "fail", "x", { failed: ["typecheck"], skipped: [], output: { typecheck: lines.join("\n") } }, { cls: "type_fail", id: "-" })], { maxBytes: 600 });
    expect(Buffer.byteLength(f)).toBeLessThanOrEqual(600);
    expect(f).toContain("src/a.ts(0,1)");
  });
});
