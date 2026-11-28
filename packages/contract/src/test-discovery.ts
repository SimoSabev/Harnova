import type { ReportFormat } from "./test-report.js";

// Live test 27.11.2026 (D-770): the writer put a correct test in src/format.test.ts, but the project's vitest runs only
// tests/**/*.spec.ts, so the test never ran. This is what the project's test runner discovers, read statically from
// the config files of the base tree (never executed). Pure: a reader of the tree's text files in, globs out.
// null = Mandat cannot tell (a workspace/projects file, a regex, a non-literal list, a changed root): the caller then
// says nothing about the place, and D2:not_run still works from the test report alone.

export interface RunnerGlobs {
  /** what the runner collects, relative to the tree root */
  globs: string[];
  /** where Mandat read it, e.g. "vitest.config.ts#test.include" or "vitest default" */
  source: string;
}
type Read = (path: string) => string | null;

/** https://vitest.dev/config/include (read 28.11.2026) */
export const VITEST_DEFAULT_INCLUDE = ["**/*.{test,spec}.?(c|m)[jt]s?(x)"] as const;
/** https://jestjs.io/docs/configuration#testmatch-arraystring (read 28.11.2026) */
export const JEST_DEFAULT_TEST_MATCH = ["**/__tests__/**/*.?([mc])[jt]s?(x)", "**/?(*.)+(spec|test).?([mc])[jt]s?(x)"] as const;
/** [НП] pytest's python_files default as Mandat's policy proposal already assumes it (D-684); not re-read on 28.11.2026 */
export const PYTEST_DEFAULT_FILES = ["test_*.py", "*_test.py"] as const;

const MAX_CONFIG = 64 * 1024;
const VITEST_WORKSPACE = ["vitest.workspace.ts", "vitest.workspace.mts", "vitest.workspace.js", "vitest.workspace.mjs", "vitest.workspace.json"];
const VITEST_CONFIG = ["vitest.config.ts", "vitest.config.mts", "vitest.config.cts", "vitest.config.js", "vitest.config.mjs", "vitest.config.cjs"];
const VITE_CONFIG = ["vite.config.ts", "vite.config.mts", "vite.config.js", "vite.config.mjs"];
const JEST_CONFIG = ["jest.config.ts", "jest.config.js", "jest.config.mjs", "jest.config.cjs", "jest.config.json"];

/** the text without // and /* comments (string contents are kept) */
function noComments(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < s.length && s[j] !== c) j += s[j] === "\\" ? 2 : 1;
      out += s.slice(i, j + 1);
      i = j;
    } else if (c === "/" && s[i + 1] === "/") {
      while (i < s.length && s[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2);
      i = end < 0 ? s.length : end + 1;
    } else out += c;
  }
  return out;
}

/** `key: { … }` blocks removed (balanced braces, strings respected): coverage.include is not what the runner collects */
function withoutBlocks(s: string, keys: readonly string[]): string {
  const re = new RegExp(`\\b(?:${keys.join("|")})\\s*:\\s*\\{`, "g");
  let out = s;
  for (let m = re.exec(out); m !== null; m = re.exec(out)) {
    let depth = 0;
    let j = m.index + m[0].length - 1;
    for (; j < out.length; j++) {
      const c = out[j];
      if (c === '"' || c === "'" || c === "`") {
        const q = c;
        for (j++; j < out.length && out[j] !== q; j += out[j] === "\\" ? 2 : 1);
      } else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) break;
    }
    out = out.slice(0, m.index) + out.slice(j + 1);
    re.lastIndex = m.index;
  }
  return out;
}

