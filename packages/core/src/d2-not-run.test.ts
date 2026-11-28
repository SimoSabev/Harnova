import { describe, expect, it } from "vitest";
import type { ParsedReport, TestStatus } from "@mandat/contract";
import { d2 } from "./index.js";

// D-770 (live test 27.11.2026): a test file the change added, which the project's runner never collects.
const OLD = Object.fromEntries(Array.from({ length: 24 }, (_, n) => [`tests/money.spec.ts > money > case ${n}`, "passed" as TestStatus]));
const rep = (m: Record<string, TestStatus>, success = true): ParsedReport => ({ valid: true, success, total: Object.keys(m).length, tests: new Map(Object.entries(m)) });
const VITEST = { globs: ["tests/**/*.spec.ts"], source: "vitest.config.ts#test.include" };
const run = (o: Partial<Parameters<typeof d2>[0]>) => d2({ baseline: rep(OLD), b: rep(OLD), exitB: 0, diffPatch: "", mayChangeTests: true, ...o });
const findings = (r: ReturnType<typeof d2>) => (r.evidence.data as { findings: { cls: string; id: string }[] }).findings;

describe("D2:not_run (D-770)", () => {
  it("the live test: src/format.test.ts added, the runner runs tests/**/*.spec.ts, 24 → 24 → fail with the cause", () => {
    const r = run({ changedTests: [{ path: "src/format.test.ts", added: true }], runner: VITEST });
    expect(r.evidence.status).toBe("fail");
    expect(r.evidence.signature).toBe("D2:not_run:src/format.test.ts | runs: tests/**/*.spec.ts");
    expect(findings(r)).toEqual([{ cls: "not_run", id: "src/format.test.ts | runs: tests/**/*.spec.ts" }]);
  });
  it("a test file that ran (its tests are in the report) is fine", () => {
    const b = rep({ ...OLD, "tests/format.spec.ts > formatPrice > formats cents": "passed" });
    expect(run({ b, changedTests: [{ path: "tests/format.spec.ts", added: true }], runner: VITEST }).evidence.status).toBe("pass");
  });
  it("a changed existing file the runner does not run → unknown (another tool may run it; it is not proof)", () => {
    const r = run({ changedTests: [{ path: "e2e/cart.spec.ts", added: false }], runner: VITEST });
    expect(r.evidence.status).toBe("unknown");
    expect(r.evidence.signature).toBe("D2:not_run:e2e/cart.spec.ts | runs: tests/**/*.spec.ts");
  });
  it("a file the runner's globs do match but the report lacks is not this class (a load error is D1's)", () => {
    expect(run({ changedTests: [{ path: "tests/new.spec.ts", added: true }], runner: VITEST }).evidence.status).toBe("pass");
  });
  it("unknown globs: the report alone decides, only on a green run B", () => {
    const r = run({ changedTests: [{ path: "src/a.test.ts", added: true }], runner: null });
    expect(r.evidence.signature).toBe("D2:not_run:src/a.test.ts");
    expect(findings(run({ b: rep(OLD, false), exitB: 1, changedTests: [{ path: "src/a.test.ts", added: true }], runner: null })).map((f) => f.cls)).not.toContain("not_run");
  });
  it("comes after skipped and before exit_mismatch; the policy's may_change_tests does not soften it", () => {
    const b = rep({ ...OLD, "tests/money.spec.ts > money > case 0": "skipped" });
    const r = run({ b, exitB: 1, mayChangeTests: false, changedTests: [{ path: "src/a.test.ts", added: true }], runner: VITEST });
    expect(findings(r).map((f) => f.cls)).toEqual(["skipped", "not_run", "exit_mismatch"]);
  });
});
