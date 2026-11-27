import { describe, expect, it } from "vitest";
import { ORACLE_MIN_KILL } from "@mandat/contract";
import { decideVerdict } from "./verdict.js";
import type { ParsedReport, Spec, TestStatus } from "@mandat/contract";
import { classifyRedOnBase, d11Oracle, oracleChange, oracleTitles, unreadableCriteria } from "./oracle.js";
import { splitHidden } from "./d5.js";
import type { MutantRun, MutationSite } from "./d11.js";

// D-534 (М1 Х3): the oracle is checked on the base before the writer starts, and graded with the writer's mutants.
const spec: Spec = {
  goal: "Round discounts half up",
  product: "",
  criteria: [
    { id: "AC-1", when: "a discount ends in .5", shall: "round it up", proof: "tests" },
    { id: "AC-2", when: "a discount is negative", shall: "be 0", proof: "tests" },
    { id: "AC-3", when: "someone reads the receipt", shall: "find it clear", proof: "human" },
  ],
  unchanged: ["whole-number totals"],
  out_of_scope: [],
  profile: "feature",
};
const FILE = "packages/cart/test/__hidden__/cart.spec.ts";
const f = (name: string) => `${FILE} > ${name}`;
const r = (xs: [string, TestStatus][]) => xs.map(([name, status]) => ({ id: f(name), status }));
const good: [string, TestStatus][] = [["AC-1: rounds .5 up", "failed"], ["AC-2: negative is 0", "failed"], ["U-1: whole totals stay", "passed"]];

describe("the oracle's change (D-534)", () => {
  it("only test files in a __hidden__ folder at any depth (kept from the repo root); any other file is a problem; none is a problem", () => {
    expect(oracleChange({ paths: ["tests/__hidden__/b.spec.ts", "packages/engine/test/__hidden__/a/vec3.test.ts"] })).toEqual({ tests: ["packages/engine/test/__hidden__/a/vec3.test.ts", "tests/__hidden__/b.spec.ts"], problems: [] });
    expect(oracleChange({ paths: ["tests/__hidden__/a.spec.ts", "src/cart.ts", "packages/x/__hidden__/helper.ts", "packages/x/test/a.spec.ts"] }).problems).toEqual([
      { kind: "non_test_change", id: "packages/x/__hidden__/helper.ts" },
      { kind: "non_test_change", id: "packages/x/test/a.spec.ts" },
      { kind: "non_test_change", id: "src/cart.ts" },
    ]);
    expect(oracleChange({ paths: ["src/cart.ts"] }).problems.map((p) => p.kind)).toEqual(["non_test_change", "no_tests"]);
  });
});

