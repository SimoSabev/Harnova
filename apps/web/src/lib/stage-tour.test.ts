import { describe, expect, it } from "vitest";
import { TOUR, TOUR_HELLO, TOUR_LINE_WORDS, TOUR_TYPED, hopMs, tourBudgetMs, tourLine, tourLinesAhead, tourSay, verdictFacts, wordsOf } from "./stage-tour";
import type { TourData, VerdictFacts } from "./stage-tour";

// D-868 (Simo 3.12.2026, after the rehearsal: "much less talk, no slideshow, fast, it must never freeze"): the tour is a
// quick walk through the real screens. Every line is at most eight words, an assistant's — not a presenter's; every
// number comes from the task on the screen; every step has a hard time budget.
const GATES = (pass: number, fail: number) => [
  ...Array.from({ length: pass }, (_, i) => ({ id: `P${i}`, status: "pass" })),
  ...Array.from({ length: fail }, (_, i) => ({ id: `F${i}`, status: "fail" })),
];
const CAUGHT: VerdictFacts = { verdict: "FAILED", noted: false, passed: 7, of: 10, why: "stage.proof.why.D2.not_run" };
const DONE: VerdictFacts = { verdict: "UNKNOWN", noted: true, passed: 8, of: 10, why: null };
const data = (o: Partial<TourData> = {}): TourData => ({ live: { criteria: 9, tests: 9, job: null }, caught: CAUGHT, done: DONE, ...o });
const step = (id: string) => {
  const s = TOUR.find((x) => x.id === id);
  if (!s) throw new Error(`no step ${id}`);
  return s;
};
const line = (id: string, d: TourData = data()): string => tourLine(step(id), d);

