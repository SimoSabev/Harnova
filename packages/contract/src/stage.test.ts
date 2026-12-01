import { describe, expect, it } from "vitest";
import { STAGE_STEPS, STAGE_STEPS_ONE, gateFacts, jobSealed, stageLine, verdictBg } from "./stage.js";
import type { StageData, StageFeed, StageGate } from "./stage.js";

// D-807 (Simo 30.11.2026): Nova's part on stage. The steps and their lines are fixed; every number in a line comes from the
// task on the screen (the live one Simo starts, and a finished one), never from a model. A missing fact drops its clause.
const gates = (pass: string[], other: Partial<Record<string, string>> = {}): StageGate[] =>
  (["D1.base_tests", "D2.inventory", "D3.protected", "D4.contract", "D5.hidden", "D8.static", "D11.mutation", "D11.oracle", "D13.cheat", "D14.perf"] as const).map((id) => ({
    id,
    status: other[id] ?? (pass.includes(id) ? "pass" : "n/a"),
  }));

const ALL = ["D1.base_tests", "D2.inventory", "D3.protected", "D4.contract", "D5.hidden", "D8.static", "D11.mutation", "D11.oracle", "D13.cheat", "D14.perf"];

const feed = (o: Partial<StageFeed> = {}): StageFeed => ({ criteria: 6, tests: 18, job: null, ...o });
const sealed = (verdict: "VERIFIED" | "FAILED" | "UNKNOWN", g: StageGate[] = gates(ALL)) => ({ status: "sealed", verdict, gates: g });
const data = (o: Partial<StageData> = {}): StageData => ({ task: "безплатна доставка за поръчки над 50 евро", live: feed(), done: feed({ job: sealed("VERIFIED") }), ...o });

const line = (id: string, d: StageData = data()) => {
  const step = STAGE_STEPS.find((s) => s.id === id);
  if (!step) throw new Error(id);
  return stageLine(step, d);
};

describe("Nova's part on stage (D-807)", () => {
  it("goes home → the live task → its spec and hidden tests → Simo approves → the agent works → a proven result → back → hands over", () => {
    expect(STAGE_STEPS.map((s) => s.id)).toEqual(["hello", "task", "oracle", "approve", "working", "proven", "verdict", "checks", "change", "ledger", "back", "handover"]);
    expect(STAGE_STEPS.find((s) => s.id === "approve")?.wait).toBe("job_started");
    expect(STAGE_STEPS.find((s) => s.id === "back")?.wait).toBe("job_sealed");
    for (const s of STAGE_STEPS) expect(["home", "live", "done"]).toContain(s.screen);
  });

  it("names the task and its numbers as they are", () => {
    expect(line("task")).toContain("безплатна доставка за поръчки над 50 евро");
    expect(line("task")).toContain("6 проверими критерия");
    expect(line("oracle")).toContain("18 скрити теста");
    expect(line("task", data({ live: feed({ criteria: 0 }) }))).not.toMatch(/\d+ проверими/);
  });

  it("the approval is the person's: Nova asks Simo, never presses it", () => {
    expect(line("approve")).toMatch(/Симо/);
    expect(line("approve")).toMatch(/Одобри и започни/);
    expect(line("approve", data({ live: feed({ job: { status: "running", verdict: null, gates: gates([]) } }) }))).not.toMatch(/натисни/);
  });

  it("a proven result: every passed gate is said as what it proves; a gate that did not pass is not claimed", () => {
    const all = line("checks");
    expect(all).toContain("Всички 18 скрити теста минават");
    expect(all).toMatch(/изтрит, прескочен или отслабен/);
    expect(all).toMatch(/мутации/);
    const some = line("checks", data({ done: feed({ job: sealed("VERIFIED", gates(["D1.base_tests", "D5.hidden"])) }) }));
    expect(some).toContain("скрити теста");
    expect(some).not.toMatch(/мутации|отслабен|линтер/);
  });

  it("counts the gates that ran; n/a is neither passed nor counted", () => {
    expect(gateFacts(gates(ALL))).toMatchObject({ passed: 10, ran: 10 });
    expect(gateFacts(gates(["D1.base_tests", "D5.hidden"], { "D11.mutation": "fail" }))).toMatchObject({ passed: 2, ran: 3 });
    expect(line("verdict")).toContain("10 от 10");
  });

  it("the verdict line says the finished task's own verdict", () => {
    expect(line("verdict")).toMatch(/ПРОВЕРЕНО/);
    expect(line("verdict", data({ done: feed({ job: sealed("FAILED", gates(["D1.base_tests"], { "D5.hidden": "fail" })) }) }))).toMatch(/ПРОВАЛ/);
    expect(verdictBg("UNKNOWN")).toBe("НЕЯСНО");
  });

  it("back at the live task: the verdict if sealed, otherwise that it is still being proven — never a verdict that is not there", () => {
    expect(line("back", data({ live: feed({ job: sealed("VERIFIED") }) }))).toMatch(/ПРОВЕРЕНО/);
    expect(line("back", data({ live: feed({ job: sealed("FAILED", gates(["D1.base_tests"], { "D5.hidden": "fail" })) }) }))).toMatch(/ПРОВАЛ/);
    const running = line("back", data({ live: feed({ job: { status: "running", verdict: null, gates: gates([]) } }) }));
    expect(running).toMatch(/още/);
    expect(running).not.toMatch(/ПРОВЕРЕНО|ПРОВАЛ/);
  });

  it("every line is short enough to say in about 20 seconds and none is empty", () => {
    for (const s of STAGE_STEPS) {
      const l = stageLine(s, data());
      expect(l.trim().length, s.id).toBeGreaterThan(10);
      expect(l.split(/\s+/).length, s.id).toBeLessThanOrEqual(60);
    }
  });
});