describe("red on base (D-534)", () => {
  it("criteria red, unchanged green, every test tagged → ready; red_on_base per criterion (a human criterion needs no test)", () => {
    expect(classifyRedOnBase({ spec, results: r(good) })).toEqual({
      ready: true,
      red_on_base: [{ criterion_id: "AC-1", red: true }, { criterion_id: "AC-2", red: true }, { criterion_id: "AC-3", red: false }],
      problems: [],
    });
  });
  const table: [string, [string, TestStatus][], { kind: string; id: string }[]][] = [
    ["a criterion with no tagged test", [good[0]!, good[2]!], [{ kind: "untagged_criterion", id: "AC-2" }]],
    ["a new-behavior test already green", [good[0]!, ["AC-2: negative is 0", "passed"], good[2]!], [{ kind: "green_on_base", id: "AC-2" }]],
    ["one of two tests of a criterion green", [...good, ["AC-1: also .5 on totals", "passed"]], [{ kind: "green_on_base", id: "AC-1" }]],
    ["an unchanged test red", [good[0]!, good[1]!, ["U-1: whole totals stay", "failed"]], [{ kind: "unchanged_red", id: "U-1" }]],
    ["an unchanged behavior without a test", [good[0]!, good[1]!], [{ kind: "unchanged_untagged", id: "U-1" }]],
    ["a test without a tag", [...good, ["rounds things", "failed"]], [{ kind: "untagged_test", id: "1" }]],
    ["a tag the spec does not have", [...good, ["AC-9: something else", "failed"]], [{ kind: "unknown_tag", id: "AC-9" }]],
    ["a skipped criterion test", [["AC-1: rounds .5 up", "skipped"], good[1]!, good[2]!], [{ kind: "not_run", id: "AC-1" }]],
  ];
  for (const [what, results, problems] of table) {
    it(`${what} → not ready, and the result says why`, () => {
      const c = classifyRedOnBase({ spec, results: r(results) });
      expect(c.ready).toBe(false);
      expect(c.problems).toEqual(problems);
      expect(JSON.stringify(c.problems)).not.toContain("rounds");
    });
  }
  it("no results (a timeout) → not ready, not_run", () => {
    expect(classifyRedOnBase({ spec, results: null })).toMatchObject({ ready: false, problems: [{ kind: "not_run", id: "-" }] });
  });
  it("D-536: the run finished but the runner picked up none of the oracle's files → not_discovered, not every criterion not run", () => {
    const c = classifyRedOnBase({ spec, results: [] });
    expect(c.ready).toBe(false);
    expect(c.problems).toEqual([{ kind: "not_discovered", id: "-" }]);
  });
});

describe("the oracle graded with the writer's mutants (D-534)", () => {
  const site = (n: number): MutationSite => ({ path: "src/cart.ts", line: n, col: 0, from: "5000", to: "0" });
  const report = (xs: [string, TestStatus][]): ParsedReport => ({ valid: true, success: !xs.some(([, s]) => s === "failed"), total: xs.length, tests: new Map(xs.map(([n, s]) => [f(n), s])) });
  const hiddenOf = (rep: ParsedReport) => splitHidden(rep, [FILE]).hidden;
  const onB = hiddenOf(report([["AC-1: x", "passed"], ["AC-2: y", "passed"]]));
  const caught: MutantRun = { exit: 1, timedOut: false, report: report([["AC-1: x", "failed"], ["AC-2: y", "passed"]]) };
  // a visible test failing kills the mutant for D11, but only the oracle's own tests count for D11.oracle
  const missed: MutantRun = { exit: 1, timedOut: false, report: report([["AC-1: x", "passed"], ["AC-2: y", "passed"]]) };
  const grade = (runs: (MutantRun | null)[], threshold = ORACLE_MIN_KILL) => d11Oracle({ sites: runs.map((_, k) => site(k + 1)), runs, hiddenOf, hiddenOnB: onB, threshold }).evidence;
  it("at or above the threshold → pass with the score; never agent-visible", () => {
    const e = grade([caught, caught, missed]);
    expect(e).toMatchObject({ detector: "D11.oracle", status: "pass", agent_visible: false, data: { killed: 2, total: 3, threshold: ORACLE_MIN_KILL } });
  });
  it("below the threshold → UNKNOWN „oracle too weak“, so the verdict cannot be VERIFIED", () => {
    const e = grade([caught, missed, missed]);
    expect(e).toMatchObject({ status: "unknown", signature: "D11:oracle_too_weak:1/3", agent_visible: false, data: { killed: 1, total: 3 } });
    expect(e.summary).toContain("oracle too weak");
    expect(decideVerdict([{ ...e, status: "pass" }])).toBe("VERIFIED");
    expect(decideVerdict([e])).toBe("UNKNOWN");
  });
  it("a timeout or a broken report counts as caught; a mutant not run → UNKNOWN not_run; no sites → n/a", () => {
    expect(grade([{ ...missed, timedOut: true }, { exit: 1, timedOut: false, report: { valid: false, error: "json", detail: "x" } }]).status).toBe("pass");
    expect(grade([caught, null]).signature).toBe("D11:not_run:-");
    expect(d11Oracle({ sites: [], runs: [], hiddenOf, hiddenOnB: onB, threshold: 0.6 }).evidence.status).toBe("n/a");
  });
});

