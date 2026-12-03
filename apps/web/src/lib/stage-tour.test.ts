import { describe, expect, it } from "vitest";
import { STAGE_PROMPT, TOUR, TOUR_ASK, TOUR_FIRST_LINES, TOUR_GO_AHEAD, TOUR_HEARD, TOUR_HELLO, TOUR_LINE_WORDS, TOUR_STARTED, TOUR_TYPED, hopMs, tourBudgetMs, tourLine, tourLinesAhead, tourSay, verdictFacts, wordsOf } from "./stage-tour";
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
    // D-869 (Simo after the rehearsal with the real voice: "present how it works — the tests and so on — so a person who
    // does not know what a harness or a test is understands; no analogies"): the walk now explains the mechanism on the
    // screens that show it — the goal as points, one point's test, why the tests are red, who re-runs them, where the
    // verdict comes from
    expect(TOUR.map((s) => s.id)).toEqual(["ask", "interview", "frame", "spec", "exam-point", "exam-red", "launch", "caught", "caught-rerun", "caught-why", "done", "rule", "back"]);
    expect(new Set(TOUR.map((s) => s.path))).toEqual(new Set(["start", "new_chat", "project", "live", "caught", "done"]));
    for (const s of TOUR) expect(s.focus.length, s.id).toBeGreaterThan(0);
    // the project's frame is one line over three quick outlines: brief, rules, plan
    expect(step("frame").focus.map((f) => f.split("|")[0])).toEqual(["project-brief", "project-rules", "project-plan"]);
    // one real point of the exam with its hidden tests (the small test on the screen), then the whole red exam
    expect(step("exam-point").focus).toEqual(["oracle-point|oracle-red|oracle"]);
    expect(step("exam-red").focus).toEqual(["oracle-red|oracle"]);
    // the caught task: what the agent itself reported (its units, each "passed"), then Harnova's own checks, then the
    // screen's words for the failure and the one check that failed
    expect(step("interview").focus).toEqual(["interview|path"]);
    expect(step("caught").focus).toEqual(["units|seal|job"]);
    expect(step("caught-rerun").focus).toEqual(["checks|gates|job"]);
    expect(step("caught-why").focus).toEqual(["job-question|check-bad|checks|gates|job", "check-bad"]);
    expect(step("done").focus).toEqual(["seal|job", "checks|gates"]);
    expect(step("rule").focus).toEqual(["seal|job"]);
  });

  it("the exact lines: plain words for how the verdict is made, said as an assistant that does things", () => {
    expect(TOUR_HELLO).toBe("Тук съм, Симо. Мой ред ли е?");
    expect(TOUR_GO_AHEAD).toBe("С удоволствие. Гледайте екрана.");
    expect(TOUR_ASK).toBe("Кажи ми задачата.");
    expect(TOUR_HEARD).toBe("Пращам я на Harnova.");
    expect(TOUR_TYPED).toBe("Пиша я и я пращам на Harnova.");
    expect(line("ask")).toBe("Кажи ми задачата.");
    expect(line("interview")).toBe("Harnova не започва веднага. Първо пита, докато целта стане ясна.");
    // the words of the three cards on the screen ("What the project is", "Rules", "When a task is done")
    expect(line("frame")).toBe("За проекта вече е записано: какво е, правилата и кога е готово.");
    expect(line("spec")).toBe("Същата задача, подготвена по-рано. Целта вече е 9 критерия — всеки може да се провери.");
    // what a test is, in plain words, on one real point of the exam
    expect(line("exam-point")).toBe("За всеки критерий има тест — малка програма, която го проверява сама.");
    expect(line("exam-red")).toBe("Написани са преди работата. Сега са червени — не минават, защото работата я няма.");
    expect(line("launch")).toBe("Агентът няма да види тези тестове. Симо, пусни го.");
    expect(TOUR_STARTED).toBe("Агентът работи в затворена среда и не вижда тестовете.");
    expect(line("caught")).toBe("Друга задача, от по-рано. Агентът е докладвал: готово, всичко мина.");
    expect(line("caught-rerun")).toBe("Harnova не приема доклада на доверие. Пуска всички проверки наново, в нова затворена среда.");
    expect(line("caught-why")).toBe("Провал. Един тестов файл изобщо не е пуснат.");
    expect(line("done")).toBe("А първата задача, свършена по-рано: мина, с бележка — 8 от 10 проверки.");
    expect(line("rule")).toBe("Затова присъдата идва от проверките, а не от доклада на агента.");
    expect(line("back")).toBe("Нашата задача още не е пусната. Симо, твой ред.");
  });

  it("no analogies and no jargon left unexplained: the lines name only what is on the screen", () => {
    const all = [...tourLinesAhead(data()), TOUR_HELLO, TOUR_ASK].join(" ");
    for (const w of ["харнес", "оракул", "пясъчник", "мутаци", "изпит", "все едно", "представете си", "сякаш"]) expect(all.toLowerCase(), w).not.toContain(w);
    expect(all.toLowerCase()).not.toMatch(/(^|\s)като\s/);
    // "test" is said only after it has been explained (the exam's point), never before
    const order = TOUR.map((s) => tourLine(s, data()));
    const first = order.findIndex((l) => /тест/i.test(l));
    expect(TOUR[first]?.id).toBe("exam-point");
    expect(order[first]).toContain("малка програма");
  });

  it("every number is the screen's: the goal's points, the checks that ran and passed", () => {
    expect(line("spec", data({ live: { criteria: 1, tests: 1, job: null } }))).toBe("Същата задача, подготвена по-рано. Целта вече е един критерий, който може да се провери.");
    expect(line("spec", data({ live: { criteria: 2, tests: 2, job: null } }))).toBe("Същата задача, подготвена по-рано. Целта вече е два критерия — всеки може да се провери.");
    // no count on the screen: none is said
    expect(line("spec", data({ live: { criteria: 0, tests: 0, job: null } }))).toBe("Същата задача, подготвена по-рано. Целта вече е разделена на критерии — всеки се проверява.");
    // the two numbers are the ones on the task's own "Checks" tile (passed / all that apply), not a count of her own
    expect(line("done", data({ done: { verdict: "VERIFIED", noted: false, passed: 9, of: 10, why: null } }))).toBe("А първата задача, свършена по-рано: проверено — 9 от 10 проверки.");
    expect(line("done", data({ done: { verdict: "UNKNOWN", noted: false, passed: 2, of: 9, why: null } }))).toBe("А първата задача, свършена по-рано: неясно — две от 9 проверки.");
    expect(line("done", data({ done: { verdict: "FAILED", noted: false, passed: 2, of: 9, why: null } }))).toBe("А първата задача, свършена по-рано: провал.");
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
    expect(tourSay(step("caught-rerun"), data({ caught: null }))).toBeNull();
    expect(tourSay(step("caught-why"), data({ caught: null }))).toBeNull();
    expect(tourSay(step("done"), data({ done: null }))).toBeNull();
    expect(tourSay(step("rule"), data({ done: null }))).toBeNull();
  });

  it("the start: only Simo starts the agent; a held start is said as his call; a running one as it is", () => {
    expect(line("launch", data({ held: true }))).toBe("Вторият модел има бележка по тестовете. Симо, ти решаваш.");
    expect(line("launch", data({ live: { criteria: 9, tests: 9, job: { status: "running", verdict: null, gates: [] } } }))).toBe(TOUR_STARTED);
  });

  it("back on the live task: what it is now, and the word goes to Simo", () => {
    const live = (job: TourData["live"]["job"]) => data({ live: { criteria: 9, tests: 9, job } });
    expect(line("back", live({ status: "running", verdict: null, gates: [] }))).toBe("Нашата задача още върви. Симо, твой ред.");
    expect(line("back", live({ status: "sealed", verdict: "VERIFIED", gates: GATES(9, 0) }))).toBe("Нашата задача е готова: проверено. Симо, твой ред.");
    expect(line("back", live({ status: "sealed", verdict: "FAILED", gates: GATES(7, 2) }))).toBe("Нашата задача е готова: провал. Симо, твой ред.");
    expect(line("back", live({ status: "sealed", verdict: "UNKNOWN", gates: GATES(8, 0), noted: true }))).toBe("Нашата задача мина, с бележка. Симо, твой ред.");
    expect(line("back", live({ status: "sealed", verdict: "UNKNOWN", gates: GATES(8, 0) }))).toBe("Нашата задача е готова: неясно. Симо, твой ред.");
  });

  it("every line she may say is short: at most fourteen words", () => {
    const all = [
      ...tourLinesAhead(data()),
      ...tourLinesAhead(data({ held: true, caught: { ...CAUGHT, why: "stage.proof.why.D11.survived" }, done: { verdict: "VERIFIED", noted: false, passed: 9, of: 9, why: null } })),
      ...tourLinesAhead(data({ live: { criteria: 1, tests: 1, job: { status: "sealed", verdict: "VERIFIED", gates: GATES(9, 0) } }, caught: null, done: null })),
    ];
    expect(all.length).toBeGreaterThan(20);
    expect(TOUR_LINE_WORDS).toBe(14);
    for (const l of [...all, TOUR_HELLO, line("ask")]) expect(wordsOf(l), l).toBeLessThanOrEqual(TOUR_LINE_WORDS);
    // D-869: every line of the tour is made ahead in the one voice of the stage — also the greeting, her answer to Simo's
    // go-ahead and "tell me the task" (the live agent only listens; her own words are never heard)
    for (const l of TOUR_FIRST_LINES) expect(all).toContain(l);
    expect([...TOUR_FIRST_LINES]).toEqual([TOUR_HELLO, TOUR_GO_AHEAD, TOUR_ASK, TOUR_HEARD, TOUR_TYPED]);
    expect(all).toContain("Нашата задача още върви. Симо, твой ред.");
    expect(all).toContain(TOUR_STARTED);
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
    expect(TOUR.reduce((n, s) => n + tourBudgetMs(s), 0)).toBeLessThanOrEqual(215_000);
  });

  it("the stage prompt: she speaks only a cue's words and never announces that she is silent or listening", () => {
    // D-869 (Simo: "in the pauses a slightly changed voice says 'Мълча и слушам' — this must not exist"): the old rule
    // "when nobody speaks you are silent" was read aloud by the model at each turn timeout
    expect(STAGE_PROMPT).toContain("[СЦЕНА] Кажи:");
    expect(STAGE_PROMPT).toContain("дословно");
    expect(STAGE_PROMPT).toMatch(/празен/);
    for (const w of ["мълчиш", "Мълча", "слушаш", "чакаш следващата"]) expect(STAGE_PROMPT, w).not.toContain(w);
    // nothing of the old script that made her answer by herself (the stage now says those lines in its one voice)
    expect(STAGE_PROMPT).not.toContain("С удоволствие");
    expect(STAGE_PROMPT).not.toContain("Пускам я");
  });

  it("the outline moves with the line: each module of a step gets its share of the time the line takes to say", () => {
    // three modules over one line: about a second each (not all three gone before she has said the first word)
    const frame = hopMs(line("frame"), 3);
    expect(frame).toBeGreaterThanOrEqual(1400);
    expect(frame).toBeLessThanOrEqual(2200);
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
