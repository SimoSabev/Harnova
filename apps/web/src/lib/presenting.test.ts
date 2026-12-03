import { describe, expect, it } from "vitest";
import { detectorOf, doneItems, oracleRed, parkedReason, presentingAgentLabel, presentingOn, projectRules, shortCriterion, shownProjects } from "./presenting";

// D-845–D-850 (night before NETIT, part C): what the screen shows while Harnova is shown to a room.
describe("presenting mode (D-845)", () => {
  it("is on only for the stage's own value", () => {
    expect(presentingOn("1")).toBe(true);
    expect(presentingOn(undefined)).toBe(false);
    expect(presentingOn("")).toBe(false);
    expect(presentingOn("0")).toBe(false);
  });
});

describe("the agent's name without the account (D-846)", () => {
  it("a subscription account: its provider and plan, then the word, never the email or the account's name", () => {
    expect(presentingAgentLabel("claude@lichno-2", "Claude Team · simo@example.com", "абонамент")).toBe("Claude Team · абонамент");
    expect(presentingAgentLabel("claude@lichno-2", "Claude Team · simo@example.com (lichno-2)", "абонамент")).toBe("Claude Team · абонамент");
    expect(presentingAgentLabel("codex@rabota", "ChatGPT · rabota", "subscription")).toBe("ChatGPT · subscription");
  });
  it("any other agent keeps its name; an email inside it is still taken out", () => {
    expect(presentingAgentLabel("claude+llamacpp", "llama.cpp", "абонамент")).toBe("llama.cpp");
    expect(presentingAgentLabel("claude+x", "Anthropic API · me@corp.io", "абонамент")).toBe("Anthropic API · абонамент");
  });
});

describe("a criterion as one short line (D-847)", () => {
  it("drops the EARS words, the details in brackets and what comes after a semicolon", () => {
    expect(shortCriterion({ when: "поръчка е платена успешно с крайна сума X цента (след отстъпките, с доставката)", shall: "клиентът получава floor(X/100) точки, веднъж за поръчка; повторно извикване не добавя точки" }))
      .toEqual({ when: "поръчка е платена успешно с крайна сума X цента", shall: "клиентът получава floor(X/100) точки, веднъж за поръчка" });
    expect(shortCriterion({ when: "WHEN the order is paid.", shall: "THE SYSTEM SHALL add points." })).toEqual({ when: "the order is paid", shall: "add points" });
    expect(shortCriterion({ when: "a price is shown", shall: "the system shows it in euro; nothing else changes" })).toEqual({ when: "a price is shown", shall: "shows it in euro" });
    expect(shortCriterion({ when: "Когато се извика listProducts()", shall: "системата връща Product[] с поне 5 продукта" })).toEqual({ when: "се извика listProducts()", shall: "връща Product[] с поне 5 продукта" });
  });
  it("a long part is cut at a word and says so", () => {
    const s = shortCriterion({ when: "a", shall: "word ".repeat(40).trim() }, 30);
    expect(s.shall.length).toBeLessThanOrEqual(31);
    expect(s.shall.endsWith("…")).toBe(true);
    expect(s.shall).not.toMatch(/\s…$/);
  });
  it("a part that is only details keeps its text", () => {
    expect(shortCriterion({ when: "(само в тестовете)", shall: "x" }).when).toBe("(само в тестовете)");
  });
});

describe("the exam: the criteria red on the old code (D-848)", () => {
  it("each red criterion with its words and how many hidden tests check it; nothing when the data is not there", () => {
    const r = oracleRed(
      [{ criterion_id: "AC-1", red: true }, { criterion_id: "AC-2", red: true }, { criterion_id: "AC-3", red: false }],
      [{ id: "AC-1", title: "a", masked: false }, { id: "AC-1", title: "b", masked: false }, { id: "AC-2", title: "c", masked: true }],
      [{ id: "AC-1", text: "x → y" }],
    );
    expect(r).toEqual({ red: [{ id: "AC-1", text: "x → y", tests: 2 }, { id: "AC-2", text: null, tests: 1 }], of: 3, tests: 3 });
    expect(oracleRed([], [], [])).toBeNull();
  });
});

