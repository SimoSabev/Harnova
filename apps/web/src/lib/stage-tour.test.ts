import { describe, expect, it } from "vitest";
import { bg } from "../i18n/bg";
import { translate } from "../i18n/t";
import type { Key } from "../i18n/t";
import { RUN_BACK_MS, RUN_MORE_MS, RUN_QUIET_MS, STAGE_PROMPT, TOUR, TOUR_ASK, TOUR_FIRST_LINES, TOUR_GO_AHEAD, TOUR_HEARD, TOUR_HELLO, TOUR_LINE_WORDS, TOUR_LIVE_READY, TOUR_STARTED, TOUR_TYPED, hopMs, resultOf, runEnd, runEndSay, runMoreSay, runSay, sayText, tourBudgetMs, tourLine, tourLinesAhead, tourSay, verdictFacts, wordsOf } from "./stage-tour";
import type { TourData, VerdictFacts } from "./stage-tour";

// D-870 (Simo 3.12.2026, after the rehearsal of D-869: "it is good, but you cannot understand how one task works"): the
// tour is now (1) a quick pass through every page of the app, one short line each — what is done there and what it is
// for; (2) one task, run by her: she takes it from Simo, sends it, asks him to approve the start (a person approves,
// never the assistant — Simo, 3.12.2026) and says each step as it really happens; while the agent works she shows, for
// a quarter of a minute, a task the check caught; (3) when it is done she says so by herself and shows the result — what was done, how the checks went
// and why the verdict is what it is, what remains (the merge, which stays Simo's press); (4) she hands back to Simo.
// After the rehearsal with a real run (Simo: "far too long a wait for the real task"): no dead waiting — right after
// the start the caught task, then the walk through the same task finished earlier (said as such), then back to the
// live run: sealed — "ours is done" and its verdict; else its new states, 10 s of silence at most, "still working".
// Still D-868 / D-869: short plain lines, no analogies, every number from the screen, every step with a hard budget.
const GATES = (pass: number, fail: number) => [
  ...Array.from({ length: pass }, (_, i) => ({ id: `P${i}`, status: "pass" })),
  ...Array.from({ length: fail }, (_, i) => ({ id: `F${i}`, status: "fail" })),
];
const DONE: VerdictFacts = { verdict: "UNKNOWN", noted: true, passed: 8, of: 10, why: "stage.proof.why.D11.survived" };
const CAUGHT: VerdictFacts = { verdict: "FAILED", noted: false, passed: 7, of: 10, why: "stage.proof.why.D2.not_run" };
const OWN: VerdictFacts = { verdict: "VERIFIED", noted: false, passed: 10, of: 10, why: null };
const SEALED = { status: "sealed", verdict: "VERIFIED" as const, gates: GATES(10, 0) };
const data = (o: Partial<TourData> = {}): TourData => ({ live: { criteria: 9, tests: 9, job: null }, own: null, done: DONE, caught: CAUGHT, ...o });
const job = (status: string): TourData["live"] => ({ criteria: 9, tests: 9, job: { status, verdict: null, gates: [] } });
const finished = (o: Partial<TourData> = {}): TourData => data({ live: { criteria: 9, tests: 9, job: SEALED }, own: OWN, ...o });
const step = (id: string) => {
  const s = TOUR.find((x) => x.id === id);
  if (!s) throw new Error(`no step ${id}`);
  return s;
};
const line = (id: string, d: TourData = data()): string => tourLine(step(id), d);