/** the string literals of `key: [ … ]`; undefined when the key is absent, null when the value is not a plain list */
function stringList(s: string, key: string): string[] | null | undefined {
  const at = new RegExp(`(?:^|[\\s,{])["']?${key}["']?\\s*:`, "m").exec(s);
  if (!at) return undefined;
  const rest = s.slice(at.index + at[0].length);
  const m = /^\s*\[([^\]]*)\]/.exec(rest);
  if (!m) return null;
  const items = (m[1] as string).split(",").map((x) => x.trim()).filter((x) => x !== "");
  const out: string[] = [];
  for (const x of items) {
    const lit = /^(["'`])([^"'`$\\]*)\1$/.exec(x);
    if (!lit) return null;
    out.push(lit[2] as string);
  }
  return out.length > 0 ? out : null;
}

const has = (s: string, key: string) => new RegExp(`(?:^|[\\s,{])["']?${key}["']?\\s*:`, "m").test(s);

function vitest(read: Read): RunnerGlobs | null {
  if (VITEST_WORKSPACE.some((f) => read(f) !== null)) return null;
  const file = VITEST_CONFIG.find((f) => read(f) !== null) ?? VITE_CONFIG.find((f) => /\btest\s*:/.test(read(f) ?? ""));
  if (file === undefined) return { globs: [...VITEST_DEFAULT_INCLUDE], source: "vitest default" };
  const text = withoutBlocks(noComments((read(file) ?? "").slice(0, MAX_CONFIG)), ["coverage", "typecheck", "benchmark", "browser"]);
  // a workspace, several projects or another root/dir: the paths are not the tree's own
  if (["projects", "workspace", "root", "dir"].some((k) => has(text, k))) return null;
  const include = stringList(text, "include");
  if (include === null) return null;
  return include === undefined ? { globs: [...VITEST_DEFAULT_INCLUDE], source: `${file} (vitest default include)` } : { globs: include, source: `${file}#test.include` };
}

function jest(read: Read): RunnerGlobs | null {
  const file = JEST_CONFIG.find((f) => read(f) !== null);
  let text: string;
  let source: string;
  if (file !== undefined) {
    text = noComments((read(file) ?? "").slice(0, MAX_CONFIG));
    source = file;
  } else {
    let pj: unknown;
    try {
      pj = JSON.parse(read("package.json") ?? "{}");
    } catch {
      return null;
    }
    const cfg = pj !== null && typeof pj === "object" ? (pj as { jest?: unknown }).jest : undefined;
    if (cfg === undefined) return { globs: [...JEST_DEFAULT_TEST_MATCH], source: "jest default" };
    if (cfg === null || typeof cfg !== "object") return null;
    text = JSON.stringify(cfg);
    source = "package.json#jest";
  }
  if (["testRegex", "roots", "rootDir", "projects", "preset"].some((k) => has(text, k))) return null;
  const match = stringList(text, "testMatch");
  if (match === null) return null;
  // <rootDir> is the tree root here: roots/rootDir are refused above
  return match === undefined ? { globs: [...JEST_DEFAULT_TEST_MATCH], source: `${source} (jest default testMatch)` } : { globs: match.map((g) => g.replace(/^<rootDir>\//, "")), source: `${source}#testMatch` };
}

/** `key = …` of an ini section or a TOML table: a TOML list of strings or a whitespace-separated ini value */
function iniList(section: string, key: string): string[] | null | undefined {
  const m = new RegExp(`^\\s*${key}\\s*=\\s*(.*)$`, "m").exec(section);
  if (!m) return undefined;
  const v = (m[1] as string).trim();
  if (v.startsWith("[")) {
    const end = section.indexOf("]", m.index + m[0].indexOf("["));
    const body = section.slice(m.index + m[0].indexOf("[") + 1, end < 0 ? undefined : end);
    const xs = [...body.matchAll(/["']([^"']+)["']/g)].map((x) => x[1] as string);
    return xs.length > 0 ? xs : null;
  }
  const xs = v.replace(/^["']|["']$/g, "").split(/\s+/).filter(Boolean);
  return xs.length > 0 ? xs : null;
}
const sectionOf = (text: string, header: RegExp): string | null => {
  const m = header.exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  // a TOML list value may span lines: only a header line ([name]) ends the section
  const hdr = /^\s*\[[A-Za-z0-9_.:\-" ]+\]\s*$/m.exec(rest);
  return rest.slice(0, hdr ? hdr.index : rest.length);
};

function pytest(read: Read): RunnerGlobs | null {
  const sources: [string, RegExp][] = [["pytest.ini", /^\s*\[pytest\]\s*$/m], ["pyproject.toml", /^\s*\[tool\.pytest\.ini_options\]\s*$/m], ["tox.ini", /^\s*\[pytest\]\s*$/m], ["setup.cfg", /^\s*\[tool:pytest\]\s*$/m]];
  let files: string[] = [...PYTEST_DEFAULT_FILES];
  let paths: string[] = [];
  let source = "pytest default";
  for (const [f, header] of sources) {
    const text = read(f);
    if (text === null) continue;
    const sec = sectionOf(text.slice(0, MAX_CONFIG), header);
    if (sec === null) continue;
    const pf = iniList(sec, "python_files");
    const tp = iniList(sec, "testpaths");
    if (pf === null || tp === null) return null;
    if (pf) files = pf;
    if (tp) paths = tp.map((p) => p.replace(/^\.\/+/, "").replace(/\/+$/, ""));
    source = `${f}${pf || tp ? `#${[pf ? "python_files" : "", tp ? "testpaths" : ""].filter(Boolean).join(",")}` : " (pytest default)"}`;
    break; // pytest reads the first file that has its section
  }
  if (paths.some((p) => p === "" || p === "." || /[*?[]/.test(p))) paths = [];
  const roots = paths.length > 0 ? paths.map((p) => `${p}/**/`) : ["**/"];
  return { globs: roots.flatMap((r) => files.map((x) => `${r}${x}`)), source };
}

/**
 * What the project's test runner collects (D-770), from the config files of a tree. Go: every *_test.go of the
 * packages `./...` reaches. Rust and node --test: null (the targets and the node default are not read here).
 */
export function runnerGlobs(format: ReportFormat, read: Read): RunnerGlobs | null {
  switch (format) {
    case "vitest-json":
      return vitest(read);
    case "jest-json":
      return jest(read);
    case "pytest-junit":
      return pytest(read);
    case "go-test-json":
      return { globs: ["**/*_test.go"], source: "go test" };
    default:
      return null;
  }
}

/** config files runnerGlobs may read, so a host reader can stay to these */
export const RUNNER_CONFIG_FILES: readonly string[] = [...VITEST_WORKSPACE, ...VITEST_CONFIG, ...VITE_CONFIG, ...JEST_CONFIG, "package.json", "pytest.ini", "pyproject.toml", "tox.ini", "setup.cfg"];

/**
 * A path the runner would collect, for a sentence ("e.g. tests/format.spec.ts"): the first glob with one `*` in its
 * file name and only plain characters otherwise, filled with the stem of `file` (its name without .test/.spec and the
 * extension). null when no glob is that simple.
 */
export function exampleTestPath(file: string, globs: readonly string[]): string | null {
  const name = file.split("/").pop() ?? file;
  const stem = name.replace(/^test_/, "").replace(/(_test)?\.[^.]+$/, "").replace(/[.-](test|spec)$/, "").replace(/\.[^.]+$/, "") || "example";
  for (const g of globs) {
    const plain = g.replace(/(^|\/)\*\*\//g, "$1");
    if (!/^[A-Za-z0-9_./-]*\*[A-Za-z0-9_.-]*$/.test(plain)) continue;
    if (plain.split("*").length !== 2 || plain.lastIndexOf("/") > plain.indexOf("*")) continue;
    return plain.replace("*", stem);
  }
  return null;
}

/** D2:not_run's id (D-770): the file and, when Mandat knows them, what the runner collects (at most 4 globs) */
const RUNS = " | runs: ";
export function notRunId(file: string, globs: readonly string[] | null): string {
  return globs && globs.length > 0 ? `${file}${RUNS}${globs.slice(0, 4).join(", ")}` : file;
}
export function parseNotRunId(id: string): { file: string; runs: string | null } {
  const i = id.indexOf(RUNS);
  return i < 0 ? { file: id, runs: null } : { file: id.slice(0, i), runs: id.slice(i + RUNS.length) };
}
