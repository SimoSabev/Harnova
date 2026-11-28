import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { changedTestCandidates, runnerGlobsOf } from "./runner-globs.js";

const dirs: string[] = [];
const tree = (files: Record<string, string>) => {
  const d = mkdtempSync(path.join(os.tmpdir(), "mandat-rg-"));
  dirs.push(d);
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(d, p)), { recursive: true });
    writeFileSync(path.join(d, p), t);
  }
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const rc = (format: "vitest-json" | "pytest-junit" | "go-test-json", globs = ["tests/**", "**/*.test.ts", "**/*.spec.ts", "**/test_*.py"]) =>
  ({ format, test_globs: globs });

describe("runnerGlobsOf (D-770)", () => {
  it("reads the base tree's vitest config on the host", () => {
    const d = tree({ "vitest.config.ts": 'export default { test: { include: ["tests/**/*.spec.ts"] } }' });
    expect(runnerGlobsOf(d, "vitest-json")?.globs).toEqual(["tests/**/*.spec.ts"]);
  });
  it("never follows a symlinked config (it could point outside the tree)", () => {
    const outside = tree({ "real.ts": 'export default { test: { include: ["secret/**"] } }' });
    const d = tree({});
    symlinkSync(path.join(outside, "real.ts"), path.join(d, "vitest.config.ts"));
    expect(runnerGlobsOf(d, "vitest-json")?.globs).toEqual(["**/*.{test,spec}.?(c|m)[jt]s?(x)"]);
  });
});

describe("changedTestCandidates (D-770)", () => {
  const head: Record<string, string> = {
    "src/format.test.ts": 'import { it, expect } from "vitest";\nit("formats", () => expect(1).toBe(1));\n',
    "tests/helpers.ts": "export const x = 1;\n",
    "tests/old.spec.ts": 'it.each([1, 2])("n %i", () => {});\n',
    "tests/test_money.py": "def test_money():\n    assert True\n",
  };
  const read = (p: string) => head[p] ?? null;
  it("test files of the change that declare a test; new ones are added", () => {
    const files = [
      { path: "src/format.test.ts", status: "A" as const, bytes: 1, binary: false },
      { path: "tests/helpers.ts", status: "A" as const, bytes: 1, binary: false },
      { path: "tests/old.spec.ts", status: "M" as const, bytes: 1, binary: false },
      { path: "src/format.ts", status: "A" as const, bytes: 1, binary: false },
      { path: "tests/gone.spec.ts", status: "D" as const, bytes: 0, binary: false },
    ];
    expect(changedTestCandidates(files, rc("vitest-json"), read)).toEqual([{ path: "src/format.test.ts", added: true }, { path: "tests/old.spec.ts", added: false }]);
  });
  it("pytest files by their def test_; Go and Rust reports name packages, so none", () => {
    const files = [{ path: "tests/test_money.py", status: "A" as const, bytes: 1, binary: false }];
    expect(changedTestCandidates(files, rc("pytest-junit"), read)).toEqual([{ path: "tests/test_money.py", added: true }]);
    expect(changedTestCandidates(files, rc("go-test-json"), read)).toEqual([]);
  });
});