describe("the oracle's public API (D-566, live test 21.11)", () => {
  it("an API.md next to the tests is the API, not a problem; any other non-test file still is", () => {
    const c = oracleChange({ paths: ["tests/__hidden__/a.spec.ts", "tests/__hidden__/API.md"] });
    expect(c).toEqual({ tests: ["tests/__hidden__/a.spec.ts"], problems: [], api: "tests/__hidden__/API.md" });
    expect(oracleChange({ paths: ["tests/__hidden__/a.spec.ts", "tests/__hidden__/notes.md"] }).problems).toEqual([{ kind: "non_test_change", id: "tests/__hidden__/notes.md" }]);
  });
});

describe("the titles a person reads under each criterion before approving (D-730)", () => {
  it("only the sentence after the id, in the spec's order; never the path; unknown and untagged tests are left out", () => {
    const t = oracleTitles(spec, r([["U-1: whole totals stay", "passed"], ["AC-2: negative becomes zero", "failed"], ["AC-1: rounds half up", "failed"], ["AC-9: not in the spec", "failed"], ["no tag here", "passed"]]));
    expect(t).toEqual([
      { id: "AC-1", title: "rounds half up", masked: false },
      { id: "AC-2", title: "negative becomes zero", masked: false },
      { id: "U-1", title: "whole totals stay", masked: false },
    ]);
    expect(JSON.stringify(t)).not.toContain("__hidden__");
  });
  it("a tag on a describe block keeps the words under it; a duplicate is shown once", () => {
    const t = oracleTitles(spec, r([["cart > AC-1: rounding > goes up at half", "failed"], ["cart > AC-1: rounding > goes up at half", "failed"]]));
    expect(t).toEqual([{ id: "AC-1", title: "rounding › goes up at half", masked: false }]);
  });
  it("numbers and quoted strings are masked and the title is marked (a value invites hard-coding; run 6)", () => {
    const t = oracleTitles(spec, r([["AC-1: 10.5 rounds to 11 for code \"SAVE10\"", "failed"], ["AC-2: doesn't go below zero", "failed"], ["U-1: keeps `total` as is", "passed"]]));
    expect(t[0]).toEqual({ id: "AC-1", title: "… rounds to … for code «…»", masked: true });
    // an apostrophe inside a word is not a quote
    expect(t[1]).toEqual({ id: "AC-2", title: "doesn't go below zero", masked: false });
    expect(t[2]).toEqual({ id: "U-1", title: "keeps «…» as is", masked: true });
  });
  it("bounded: at most 8 per id, each up to 160 chars, control characters dropped", () => {
    const many = Array.from({ length: 12 }, (_, k): [string, TestStatus] => [`AC-1: case ${"abcdefghijkl"[k]}`, "failed"]);
    expect(oracleTitles(spec, r(many))).toHaveLength(8);
    const long = oracleTitles(spec, r([[`AC-2: ${"x".repeat(300)}\u0007`, "failed"]]))[0]!;
    expect(long.title.length).toBe(160);
    expect(long.title).not.toMatch(/\p{Cc}/u);
    expect(oracleTitles(spec, null)).toEqual([]);
  });
  it("a criterion checked by machine whose tests have no readable words is named (the person cannot see what it checks)", () => {
    const t = oracleTitles(spec, r([["AC-1:", "failed"], ["AC-2: negative becomes zero", "failed"]]));
    expect(t[0]).toEqual({ id: "AC-1", title: "", masked: false });
    expect(unreadableCriteria(spec, t)).toEqual(["AC-1"]);
    expect(unreadableCriteria(spec, oracleTitles(spec, r([["AC-1: «…»", "failed"]])).map((x) => ({ ...x, title: "«…»" })))).toEqual(["AC-1", "AC-2"]);
  });
});