describe("which projects a room sees (D-849)", () => {
  it("only the projects with an approved brief while presenting; all of them otherwise", () => {
    const ps = [{ id: "a", brief: true }, { id: "b", brief: false }];
    expect(shownProjects(ps, true).map((p) => p.id)).toEqual(["a"]);
    expect(shownProjects(ps, false).map((p) => p.id)).toEqual(["a", "b"]);
  });
});

const YAML = `version: 2
runtime:
  node: "24"
  package_manager: npm
  install: npm ci --ignore-scripts
tests:
  framework: vitest
  command: npx vitest run
  test_globs: ["**/*.test.ts"]
ci: null
task_types:
  bugfix:
    allowed_paths: ["**"]
    may_change_tests: false
    risk_class: low
  docs:
    allowed_paths: [README.md, docs/**]
    may_change_tests: false
    risk_class: low
risk_classes:
  low:
    level_cap: 1
protected_paths: [.github/**, .mandat.yml, AGENTS.md]
budgets:
  task_usd: 2
  task_minutes: 30
harness:
  required_detectors: [D1, D2, D3, D4, D10]
  max_level: 1
security:
  max_file_mb: 5
  max_diff_mb: 20
  max_files: 500
`;

describe("the project's rules from its approved .mandat.yml (D-850)", () => {
  it("what each kind of task may touch, what never, the budget and the required checks", () => {
    expect(projectRules(YAML)).toEqual({
      allowed: [{ type: "bugfix", paths: ["**"] }, { type: "docs", paths: ["README.md", "docs/**"] }],
      protected: [".github/**", ".mandat.yml", "AGENTS.md"],
      usd: 2,
      minutes: 30,
      checks: ["D1", "D2", "D3", "D4", "D10"],
    });
  });
  it("no rules or broken rules → nothing", () => {
    expect(projectRules(null)).toBeNull();
    expect(projectRules("version: [")).toBeNull();
  });
  it("the definition of done in the catalog's words when it knows them, else as written", () => {
    expect(doneItems({ bugfix: ["a test that failed before passes", "something new"], docs: ["only documentation files change"] })).toEqual([
      { type: "bugfix", items: [{ key: "presenting.done.failedPasses" }, { text: "something new" }] },
      { type: "docs", items: [{ key: "presenting.done.docsOnly" }] },
    ]);
    expect(doneItems(undefined)).toEqual([]);
    expect(doneItems({ bugfix: "nope" })).toEqual([]);
  });
});

describe("the job's stop in the page's words (D-853)", () => {
  it("the final check's verdict and each reason, short", () => {
    expect(parkedReason("The final check of the whole job did not pass: the result was FAILED (D2:not_run:src/loyalty/points.test.ts | runs: tests/**/*.spec.ts, D11:survived:src/giftcards/cards.ts:1).")).toEqual({
      key: "presenting.job.finalFailed", result: "FAILED",
      reasons: [{ key: "presenting.why.notRun", where: "src/loyalty/points.test.ts" }, { key: "presenting.why.survived", where: "src/giftcards/cards.ts" }],
    });
    expect(parkedReason("The final check of the whole job did not pass: the result was UNKNOWN (D5:timeout).")).toEqual({ key: "presenting.job.finalFailed", result: "UNKNOWN", reasons: [{ raw: "D5:timeout" }] });
    expect(parkedReason("The final check of the whole job did not pass: criteria still failing after 2 extra round(s): AC-1, AC-3.")).toEqual({ key: "presenting.job.stillFailing", n: 2, ids: "AC-1, AC-3" });
  });
  it("any other stop is left as it is", () => {
    expect(parkedReason("The planner could not start: no model.")).toBeNull();
    expect(parkedReason(null)).toBeNull();
  });
});

describe("a required check by its name (D-850)", () => {
  it("the short id of the rules as the detector the catalog names", () => {
    expect(detectorOf("D1")).toBe("D1.base_tests");
    expect(detectorOf("D10")).toBe("D10.lockfile");
    expect(detectorOf("D1.base_tests")).toBe("D1.base_tests");
    expect(detectorOf("D99")).toBe("D99");
  });
});