describe("the stage tour: the pages, then one task run by her, then its result (D-870)", () => {
  it("the order: every page of the rail, the task from Simo, her run, the finished result, the hand-over", () => {
    expect(TOUR.map((s) => s.id)).toEqual([
      "page-home", "page-research", "page-projects", "page-memory", "page-settings", "page-tasks",
      "ask", "interview", "spec", "exam-point", "exam-red", "launch", "run",
      "caught", "caught-verdict", "caught-why",
      "ready", "change", "verdict", "why", "rule", "remains",
      "run-on", "live-verdict", "end",
    ]);
    // every page of the side bar is shown once, the tasks page last: the task is given there
    expect(TOUR.filter((s) => s.id.startsWith("page-")).map((s) => s.path)).toEqual(["home", "research", "projects", "memory", "settings", "start"]);
    for (const s of TOUR) expect(s.focus.length, s.id).toBeGreaterThan(0);
    expect(step("ask").action).toBe("ask_task");
    expect(step("launch").action).toBe("launch");
    expect(step("run").action).toBe("run");
    // while the agent works: the task the check caught, on its own page, then back to the live run until its seal
    expect(TOUR.filter((s) => s.path === "caught").map((s) => s.id)).toEqual(["caught", "caught-verdict", "caught-why"]);
    for (const s of TOUR.filter((x) => x.path === "caught")) expect(s.action, s.id).toBe("aside");
    expect(step("caught").focus).toEqual(["seal|job"]);
    expect(step("caught-verdict").focus).toEqual(["checks|gates|job"]);
    expect(step("caught-why").focus).toEqual(["check-bad|job-question|checks|gates"]);
    expect(step("run-on").action).toBe("run_on");
    expect(step("run-on").path).toBe("live");
    // the result is walked in the order Simo asked for: what was done, how the checks went and why, what remains
    expect(TOUR.filter((s) => s.path === "result").map((s) => s.id)).toEqual(["ready", "change", "verdict", "why", "rule", "remains"]);
    // …then back on the live run, and the hand-over on the screen she is on
    expect(TOUR.slice(-3).map((s) => `${s.id}:${s.path}`)).toEqual(["run-on:live", "live-verdict:live", "end:here"]);
    expect(step("live-verdict").action).toBe("live_verdict");
    expect(step("change").focus).toEqual(["diff"]);
    expect(step("verdict").focus).toEqual(["checks|gates"]);
    expect(step("why").focus).toEqual(["check-bad"]);
    // the merge stays a person's: its bar is outlined and asked for, never pressed
    expect(step("remains").focus).toEqual(["job-approve"]);
    expect(step("remains").action).toBe("approve");
    expect(step("end").action).toBe("end");
  });

  it("the pages: one short line each — what is done there and what it is for", () => {
    expect(TOUR_GO_AHEAD).toBe("Добре. Първо — набързо през Harnova.");
    expect(line("page-home")).toBe("Начало: какво чака твоето решение и какво работи сега.");
    expect(line("page-research")).toBe("Проучване: задаваш въпрос, Harnova търси и пази източниците.");
    expect(line("page-projects")).toBe("Проекти: всеки има описание и правила, по които работят агентите.");
    expect(line("page-memory")).toBe("Памет: какво помни Harnova за теб и за проектите ти.");
    expect(line("page-settings")).toBe("Настройки: акаунтите, моделите и инструментите на агентите.");
    expect(line("page-tasks")).toBe("И задачите: тук даваш работа и следиш как върви.");
    for (const s of TOUR.filter((x) => x.id.startsWith("page-"))) expect(wordsOf(tourLine(s, data())), s.id).toBeLessThanOrEqual(11);
  });

  it("the task: she takes it from Simo, sends it, and asks him to approve the start — a person approves, never she", () => {
    expect(TOUR_HELLO).toBe("Тук съм, Симо. Мой ред ли е?");
    expect(TOUR_ASK).toBe("Симо, дай ми задача — аз ще я пусна.");
    expect(line("ask")).toBe(TOUR_ASK);
    // nothing is started yet when she sends his words: she says only that
    expect(TOUR_HEARD).toBe("Чух я. Пращам я на Harnova.");
    expect(TOUR_TYPED).toBe("Добре. Пиша я и я пращам.");
    expect(line("interview")).toBe("Harnova не започва веднага. Първо пита, докато целта стане ясна.");
    // honest: the questions were answered before the show, on a copy of the same task
    expect(line("spec")).toBe("На въпросите отговорихме по-рано. Ето същата задача: 9 критерия — какво трябва да работи.");
    expect(line("spec", data({ live: { criteria: 1, tests: 1, job: null } }))).toBe("На въпросите отговорихме по-рано. Ето същата задача: един критерий — какво трябва да работи.");
    expect(line("spec", data({ live: { criteria: 2, tests: 2, job: null } }))).toBe("На въпросите отговорихме по-рано. Ето същата задача: два критерия — какво трябва да работи.");
    // no count on the screen: none is said
    expect(line("spec", data({ live: { criteria: 0, tests: 0, job: null } }))).toBe("На въпросите отговорихме по-рано. Ето същата задача и критериите ѝ — какво трябва да работи.");
    expect(line("exam-point")).toBe("За всеки критерий има тест — малка програма, която го проверява сама.");
    expect(line("exam-red")).toBe("Harnova написа тестовете преди работата. Сега са червени — работата още я няма.");
    // who the agent is, that it does not see the tests — and the approval is asked of Simo (she never presses it)
    expect(line("launch")).toBe("Кода пише агент — друг изкуствен интелект. Тестовете той не вижда. Симо, одобри и пускам.");
    // the second reader left a note: a person's call over it
    expect(line("launch", data({ held: true }))).toBe("Вторият модел има бележка по тестовете. Симо, ти решаваш.");
    // after his press, once the job is really there
    expect(TOUR_STARTED).toBe("Добре, пускам.");
    // a task that was started before the show is said as such, never started twice
    expect(line("launch", data({ live: job("running"), earlier: true }))).toBe("Тази задача вече е пусната.");
  });

  it("while the agent works: one line per real state of the job, in the screen's own terms", () => {
    expect(sayText(runSay("planning")!)).toBe("Агентът първо разделя работата на части.");
    expect(sayText(runSay("running")!)).toBe("Сега пише кода, част по част — отделно от твоя проект.");
    expect(sayText(runSay("converging")!)).toBe("Агентът казва, че е готов. Harnova сама проверява кода му — със скритите тестове.");
    // nothing is said for a state that is not work in progress
    for (const s of ["sealed", "approved", "delivered", "parked", "failed", "?"]) expect(runSay(s), s).toBeNull();
    // no dead waiting: right after the start one line and on; back on the live run at most 10 s of silence, 40 s in all
    expect(RUN_QUIET_MS).toBe(10_000);
    expect(RUN_BACK_MS).toBe(40_000);
    // a state that lasts gets one more line of its own (what the job's card says of it), before the silence runs out
    expect(sayText(runMoreSay("running")!)).toBe("Още пише. Всяка част се проверява с тестовете, щом е готова.");
    expect(sayText(runMoreSay("converging")!)).toBe("Сега Harnova пуска всички тестове върху цялата работа.");
    for (const s of ["planning", "sealed", "approved", "delivered", "parked", "failed", "?"]) expect(runMoreSay(s), s).toBeNull();
    expect(RUN_MORE_MS).toBeGreaterThanOrEqual(5000);
    expect(RUN_MORE_MS).toBeLessThan(RUN_QUIET_MS);
    expect(tourBudgetMs(step("run"))).toBeLessThanOrEqual(12_000);
    expect(tourBudgetMs(step("run-on"))).toBeGreaterThan(RUN_BACK_MS);
    expect(tourBudgetMs(step("run-on"))).toBeLessThanOrEqual(RUN_BACK_MS + 15_000);
    // the steps themselves have no line of their own: their lines are the states
    expect(tourSay(step("run"), data())).toBeNull();
    expect(tourSay(step("run-on"), data())).toBeNull();
  });

  it("while the agent works: a task the check caught, with its own numbers and reason (Simo, 3.12.2026)", () => {
    const working = data({ live: job("running") });
    expect(line("caught", working)).toBe("Докато работи — друга задача, от по-рано. Там агентът каза, че е готов.");
    // a job the final check stopped has no tile with the two numbers on its page: none is said
    expect(line("caught-verdict", working)).toBe("Harnova я провери сама: провал.");
    // another verdict (a task chosen by mistake) is said as it is, with its page's numbers
    expect(line("caught-verdict", data({ live: job("running"), caught: OWN }))).toBe("Проверено: минаха 10 от 10 проверки.");
    expect(line("caught-why", working)).toBe("Ето защо. Един тестов файл изобщо не е пуснат.");
    // only while the live task really works: not before its start, not after its seal or its stop
    for (const live of [data().live, finished().live, job("parked"), job("failed")]) for (const id of ["caught", "caught-verdict", "caught-why"]) expect(tourSay(step(id), data({ live })), id).toBeNull();
    // no caught task chosen: no aside
    for (const id of ["caught", "caught-verdict", "caught-why"]) expect(tourSay(step(id), data({ live: job("running"), caught: null })), id).toBeNull();
    // a caught task with nothing that failed has no reason to give
    expect(tourSay(step("caught-why"), data({ live: job("running"), caught: OWN }))).toBeNull();
  });

  it("how the run ended, from the job alone", () => {
    expect(runEnd(data().live)).toBe("none");
    expect(runEnd(job("planning"))).toBe("running");
    expect(runEnd(job("running"))).toBe("running");
    expect(runEnd(job("converging"))).toBe("running");
    expect(runEnd(job("parked"))).toBe("parked");
    expect(runEnd(job("failed"))).toBe("failed");
    expect(runEnd(finished().live)).toBe("sealed");
    // a job that failed after its verdict is a result like any other
    expect(runEnd({ criteria: 9, tests: 9, job: { status: "failed", verdict: "FAILED", gates: GATES(7, 3) } })).toBe("sealed");
  });

  it("a live task already sealed when the walk-through begins: she says it by herself and shows its own result", () => {
    expect(line("ready", finished())).toBe("Симо, готово е. Ето, виж.");
    expect(resultOf(finished())).toEqual({ from: "live", facts: OWN });
    expect(line("change", finished())).toBe("Това е промяната — кодът, който агентът написа.");
    expect(line("verdict", finished())).toBe("Проверено: минаха 10 от 10 проверки.");
    // nothing failed: no reason to give
    expect(tourSay(step("why"), finished())).toBeNull();
    expect(line("rule", finished())).toBe("Присъдата идва от тези проверки, а не от думите на агента.");
    expect(line("remains", finished())).toBe("Остава кодът да влезе в папката ти. Този бутон натискаш ти, Симо.");
    expect(line("end", finished())).toBe("Симо, сега си ти. Продължи — аз отивам да работя.");
    // its verdict was in the walk-through: it is not said a second time
    expect(tourSay(step("live-verdict"), finished())).toBeNull();
    expect(tourSay(step("live-verdict"), finished({ walked: "live" }))).toBeNull();
    // a task that was already finished before the show is never passed off as done now
    expect(line("ready", finished({ earlier: true }))).toBe("Тази задача е свършена по-рано. Ето, виж.");
  });

  it("the verdict as it is, with the screen's two numbers, and the plain reason of the check that did not pass", () => {
    const own = (f: Partial<VerdictFacts>) => finished({ own: { ...OWN, ...f } });
    expect(line("verdict", own({ verdict: "UNKNOWN", noted: true, passed: 8, of: 10 }))).toBe("Мина, с бележка: 8 от 10 проверки.");
    expect(line("verdict", own({ verdict: "UNKNOWN", noted: false, passed: 2, of: 9 }))).toBe("Неясно: две от 9 проверки. Решава човек.");
    expect(line("verdict", own({ verdict: "FAILED", passed: 7, of: 10 }))).toBe("Провал: минаха 7 от 10 проверки.");
    expect(line("why", own({ verdict: "UNKNOWN", noted: true, why: "stage.proof.why.D11.survived" }))).toBe("Ето защо. Нарочно счупен ред — а тестовете не забелязаха.");
    expect(line("why", own({ verdict: "FAILED", why: "stage.proof.why.D2.not_run" }))).toBe("Ето защо. Един тестов файл изобщо не е пуснат.");
    // every plain reason the screen has fits a line of hers
    const whys = Object.keys(bg).filter((k) => k.startsWith("stage.proof.why."));
    expect(whys.length).toBeGreaterThan(10);
    for (const k of whys) expect(wordsOf(line("why", own({ verdict: "FAILED", why: k as Key }))), k).toBeLessThanOrEqual(TOUR_LINE_WORDS);
  });

  it("while the live task works: the same task finished earlier is walked through, said as such; then back to the live one", () => {
    const EARLIER = "Симо, същата задача, пусната по-рано, е готова. Ето, виж.";
    // whatever the live task does meanwhile, the earlier one is said as earlier — and the numbers that follow are its own
    for (const live of [job("planning"), job("running"), job("parked"), job("failed"), data().live]) expect(line("ready", data({ live }))).toBe(EARLIER);
    const working = data({ live: job("running") });
    expect(resultOf(working)).toEqual({ from: "done", facts: DONE });
    expect(line("change", working)).toBe("Това е промяната — кодът, който агентът написа.");
    expect(line("verdict", working)).toBe("Мина, с бележка: 8 от 10 проверки.");
    expect(line("why", working)).toBe("Ето защо. Нарочно счупен ред — а тестовете не забелязаха.");
    // nothing is asked on the earlier task: the merge is named as a person's button, not asked for
    expect(line("remains", working)).toBe("Остава кодът да влезе в папката ти. Този бутон натиска само човек.");
    // the choice made at the first step of the walk-through stays, even if the live task is sealed under her words
    const sealedMeanwhile = data({ live: finished().live, own: OWN, walked: "done" });
    expect(line("ready", sealedMeanwhile)).toBe(EARLIER);
    expect(line("verdict", sealedMeanwhile)).toBe("Мина, с бележка: 8 от 10 проверки.");
    expect(tourSay(step("why"), sealedMeanwhile)).not.toBeNull();
    // back on the live run: sealed — she says so and gives its own verdict, with its own numbers
    expect(TOUR_LIVE_READY).toBe("Симо, нашата е готова.");
    expect(line("live-verdict", sealedMeanwhile)).toBe("Проверено: минаха 10 от 10 проверки.");
    // not sealed (or its result could not be read): no verdict is said for it
    expect(tourSay(step("live-verdict"), data({ live: job("running"), walked: "done" }))).toBeNull();
    expect(tourSay(step("live-verdict"), data({ live: finished().live, own: null, walked: "done" }))).toBeNull();
    // how it stands otherwise, said on its own screen
    expect(sayText(runEndSay("running")!)).toBe("Още работи. Ще я видим след въпросите.");
    expect(sayText(runEndSay("none")!)).toBe("Не е пусната.");
    expect(sayText(runEndSay("parked")!)).toBe("Спря с въпрос към теб.");
    expect(sayText(runEndSay("failed")!)).toBe("Този път спря без резултат.");
    expect(runEndSay("sealed")).toBeNull();
    // no earlier task either: the walk-through has no line (its steps are skipped) and she hands over
    const bare = data({ live: job("running"), done: null });
    expect(resultOf(bare)).toBeNull();
    for (const id of ["ready", "change", "verdict", "why", "rule", "remains"]) expect(tourSay(step(id), bare), id).toBeNull();
    for (const id of ["ready", "change", "verdict", "why", "rule", "remains"]) expect(tourSay(step(id), data({ walked: null })), id).toBeNull();
    expect(line("end", bare)).toBe("Симо, сега си ти. Продължи — аз отивам да работя.");
    // a sealed live task whose result could not be read is not replaced by another task's numbers
    expect(resultOf(data({ live: finished().live, own: null }))).toBeNull();
  });

  it("no analogies and no jargon left unexplained: the lines name only what is on the screen", () => {
    const all = [...tourLinesAhead(data()), ...tourLinesAhead(finished()), TOUR_HELLO, TOUR_ASK].join(" ");
    for (const w of ["харнес", "оракул", "пясъчник", "мутаци", "изпит", "все едно", "представете си", "сякаш", "докладвам", "единиц", "контейнер"]) expect(all.toLowerCase(), w).not.toContain(w);
    expect(all.toLowerCase()).not.toMatch(/(^|\s)като\s/);
    // "test" is said only after it has been explained (the exam's point), never before
    const order = TOUR.map((s) => tourLine(s, data()));
    const first = order.findIndex((l) => /тест/i.test(l));
    expect(TOUR[first]?.id).toBe("exam-point");
    expect(order[first]).toContain("малка програма");
  });

  it("every line she may say is short and made ahead in the stage's one voice", () => {
    const all = [
      ...tourLinesAhead(data()),
      ...tourLinesAhead(data({ held: true, done: null })),
      ...tourLinesAhead(finished({ own: { verdict: "FAILED", noted: false, passed: 7, of: 10, why: "stage.proof.why.D11.not_run" } })),
      ...tourLinesAhead(data({ live: { criteria: 1, tests: 1, job: null } })),
    ];
    expect(TOUR_LINE_WORDS).toBe(14);
    for (const l of [...all, TOUR_HELLO]) expect(wordsOf(l), l).toBeLessThanOrEqual(TOUR_LINE_WORDS);
    // before any task is read: the greeting, the pages and the lines around Simo's task
    expect([...TOUR_FIRST_LINES].slice(0, 5)).toEqual([TOUR_HELLO, TOUR_GO_AHEAD, line("page-home"), line("page-research"), line("page-projects")]);
    for (const l of [TOUR_ASK, TOUR_HEARD, TOUR_TYPED, TOUR_STARTED, line("page-tasks")]) expect(TOUR_FIRST_LINES).toContain(l);
    // with the live task not started yet, everything she may need until the result is there
    const idle = tourLinesAhead(data());
    for (const l of [
      ...TOUR_FIRST_LINES, line("interview"), line("spec"), line("exam-point"), line("exam-red"),
      line("launch"), line("launch", data({ held: true })), "Добре, пускам.", "Тази задача вече е пусната.",
      "Докато работи — друга задача, от по-рано. Там агентът каза, че е готов.", "Harnova я провери сама: провал.", "Ето защо. Един тестов файл изобщо не е пуснат.",
      "Агентът първо разделя работата на части.", "Сега пише кода, част по част — отделно от твоя проект.", "Агентът казва, че е готов. Harnova сама проверява кода му — със скритите тестове.",
      "Симо, готово е. Ето, виж.", "Тази задача е свършена по-рано. Ето, виж.",
      "Още работи. Ще я видим след въпросите.", "Не е пусната.", "Спря с въпрос към теб.", "Този път спря без резултат.",
      "Симо, същата задача, пусната по-рано, е готова. Ето, виж.", "Симо, нашата е готова.", "Остава кодът да влезе в папката ти. Този бутон натиска само човек.",
      "Това е промяната — кодът, който агентът написа.", "Мина, с бележка: 8 от 10 проверки.", "Ето защо. Нарочно счупен ред — а тестовете не забелязаха.",
      line("rule", finished()), line("remains", finished()), line("end"),
    ]) expect(idle, l).toContain(l);
    expect(tourLinesAhead(data({ caught: null }))).not.toContain("Докато работи — друга задача, от по-рано. Там агентът каза, че е готов.");
    // without an earlier task there is nothing to show in its place, and no line for it
    expect(tourLinesAhead(data({ done: null }))).not.toContain("Симо, същата задача, пусната по-рано, е готова. Ето, виж.");
    // once the live task is sealed, its own numbers — also when the earlier task was the one walked through
    expect(tourLinesAhead(finished())).toContain("Проверено: минаха 10 от 10 проверки.");
    expect(tourLinesAhead(finished({ walked: "done" }))).toContain("Проверено: минаха 10 от 10 проверки.");
    expect(all.every((l) => l.trim() !== "")).toBe(true);
    // a dash or a quote mark is not a word
    expect(wordsOf("Провал. Нарочно счупен ред — а тестовете не забелязаха.")).toBe(8);
  });

  it("every step has a hard budget; only the wait for the real agent is long", () => {
    for (const s of TOUR) expect(tourBudgetMs(s), s.id).toBeGreaterThanOrEqual(8000);
    // a page is a glance
    for (const s of TOUR.filter((x) => x.id.startsWith("page-"))) expect(tourBudgetMs(s), s.id).toBeLessThanOrEqual(10_000);
    // the steps that wait for Simo (his task, his press on the approval, a moment for the merge) and the short look
    // back at the live run
    expect(TOUR.filter((s) => tourBudgetMs(s) > 14_000).map((s) => s.id)).toEqual(["ask", "launch", "remains", "run-on"]);
    // even when every step runs out, her whole part has an end; nothing in it waits for the agent longer than RUN_BACK_MS
    expect(TOUR.reduce((n, s) => n + tourBudgetMs(s), 0)).toBeLessThanOrEqual(380_000);
  });

  it("the stage prompt: she speaks only a cue's words and never announces that she is silent or listening", () => {
    expect(STAGE_PROMPT).toContain("[СЦЕНА] Кажи:");
    expect(STAGE_PROMPT).toContain("дословно");
    expect(STAGE_PROMPT).toMatch(/празен/);
    for (const w of ["мълчиш", "Мълча", "слушаш", "чакаш следващата"]) expect(STAGE_PROMPT, w).not.toContain(w);
    expect(STAGE_PROMPT).not.toContain("С удоволствие");
    expect(STAGE_PROMPT).not.toContain("Пускам я");
  });

  it("the outline moves with the line: each module of a step gets its share of the time the line takes to say", () => {
    // two modules over one line (the project's description, then its rules)
    const projects = hopMs(line("page-projects"), 2);
    expect(projects).toBeGreaterThanOrEqual(1800);
    expect(projects).toBeLessThanOrEqual(2400);
    // never a flicker, never a stall — and a step's modules always fit its budget
    expect(hopMs("Да.", 4)).toBe(900);
    expect(hopMs(line("exam-red"), 1)).toBe(2400);
    for (const s of TOUR) expect(hopMs(tourLine(s, finished()), s.focus.length) * s.focus.length, s.id).toBeLessThan(tourBudgetMs(s) / 2);
  });

  it("the facts of a finished task come from its checks: those that ran, those that passed, the first that did not", () => {
    const rows = [{ status: "pass" as const, why: null }, { status: "unknown" as const, why: "stage.proof.why.D11.survived" as const }, { status: "fail" as const, why: "stage.proof.why.D2.not_run" as const }];
    expect(verdictFacts({ verdict: "FAILED", noted: false, rows, checks: { pass: 1, of: 4 } })).toEqual({ verdict: "FAILED", noted: false, passed: 1, of: 4, why: "stage.proof.why.D2.not_run" });
    expect(verdictFacts({ verdict: "UNKNOWN", noted: true, rows: rows.slice(0, 2), checks: { pass: 1, of: 2 } })?.why).toBe("stage.proof.why.D11.survived");
    expect(verdictFacts({ verdict: "VERIFIED", noted: false, rows: [{ status: "pass", why: null }], checks: { pass: 1, of: 1 } })).toEqual({ verdict: "VERIFIED", noted: false, passed: 1, of: 1, why: null });
    expect(verdictFacts(null)).toBeNull();
  });

  it("the reminder only Simo needs: the task to say, in the catalog", () => {
    expect(translate("bg", "stage.sayTask", { task: "X" })).toBe("Кажи: „X“ · T я пише");
  });
});