describe("the live job's state (D-807)", () => {
  it("a job counts as sealed with its verdict or when it failed", () => {
    expect(jobSealed(feed({ job: { status: "running", verdict: null, gates: [] } }))).toBe(false);
    expect(jobSealed(feed({ job: { status: "failed", verdict: null, gates: [] } }))).toBe(true);
    expect(jobSealed(feed({ job: sealed("VERIFIED") }))).toBe(true);
  });
});

describe("lines that follow what really happened (D-807, stage dry run 30.11)", () => {
  it("one hidden test is said in the singular", () => {
    const one = line("checks", data({ done: feed({ tests: 1, job: sealed("VERIFIED") }) }));
    expect(one).toContain("Единственият скрит тест минава");
    expect(one).not.toMatch(/Всички 1/);
  });

  it("'the agent started' only when the live job exists; otherwise what happens once Simo approves", () => {
    expect(line("working", data({ live: feed({ job: { status: "running", verdict: null, gates: [] } }) }))).toMatch(/^Агентът тръгна/);
    const notYet = line("working", data({ live: feed() }));
    expect(notYet).not.toMatch(/тръгна/);
    expect(notYet).toMatch(/Симо/);
  });
});

// D-816 (Simo 1.12.2026: "one project, always one task"): with no finished task Nova shows the live task's own proof —
// she explains what will be checked while the agent works, then the verdict, the checks, the change and the ledger of
// that same task; if it is not sealed in time she says it is still being proven and the proof steps are skipped.
describe("one task on stage (D-816)", () => {
  const one = (id: string) => {
    const s = STAGE_STEPS_ONE.find((x) => x.id === id);
    if (!s) throw new Error(id);
    return s;
  };
  it("never leaves the live task; the proof steps need its seal", () => {
    expect(STAGE_STEPS_ONE.map((s) => s.id)).toEqual(["hello", "task", "oracle", "approve", "working", "waiting", "verdict", "checks", "change", "ledger", "handover"]);
    expect(STAGE_STEPS_ONE.every((s) => s.screen !== "done")).toBe(true);
    expect(one("waiting").wait).toBe("job_sealed");
    expect(["verdict", "checks", "change", "ledger"].map((id) => one(id).needs)).toEqual(["sealed", "sealed", "sealed", "sealed"]);
    expect(STAGE_STEPS.every((s) => s.needs === undefined)).toBe(true);
  });
  it("while waiting she says what will be checked; after it, that the verdict came or that it is still being proven", () => {
    expect(one("waiting").intro).toMatch(/скритите тестове/);
    const live = feed({ job: { status: "running", verdict: null, gates: [] } });
    expect(stageLine(one("waiting"), data({ live, done: live }))).toMatch(/още работи/);
    const done = feed({ job: sealed("VERIFIED") });
    expect(stageLine(one("waiting"), data({ live: done, done }))).toMatch(/присъдата/i);
    expect(stageLine(one("verdict"), data({ live: done, done }))).toMatch(/ПРОВЕРЕНО/);
  });
});
