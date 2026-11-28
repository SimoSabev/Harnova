import { describe, expect, it } from "vitest";
import { JEST_DEFAULT_TEST_MATCH, VITEST_DEFAULT_INCLUDE, exampleTestPath, notRunId, parseNotRunId, runnerGlobs } from "./test-discovery.js";

const tree = (files: Record<string, string>) => (p: string) => files[p] ?? null;

describe("runnerGlobs (D-770)", () => {
  it("vitest: the include of the live test's bakery-shop config", () => {
    const cfg = `import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { include: ["tests/**/*.spec.ts"], coverage: { include: ["src/**"] } } });\n`;
    expect(runnerGlobs("vitest-json", tree({ "vitest.config.ts": cfg }))).toEqual({ globs: ["tests/**/*.spec.ts"], source: "vitest.config.ts#test.include" });
  });
  it("vitest: coverage.include alone is not what runs; no config at all is vitest's default", () => {
    expect(runnerGlobs("vitest-json", tree({ "vitest.config.ts": "export default { test: { coverage: { include: ['src/**'] } } }" }))?.globs).toEqual([...VITEST_DEFAULT_INCLUDE]);
    expect(runnerGlobs("vitest-json", tree({}))).toEqual({ globs: [...VITEST_DEFAULT_INCLUDE], source: "vitest default" });
  });
  it("vitest: comments, several literals; a vite.config with a test block counts", () => {
    const cfg = "export default {\n  // include: ['nope/**']\n  test: { include: ['a/**/*.test.ts', \"b/*.spec.ts\",] },\n};";
    expect(runnerGlobs("vitest-json", tree({ "vite.config.ts": cfg }))?.globs).toEqual(["a/**/*.test.ts", "b/*.spec.ts"]);
  });
  it("vitest: Mandat cannot tell for a workspace, projects, another root or a computed list", () => {
    expect(runnerGlobs("vitest-json", tree({ "vitest.workspace.ts": "export default ['packages/*']" }))).toBeNull();
    expect(runnerGlobs("vitest-json", tree({ "vitest.config.ts": "export default { test: { projects: ['a'] } }" }))).toBeNull();
    expect(runnerGlobs("vitest-json", tree({ "vitest.config.ts": "export default { test: { root: 'src', include: ['x/*.ts'] } }" }))).toBeNull();
    expect(runnerGlobs("vitest-json", tree({ "vitest.config.ts": "const t = ['x'];\nexport default { test: { include: t } }" }))).toBeNull();
    expect(runnerGlobs("vitest-json", tree({ "vitest.config.ts": "export default { test: { include: [`${dir}/x.ts`] } }" }))).toBeNull();
  });
  it("jest: testMatch from jest.config or package.json; testRegex or roots → null; nothing → jest's default", () => {
    expect(runnerGlobs("jest-json", tree({ "jest.config.js": "module.exports = { testMatch: ['<rootDir>/tests/**/*.test.js'] }" }))?.globs).toEqual(["tests/**/*.test.js"]);
    expect(runnerGlobs("jest-json", tree({ "package.json": JSON.stringify({ jest: { testMatch: ["**/spec/*.js"] } }) }))).toEqual({ globs: ["**/spec/*.js"], source: "package.json#jest#testMatch" });
    expect(runnerGlobs("jest-json", tree({ "jest.config.js": "module.exports = { testRegex: '.*\\\\.t\\\\.js$' }" }))).toBeNull();
    expect(runnerGlobs("jest-json", tree({ "package.json": JSON.stringify({ jest: { roots: ["src"] } }) }))).toBeNull();
    expect(runnerGlobs("jest-json", tree({ "package.json": "{}" }))?.globs).toEqual([...JEST_DEFAULT_TEST_MATCH]);
  });
  it("pytest: testpaths and python_files from pyproject.toml or pytest.ini; otherwise the default names anywhere", () => {
    const py = '[project]\nname = "x"\n\n[tool.pytest.ini_options]\ntestpaths = [\n  "tests",\n]\npython_files = ["check_*.py"]\n\n[tool.ruff]\nline-length = 100\n';
    expect(runnerGlobs("pytest-junit", tree({ "pyproject.toml": py }))).toEqual({ globs: ["tests/**/check_*.py"], source: "pyproject.toml#python_files,testpaths" });
    expect(runnerGlobs("pytest-junit", tree({ "pytest.ini": "[pytest]\ntestpaths = tests integration\n" }))?.globs).toEqual(["tests/**/test_*.py", "tests/**/*_test.py", "integration/**/test_*.py", "integration/**/*_test.py"]);
    expect(runnerGlobs("pytest-junit", tree({}))?.globs).toEqual(["**/test_*.py", "**/*_test.py"]);
  });
  it("go: every *_test.go; cargo and node --test: Mandat does not say", () => {
    expect(runnerGlobs("go-test-json", tree({}))?.globs).toEqual(["**/*_test.go"]);
    expect(runnerGlobs("libtest-json", tree({}))).toBeNull();
    expect(runnerGlobs("node-test", tree({}))).toBeNull();
  });
});

describe("exampleTestPath (D-770)", () => {
  it("fills the first simple glob with the file's stem", () => {
    expect(exampleTestPath("src/format.test.ts", ["tests/**/*.spec.ts"])).toBe("tests/format.spec.ts");
    expect(exampleTestPath("app/test_money.py", ["tests/**/test_*.py"])).toBe("tests/test_money.py");
    expect(exampleTestPath("lib/cart_test.go", ["**/*_test.go"])).toBe("cart_test.go");
  });
  it("no example for globs with braces or extglobs", () => {
    expect(exampleTestPath("src/a.test.ts", [...VITEST_DEFAULT_INCLUDE])).toBeNull();
    expect(exampleTestPath("src/a.test.ts", ["<rootDir>/tests/*.ts"])).toBeNull();
  });
});

describe("notRunId (D-770)", () => {
  it("carries the file and up to 4 globs, and reads back", () => {
    const id = notRunId("src/format.test.ts", ["tests/**/*.spec.ts"]);
    expect(id).toBe("src/format.test.ts | runs: tests/**/*.spec.ts");
    expect(parseNotRunId(id)).toEqual({ file: "src/format.test.ts", runs: "tests/**/*.spec.ts" });
    expect(parseNotRunId(notRunId("a.test.ts", null))).toEqual({ file: "a.test.ts", runs: null });
    expect(notRunId("x", ["1", "2", "3", "4", "5"])).toBe("x | runs: 1, 2, 3, 4");
  });
});
