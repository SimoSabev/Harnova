import { existsSync, lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { RUNNER_CONFIG_FILES, runnerGlobs } from "@mandat/contract";
import type { ChangedFile, ReportFormat, RepoConfig, RunnerGlobs } from "@mandat/contract";

type Tests = Pick<RepoConfig["tests"], "format" | "test_globs">;
import { anyMatch, declaredTestCount } from "@mandat/core";

// D-770: what the project's test runner collects, read on the host from the base tree's config files (never executed,
// a symlink is never followed, like go.mod in D-680), and the test files of a change D2:not_run looks for in run B.
const MAX = 64 * 1024;

export function runnerGlobsOf(treeDir: string, format: ReportFormat): RunnerGlobs | null {
  const read = (rel: string): string | null => {
    if (!RUNNER_CONFIG_FILES.includes(rel)) return null;
    const f = path.join(treeDir, rel);
    if (!existsSync(f)) return null;
    const st = lstatSync(f);
    if (!st.isFile() || st.size > MAX) return null;
    return readFileSync(f, "utf8");
  };
  return runnerGlobs(format, read);
}

/** report formats whose test ids start with the test file (Go names packages, libtest names targets) */
const FILE_IDS: ReadonlySet<ReportFormat> = new Set(["vitest-json", "jest-json", "node-test", "pytest-junit"]);
const PY_TEST = /^\s*(?:async\s+)?def\s+test|^\s*class\s+Test/m;

/** test files (policy test_globs) the change added or changed that declare at least one test */
export function changedTestCandidates(files: readonly ChangedFile[], tests: Tests, headText: (p: string) => string | null): { path: string; added: boolean }[] {
  if (!FILE_IDS.has(tests.format)) return [];
  const out: { path: string; added: boolean }[] = [];
  for (const f of files) {
    if (f.status === "D" || f.binary || !anyMatch(tests.test_globs, f.path)) continue;
    const text = headText(f.path);
    if (text === null) continue;
    const declares = /\.py$/.test(f.path) ? PY_TEST.test(text) : /\.[cm]?[jt]sx?$/.test(f.path) ? declaredTestCount(text, f.path) !== 0 : false;
    if (declares) out.push({ path: f.path, added: f.status !== "M" });
  }
  return out;
}