describe("the stage tour: a fast walk through the real screens (D-868)", () => {
  it("no cards and no slate: every step is a screen of the app, in the order of the story", () => {
    expect(TOUR.map((s) => s.id)).toEqual(["ask", "interview", "frame", "spec", "exam", "launch", "caught", "caught-why", "done", "back"]);
    expect(new Set(TOUR.map((s) => s.path))).toEqual(new Set(["start", "new_chat", "project", "live", "caught", "done"]));
    for (const s of TOUR) expect(s.focus.length, s.id).toBeGreaterThan(0);
    // the project's frame is one line over three quick outlines: brief, rules, plan
    expect(step("frame").focus.map((f) => f.split("|")[0])).toEqual(["project-brief", "project-rules", "project-plan"]);
    // after the critic (a viewer who is not a programmer): the caught task shows what the agent itself reported (its
    // units, each "passed"), then the screen's own words for the failure and the one check that failed — not the whole
    // card; the new conversation shows Simo's words in it
    expect(step("interview").focus).toEqual(["interview|path"]);
    expect(step("caught").focus).toEqual(["units|seal|job"]);
    expect(step("caught-why").focus).toEqual(["job-question|check-bad|checks|gates|job", "check-bad"]);
    expect(step("done").focus).toEqual(["seal|job", "checks|gates"]);
  });

  it("the exact lines: short, said as an assistant that does things", () => {
    expect(TOUR_HELLO).toBe("Тук съм, Симо. Мой ред ли е?");
    expect(TOUR_TYPED).toBe("Пиша я и я пускам.");
    expect(line("ask")).toBe("Кажи ми задачата.");
    expect(line("interview")).toBe("Първо пита.");
    // the words of the three cards on the screen ("What the project is", "Rules", "When a task is done")
    expect(line("frame")).toBe("Проектът: какво е, правила, кога е готово.");
    expect(line("spec")).toBe("Същата задача, подготвена по-рано.");
    expect(line("exam")).toBe("Изпитът: 9 точки, червени. Скрит от агента.");
    expect(line("launch")).toBe("Симо, пусни го.");
    expect(line("caught")).toBe("Друга задача: агентът каза „готово“. Вярно ли е?");
    expect(line("caught-why")).toBe("Провал. Един тестов файл изобщо не е пуснат.");
    expect(line("done")).toBe("Същата, свършена по-рано: с бележка, 8 от 10.");
    expect(line("back")).toBe("Нашата още не е пусната. Симо, твой ред.");
  });

  it("every number is the screen's: the exam's points, the checks that ran and passed", () => {
    expect(line("exam", data({ live: { criteria: 1, tests: 1, job: null } }))).toBe("Изпитът: една точка, червена. Скрит от агента.");
    expect(line("exam", data({ live: { criteria: 2, tests: 2, job: null } }))).toBe("Изпитът: две точки, червени. Скрит от агента.");
    // no count on the screen: none is said
    expect(line("exam", data({ live: { criteria: 0, tests: 0, job: null } }))).toBe("Изпитът: червен сега. Скрит от агента.");
    // the two numbers are the ones on the task's own "Checks" tile (passed / all that apply), not a count of her own
    expect(line("done", data({ done: { verdict: "VERIFIED", noted: false, passed: 9, of: 10, why: null } }))).toBe("Същата, свършена по-рано: проверено, 9 от 10.");
    expect(line("done", data({ done: { verdict: "UNKNOWN", noted: false, passed: 2, of: 9, why: null } }))).toBe("Същата, свършена по-рано: неясно, две от 9.");
    expect(line("done", data({ done: { verdict: "FAILED", noted: false, passed: 2, of: 9, why: null } }))).toBe("Същата, свършена по-рано: провал.");
  });

  it("the caught task: a failure is said with what failed; any other verdict as it is, never as a failure", () => {
    expect(line("caught-why", data({ caught: { ...CAUGHT, why: "stage.proof.why.D11.survived" } }))).toBe("Провал. Нарочно счупен ред — а тестовете не забелязаха.");
    expect(line("caught-why", data({ caught: { ...CAUGHT, why: null } }))).toBe("Провал. Проверката го хвана.");
    expect(line("caught-why", data({ caught: { verdict: "VERIFIED", noted: false, passed: 9, of: 9, why: null } }))).toBe("Проверено: 9 от 9 проверки.");
    expect(line("caught-why", data({ caught: { verdict: "UNKNOWN", noted: true, passed: 8, of: 9, why: null } }))).toBe("Мина, с бележка: 8 от 9.");
    expect(line("caught-why", data({ caught: { verdict: "UNKNOWN", noted: false, passed: 8, of: 9, why: null } }))).toBe("Неясно: 8 от 9. Решава човек.");
  });

  it("a task that is not there has no line (its step is skipped, never an empty screen)", () => {
    expect(tourSay(step("caught"), data({ caught: null }))).toBeNull();
    expect(tourSay(step("caught-why"), data({ caught: null }))).toBeNull();
    expect(tourSay(step("done"), data({ done: null }))).toBeNull();
  });

  it("the start: only Simo starts the agent; a held start is said as his call; a running one as it is", () => {
    expect(line("launch", data({ held: true }))).toBe("Вторият модел има бележка. Симо, ти решаваш.");
    expect(line("launch", data({ live: { criteria: 9, tests: 9, job: { status: "running", verdict: null, gates: [] } } }))).toBe("Агентът вече работи.");
  });

  it("back on the live task: what it is now, and the word goes to Simo", () => {
    const live = (job: TourData["live"]["job"]) => data({ live: { criteria: 9, tests: 9, job } });
    expect(line("back", live({ status: "running", verdict: null, gates: [] }))).toBe("Нашата още върви. Симо, твой ред.");
    expect(line("back", live({ status: "sealed", verdict: "VERIFIED", gates: GATES(9, 0) }))).toBe("Нашата е готова: проверено. Симо, твой ред.");
    expect(line("back", live({ status: "sealed", verdict: "FAILED", gates: GATES(7, 2) }))).toBe("Нашата е готова: провал. Симо, твой ред.");
    expect(line("back", live({ status: "sealed", verdict: "UNKNOWN", gates: GATES(8, 0), noted: true }))).toBe("Нашата мина, с бележка. Симо, твой ред.");
    expect(line("back", live({ status: "sealed", verdict: "UNKNOWN", gates: GATES(8, 0) }))).toBe("Нашата е готова: неясно. Симо, твой ред.");
  });

  it("every line she may say is at most eight words", () => {
    const all = [
      ...tourLinesAhead(data()),
      ...tourLinesAhead(data({ held: true, caught: { ...CAUGHT, why: "stage.proof.why.D11.survived" }, done: { verdict: "VERIFIED", noted: false, passed: 9, of: 9, why: null } })),
      ...tourLinesAhead(data({ live: { criteria: 1, tests: 1, job: { status: "sealed", verdict: "VERIFIED", gates: GATES(9, 0) } }, caught: null, done: null })),
    ];
    expect(all.length).toBeGreaterThan(15);
    expect(TOUR_LINE_WORDS).toBe(8);
    for (const l of [...all, TOUR_HELLO, line("ask")]) expect(wordsOf(l), l).toBeLessThanOrEqual(TOUR_LINE_WORDS);
    // made ahead: the typed task's line and every outcome of the live task; never the two lines the live agent always
    // says herself (the greeting, "tell me the task")
    expect(all).not.toContain(TOUR_HELLO);
    expect(all).not.toContain("Кажи ми задачата.");
    expect(all).toContain(TOUR_TYPED);
    expect(all).toContain("Нашата още върви. Симо, твой ред.");
    expect(all).toContain("Пускам я.");
    // a dash or a quote mark is not a word
    expect(wordsOf("Провал. Нарочно счупен ред — а тестовете не забелязаха.")).toBe(8);
  });

  it("every step has a hard budget; the whole of Nova's part fits the talk even when every step runs out", () => {
    for (const s of TOUR) {
      expect(tourBudgetMs(s), s.id).toBeGreaterThanOrEqual(8000);
      expect(tourBudgetMs(s), s.id).toBeLessThanOrEqual(36_000);
    }
    // only the two steps that wait for Simo (his task, his press) may take more than 14 s
    expect(TOUR.filter((s) => tourBudgetMs(s) > 14_000).map((s) => s.id)).toEqual(["ask", "launch"]);
    expect(TOUR.reduce((n, s) => n + tourBudgetMs(s), 0)).toBeLessThanOrEqual(170_000);
  });

  it("the outline moves with the line: each module of a step gets its share of the time the line takes to say", () => {
    // three modules over one line: about a second each (not all three gone before she has said the first word)
    const frame = hopMs(line("frame"), 3);
    expect(frame).toBeGreaterThanOrEqual(1000);
    expect(frame).toBeLessThanOrEqual(1400);
    // the verdict stays about two seconds before the outline goes on to the checks
    const verdict = hopMs(line("done"), 2);
    expect(verdict).toBeGreaterThanOrEqual(1800);
    expect(verdict).toBeLessThanOrEqual(2400);
    // never a flicker, never a stall — and a step's modules always fit its budget
    expect(hopMs("Да.", 4)).toBe(900);
    expect(hopMs(line("caught-why"), 1)).toBe(2400);
    for (const s of TOUR) expect(hopMs(tourLine(s, data()), s.focus.length) * s.focus.length, s.id).toBeLessThan(tourBudgetMs(s) / 2);
  });

  it("the facts of a finished task come from its checks: those that ran, those that passed, the first that did not", () => {
    const rows = [{ status: "pass" as const, why: null }, { status: "unknown" as const, why: "stage.proof.why.D11.survived" as const }, { status: "fail" as const, why: "stage.proof.why.D2.not_run" as const }];
    // the counts are the screen's tile (a check not run yet counts in "of"); the reason is the failed check's, even when
    // an unclear one comes before it
    expect(verdictFacts({ verdict: "FAILED", noted: false, rows, checks: { pass: 1, of: 4 } })).toEqual({ verdict: "FAILED", noted: false, passed: 1, of: 4, why: "stage.proof.why.D2.not_run" });
    expect(verdictFacts({ verdict: "UNKNOWN", noted: true, rows: rows.slice(0, 2), checks: { pass: 1, of: 2 } })?.why).toBe("stage.proof.why.D11.survived");
    expect(verdictFacts({ verdict: "VERIFIED", noted: false, rows: [{ status: "pass", why: null }], checks: { pass: 1, of: 1 } })).toEqual({ verdict: "VERIFIED", noted: false, passed: 1, of: 1, why: null });
    expect(verdictFacts(null)).toBeNull();
  });
});
