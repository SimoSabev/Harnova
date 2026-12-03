import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { E2E_DB } from "../playwright.config";
import { RUN_MORE_MS, RUN_QUIET_MS, TOUR, TOUR_ASK, TOUR_GO_AHEAD, TOUR_HEARD, TOUR_HELLO, TOUR_LINE_WORDS, TOUR_LIVE_READY, TOUR_STARTED, TOUR_TYPED, tourBudgetMs, wordsOf } from "../src/lib/stage-tour";
import { notStageLines } from "../src/lib/stage-gate";
import { advanceJob, stageProofs, stageTemplate } from "./stage-fixture";

// D-820 → D-868 → D-869: the whole stage tour in a real browser with the silent test Nova (?nova=fake — mode events with
// realistic durations and a dry playback buffer mid-line, no sound, no ElevenLabs). Every line is the stage's own, in one
// voice; the live agent only listens — what she says by herself is never heard and never shown. No line is cut off,
// nothing is drawn over the app but the outline, the badge, the cursor and the clock, the page is never zoomed more than
// a little, and no step can hold the tour: each has a hard budget.
// MANDAT_STAGE_SHOTS=<dir> snaps every step and every hop; MANDAT_STAGE_VIEWPORT=1920x1080 sets the screen.
//
// D-870 (Simo 3.12.2026: "it is good, but you cannot understand how one task works"): a quick pass through every page,
// one line each; then one task run by her — she takes it from "Simo", sends it, shows that Harnova asks first, opens the
// same task prepared earlier, explains its criteria and tests, asks Simo to approve the start (his press, never hers:
// the test clicks it as a person would). After the rehearsal with a real run (Simo: "far too long a wait"): no dead
// waiting — right after the start one line about the agent, then the task the check caught, then the walk through the
// same task finished earlier (said as such), then back to the live run: sealed — "ours is done" and its verdict; else
// its new states, 10 s of silence at most, "still working". There is no worker in the e2e: the job Simo's press really
// starts is moved on by the test as a worker would move it (e2e/stage-fixture.ts advanceJob).
interface Line { text: string; sent: number; start: number | null; end: number | null; loud: boolean; via: "live" | "ready"; own: boolean }
interface Log {
  shows: string[];
  stray: string[];
  fake: { lines: Line[]; cut: unknown[]; muted: boolean; ended: boolean; activity: number; volume: number };
  steps: { id: string; path: string; mark: string | null; at: number; ms?: number }[];
  approved: number;
  byPerson: number;
  done: boolean;
  wokeAt: number;
  spokenEnd: number;
}
const readLog = (page: Page) => page.evaluate(() => (window as unknown as { __harnovaStage?: Log }).__harnovaStage ?? null);
const VP = /^(\d+)x(\d+)$/.exec(process.env.MANDAT_STAGE_VIEWPORT ?? "");
test.use({ viewport: VP ? { width: Number(VP[1]), height: Number(VP[2]) } : { width: 1440, height: 900 } });
test.describe.configure({ mode: "serial" });

const LAUNCH = "Кода пише агент — друг изкуствен интелект. Тестовете той не вижда. Симо, одобри и пускам.";
const PAGES = [
  "Начало: какво чака твоето решение и какво работи сега.",
  "Проучване: задаваш въпрос, Harnova търси и пази източниците.",
  "Проекти: всеки има описание и правила, по които работят агентите.",
  "Памет: какво помни Harnova за теб и за проектите ти.",
  "Настройки: акаунтите, моделите и инструментите на агентите.",
  "И задачите: тук даваш работа и следиш как върви.",
];
const TASK = [
  "Harnova не започва веднага. Първо пита, докато целта стане ясна.",
  "На въпросите отговорихме по-рано. Ето същата задача: два критерия — какво трябва да работи.",
  "За всеки критерий има тест — малка програма, която го проверява сама.",
  "Harnova написа тестовете преди работата. Сега са червени — работата още я няма.",
];
const RUN = ["Агентът първо разделя работата на части.", "Сега пише кода, част по част — отделно от твоя проект.", "Агентът казва, че е готов. Harnova сама проверява кода му — със скритите тестове."];
/** a state that lasts gets one more line (what the job's card says of it) */
const MORE = ["Още пише. Всяка част се проверява с тестовете, щом е готова.", "Сега Harnova пуска всички тестове върху цялата работа."];
/** the caught task of the fixture, shown while the agent works: a test file that was never run */
const CAUGHT = ["Докато работи — друга задача, от по-рано. Там агентът каза, че е готов.", "Harnova я провери сама: провал.", "Ето защо. Един тестов файл изобщо не е пуснат."];
const READY = "Симо, готово е. Ето, виж.";
const CHANGE = "Това е промяната — кодът, който агентът написа.";
const RULE = "Присъдата идва от тези проверки, а не от думите на агента.";
const REMAINS = "Остава кодът да влезе в папката ти. Този бутон натискаш ти, Симо.";
const END = "Симо, сега си ти. Продължи — аз отивам да работя.";
const REMAINS_SHOWN = "Остава кодът да влезе в папката ти. Този бутон натиска само човек.";
const EARLIER = "Симо, същата задача, пусната по-рано, е готова. Ето, виж.";
const STILL = "Още работи. Ще я видим след въпросите.";
/** the walk through the finished copy of the fixture: "Passed, with a note" — eight of its ten checks, one changed line
 * no test checks; its merge is named, not asked for */
const EARLIER_RESULT = [EARLIER, CHANGE, "Мина, с бележка: 8 от 10 проверки.", "Ето защо. Нарочно счупен ред — а тестовете не забелязаха.", RULE, REMAINS_SHOWN];
/** what the test Nova says by herself when she re-engages (lib/stage-fake-nova.ts FAKE_STRAY) */
const STRAY = "Мълча и слушам.";
/** every line the stage may say with the fixture's tasks (anything else heard aloud is a failure of the demo's rule) */
const STAGE_LINES = [
  TOUR_HELLO, TOUR_GO_AHEAD, ...PAGES, TOUR_ASK, TOUR_HEARD, TOUR_TYPED, ...TASK, LAUNCH, TOUR_STARTED, ...RUN, ...CAUGHT,
  READY, CHANGE, "Проверено: минаха 9 от 10 проверки.", RULE, REMAINS, END,
  TOUR_LIVE_READY, STILL, "Не е пусната.", ...EARLIER_RESULT, ...MORE,
];
/** the lines that could be heard, in order (the live agent's own words with her sound off are not among them) */
const aloud = (log: Log): Line[] => log.fake.lines.filter((l) => l.loud);
/** D-869: nothing was heard aloud but the tour's lines, and what the agent said by herself was never on the screen */
function onlyStageLines(log: Log, seenStray: boolean): void {
  expect(notStageLines(log.fake.lines, STAGE_LINES)).toEqual([]);
  expect(log.fake.lines.filter((l) => l.own && l.loud).map((l) => l.text)).toEqual([]);
  expect(seenStray, "her own words on the screen").toBe(false);
  // at the end nothing of hers can be heard and she hears nothing
  expect(log.fake.volume).toBe(0);
  expect(log.fake.muted).toBe(true);
}
const OVERLAYS = "[data-stage-card], [data-stage-kicker], [data-stage-proof]";
const BUDGET = new Map(TOUR.map((s) => [s.id, tourBudgetMs(s)]));
/** the steps of a run whose live task is sealed once she is back on it: every step of the tour */
const LIVE_STEPS = TOUR.map((s) => s.id);
let proofs: { caught: string; done: string };

test.beforeAll(async () => {
  // the finished task first: "Prepare" takes the newest unused conversation as the live one
  proofs = await stageProofs(E2E_DB);
  await stageTemplate(E2E_DB);
});

async function arm(page: Page, settings: Record<string, unknown>) {
  await page.addInitScript(() => {
    const w = window as unknown as { __presenting: boolean[] };
    w.__presenting = [];
    window.addEventListener("harnova:presenting", (e) => w.__presenting.push((e as CustomEvent<boolean>).detail));
  });
  await page.addInitScript((s) => window.localStorage.setItem("harnova.stage", JSON.stringify(s)), { live: "", done: "", caught: "", task: "", project: "", template: "", autoArm: false, ...settings });
  await page.goto("/home?stage=1&nova=fake");
  const panel = page.getByRole("region", { name: "Stage" });
  // prepared and checked: a live task that nothing has started
  await expect(panel.getByText("Ready.")).toBeVisible({ timeout: 20_000 });
  // the seeded one, or (after the first test started it) Prepare's fresh copy of the template (D-816)
  await expect(panel.getByLabel(/^Live task/)).toHaveValue(/^c_[a-z0-9]+$/);
  // D-870: Simo's reminder — the task he says aloud stands in the panel
  await expect(panel.getByText("Направи малък онлайн магазин: продукти, търсене и количка с обща сума")).toBeVisible();
  await panel.getByRole("button", { name: "Arm", exact: true }).click();
  await expect(page.getByRole("button", { name: "Wake Nova now" })).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
}

/** the camera's scale on the page now (1: none) and whether anything made-for-stage covers the app */
const look = (page: Page) => page.evaluate(({ sel, stray }) => {
  const m = document.querySelector<HTMLElement>("main");
  const t = m ? new DOMMatrixReadOnly(getComputedStyle(m).transform) : null;
  return { scale: t ? t.a : 1, overlays: document.querySelectorAll(sel).length, stray: document.body.innerText.includes(stray), hint: document.body.innerText.includes("Say: \"Направи малък онлайн магазин") };
}, { sel: OVERLAYS, stray: STRAY.replace(".", "") });

/** follow the tour until it is done; snap each step and hop for a person to look at; the closest the camera came */
async function follow(page: Page, o: { until: number; onLog?: (l: Log) => Promise<void> }): Promise<{ log: Log; zoom: number; overlays: number; stray: boolean; hint: boolean }> {
  const shots = process.env.MANDAT_STAGE_SHOTS;
  let steps = 0;
  let marks = 0;
  let zoom = 1;
  let overlays = 0;
  let stray = false;
  let hint = false;
  for (;;) {
    const l = await readLog(page);
    if (l?.done || Date.now() > o.until) break;
    if (l && o.onLog) await o.onLog(l);
    const seen = await look(page);
    zoom = Math.max(zoom, seen.scale);
    overlays = Math.max(overlays, seen.overlays);
    stray ||= seen.stray;
    hint ||= seen.hint;
    if (shots && l && l.steps.length > steps) {
      steps = l.steps.length;
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${shots}/${String(steps).padStart(2, "0")}-${l.steps[steps - 1]!.id}.png` });
    }
    const special = l?.shows.filter((s) => s.startsWith("hop:") || s.startsWith("run:") || s === "questions" || s === "clock") ?? [];
    if (shots && special.length > marks) {
      marks = special.length;
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${shots}/${String(steps).padStart(2, "0")}b-${special.at(-1)!.replace(/[^a-zA-Z0-9.]+/g, "-")}.png` });
    }
    await page.waitForTimeout(150);
  }
  if (shots) await page.screenshot({ path: `${shots}/99-end.png` });
  return { log: (await readLog(page)) as Log, zoom, overlays, stray, hint };
}

/** no line was cut off; each started only after the one before it ended; the silences over `ms` — but those after a
 * line of `but`: her waits for the agent's real work and for Simo's press */
function order(lines: Line[], ms: number, but: readonly string[] = []): string[] {
  const gaps: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    expect(lines[i]!.start, lines[i]!.text).not.toBeNull();
    expect(lines[i]!.sent, `"${lines[i]!.text}" after "${lines[i - 1]!.text}"`).toBeGreaterThanOrEqual(lines[i - 1]!.end ?? Number.POSITIVE_INFINITY);
    const gap = lines[i]!.start! - lines[i - 1]!.end!;
    if (gap > ms && !but.includes(lines[i - 1]!.text)) gaps.push(`${gap} ms before "${lines[i]!.text}"`);
  }
  return gaps;
}
/** her waits: for Simo's press on the approval, and — back on the live run after the walk-through — for its states */
const WAITS = [LAUNCH, REMAINS_SHOWN, ...RUN, ...MORE];
/** her wait for the agent's own work: the step back on the live run */
const runMs = (log: Log): number => log.steps.filter((s) => s.id === "run-on").reduce((n, s) => n + (s.ms ?? 0), 0);

/** what a run took, step by step, for the report (her part with and without the agent's own time) */
function timing(name: string, log: Log): void {
  const part = log.spokenEnd - log.wokeAt;
  const run = runMs(log);
  console.log(`${name}: Nova's part ${(part / 1000).toFixed(1)} s (${((part - run) / 1000).toFixed(1)} s without the agent's work), ${aloud(log).length} lines aloud, ${log.stray.length} of her own unheard · ${log.steps.map((s) => `${s.id} ${((s.ms ?? 0) / 1000).toFixed(1)}`).join(" · ")}`);
}

async function clean(page: Page) {
  await expect(page.locator("[data-stage-spot]")).toHaveCount(0, { timeout: 1000 });
  await expect(page.locator(`${OVERLAYS}, [data-stage-cursor], [data-stage-clock], [data-stage-badge]`)).toHaveCount(0);
  expect(await page.locator("main").evaluate((m) => (m as HTMLElement).style.transform)).toBe("");
}

const where = (page: Page): string => {
  const u = new URL(page.url());
  return `${u.pathname}${u.search}`;
};
const liveOf = (log: Log): string => log.steps.find((s) => s.id === "spec")!.path.replace("/?chat=", "");
/** Simo's part at the approval: once she has asked him, a real (trusted) click on "Approve and start" — the stage never
 * presses it */
function simo(page: Page): (l: Log) => Promise<void> {
  let pressed = false;
  return async (l) => {
    if (pressed || !l.fake.lines.some((x) => x.text === LAUNCH && x.end !== null)) return;
    pressed = true;
    const box = await page.locator("[data-stage='oracle-start']").first().boundingBox();
    if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
}
/** the worker's part, by hand: the agent writes while she shows the caught task; each later state comes a moment after
 * she has named the one before it — so back on the live run she finds it writing, then checking, then sealed */
function worker(): (l: Log) => Promise<void> {
  const did = new Set<string>();
  return async (l) => {
    const moves: [boolean, "running" | "converging" | "sealed"][] = [
      [l.steps.some((s) => s.id === "caught"), "running"],
      [l.shows.includes("run:running"), "converging"],
      [l.shows.includes("run:converging"), "sealed"],
    ];
    for (const [seen, to] of moves) {
      if (did.has(to) || !seen) continue;
      did.add(to);
      await advanceJob(E2E_DB, liveOf(l), to);
    }
  };
}

// D-882: her bubble never covers the merge bar's button while she names it (true = it does)
const bubbleOverMerge = async (page: Page): Promise<boolean | null> => {
  const b = await page.locator("[data-stage='job-approve'] button").last().boundingBox();
  const d = await page.locator(".nova-dock").boundingBox();
  if (!b || !d) return null;
  return d.x < b.x + b.width && d.x + d.width > b.x && d.y < b.y + b.height && d.y + d.height > b.y;
};

test("the whole tour: every page in a line, the task from Simo's voice, his press approves the start; the caught task and the earlier result while the agent works; back on the live run its states, its seal and its verdict; the hand-over — and nothing heard but its lines", async ({ page }) => {
  test.setTimeout(300_000);
  await arm(page, { done: proofs.done, caught: proofs.caught });
  // the clicker wakes her (→ / PageDown)
  await page.keyboard.press("PageDown");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.presenting ?? null), { timeout: 5000 }).toBe("1");
  const work = worker();
  const approve = simo(page);
  let over: boolean | null | undefined;
  let hintLeft: number | null = null;
  const { log, zoom, overlays, stray, hint } = await follow(page, {
    until: Date.now() + 260_000,
    onLog: async (l) => {
      await approve(l);
      await work(l);
      // D-882: while she says "this button is pressed by a person", her bubble is not on the button
      if (over === undefined && l.fake.lines.some((x) => x.text === REMAINS_SHOWN && x.start !== null)) {
        over = null;
        await page.waitForTimeout(600);
        over = await bubbleOverMerge(page);
        // …and the stage's own hint line stays in the bottom left corner (it is drawn inside her dock)
        hintLeft = (await page.getByText("On stage · Esc ends").boundingBox())?.x ?? null;
      }
    },
  });
  expect(log.done).toBe(true);
  expect(over, "her bubble over the merge button").toBe(false);
  expect(hintLeft, "the stage's hint line, from the left edge").toBeLessThan(40);
  timing("whole tour", log);
  const lines = aloud(log);
  // D-869: nothing but the tour's lines was heard — the live agent answered Simo by herself twice, unheard and unseen
  onlyStageLines(log, stray);
  expect(log.stray).toEqual([TOUR_GO_AHEAD, TOUR_HEARD]);
  expect(lines.every((l) => l.via === "ready")).toBe(true);
  // the stage kept telling ElevenLabs the person is there, so she never re-engaged in a silence
  expect(log.fake.activity).toBeGreaterThan(10);

  // no dead time after the clap: her short greeting starts at once
  expect(lines[0]!.text).toBe(TOUR_HELLO);
  expect(lines[0]!.start! - log.wokeAt).toBeLessThanOrEqual(2000);
  // no line was cut off; never a silence over 3 s but her waits for the agent and for Simo
  expect(log.fake.cut).toEqual([]);
  expect(order(lines, 3000, WAITS)).toEqual([]);
  for (const l of lines) expect(wordsOf(l.text), l.text).toBeLessThanOrEqual(TOUR_LINE_WORDS);
  // the story, word for word: the pages, the task, her run as the job really moved, its own result, the hand-over
  expect(lines.map((l) => l.text)).toEqual([
    TOUR_HELLO, TOUR_GO_AHEAD, ...PAGES, TOUR_ASK, TOUR_HEARD, ...TASK, LAUNCH, TOUR_STARTED, RUN[0], ...CAUGHT, ...EARLIER_RESULT,
    RUN[1], RUN[2], TOUR_LIVE_READY, "Проверено: минаха 9 от 10 проверки.", END,
  ]);
  // no dead waiting: from her line about the started agent to the caught task there is no pause to speak of
  const gapAfter = (text: string): number => lines[lines.findIndex((l) => l.text === text) + 1]!.start! - lines.find((l) => l.text === text)!.end!;
  expect(gapAfter(RUN[0]!)).toBeLessThanOrEqual(3000);
  // back on the live run she was never silent for longer than her limit
  for (const t of [REMAINS_SHOWN, RUN[1]!, RUN[2]!]) expect(gapAfter(t), t).toBeLessThanOrEqual(RUN_QUIET_MS + 3000);
  // "starting it" was said only after Simo's press had really started the job
  expect(lines.find((l) => l.text === TOUR_STARTED)!.sent).toBeGreaterThan(log.steps.find((s) => s.id === "launch")!.at);
  // without the agent's own time, her part is short
  expect(log.spokenEnd - log.wokeAt - runMs(log)).toBeLessThanOrEqual(170_000);

  // every step on a real screen with its module outlined, in order (nothing failed in this result: no "why")
  expect(log.steps.map((s) => s.id)).toEqual(LIVE_STEPS);
  const at = (id: string) => log.steps.find((s) => s.id === id)!;
  expect(at("page-home").path).toBe("/home");
  expect(at("page-research").path).toBe("/research");
  expect(at("page-projects").path).toMatch(/^\/harness\?repo=[0-9a-f-]{36}$/);
  expect(at("page-memory").path).toBe("/memory");
  expect(at("page-settings").path).toBe("/settings");
  expect(at("page-tasks").path).toMatch(/^\/\?repo=[0-9a-f-]{36}&agent=claude$/);
  expect(at("ask").path).toBe(at("page-tasks").path);
  expect(at("interview").path).toMatch(/^\/\?chat=c_/);
  expect(at("interview").path).not.toBe(at("spec").path);
  expect(at("spec").path).toMatch(/^\/\?chat=c_stage/);
  // the live task on its own page, before and after the walk-through — and the hand-over stays there
  for (const id of ["launch", "run", "run-on", "live-verdict", "end"]) expect(at(id).path, id).toBe(at("spec").path);
  // the caught task on its own page, with the check that failed outlined
  for (const id of ["caught", "caught-verdict", "caught-why"]) expect(at(id).path, id).toMatch(/^\/\?chat=c_caught/);
  expect(at("caught-why").mark).toBe("check-bad|job-question|checks|gates");
  // the walk-through is the same task finished earlier, on its own page
  for (const id of ["ready", "change", "verdict", "why", "rule", "remains"]) expect(at(id).path, id).toMatch(/^\/\?chat=c_done/);
  expect(at("why").mark).toBe("check-bad");
  for (const s of log.steps) expect(s.mark, `${s.id} outlined`).not.toBeNull();
  expect(at("page-research").mark).toBe("research|research-form|css:main");
  expect(at("page-settings").mark).toBe("settings-hub|css:main");
  expect(at("exam-point").mark).toBe("oracle-point|oracle-red|oracle");
  expect(at("change").mark).toBe("diff");
  expect(at("verdict").mark).toBe("checks|gates");
  expect(at("remains").mark).toBe("job-approve");
  const shows = log.shows;
  expect(shows).toContain("hop:project-rules");
  // no step held the tour: each inside its budget, none ran out, nothing left unsaid
  for (const s of log.steps) expect(s.ms, `${s.id} took`).toBeLessThanOrEqual(BUDGET.get(s.id)!);
  expect(shows.filter((s) => /^(budget|skip|line|nav):/.test(s))).toEqual([]);
  // the task came from Simo's voice and was typed and sent; the microphone was open only for his two answers (the
  // go-ahead and the task), each time closed again before the next line; his reminder stood on the screen meanwhile
  expect(shows).toContain("task:voice");
  expect(shows.filter((s) => s === "mic:open" || s === "mic:closed")).toEqual(["mic:open", "mic:closed", "mic:open", "mic:closed"]);
  expect(hint).toBe(true);
  // the start was Simo's own press (the stage never approves); she followed the job's three real states to the seal
  expect(shows.filter((s) => s.startsWith("start:"))).toEqual(["start:person"]);
  expect(shows.filter((s) => s.startsWith("run:"))).toEqual(["run:planning", "run:running", "run:converging", "run:sealed"]);
  // the merge of the earlier task was only named: nothing was asked there and nobody pressed it; the stage pressed the
  // send, nothing else
  expect(shows.filter((s) => s === "click").length).toBe(1);
  expect(shows.filter((s) => s.startsWith("approve:"))).toEqual(["approve:shown"]);
  expect(log.byPerson).toBe(1);
  // the badge: PREPARED on the task made before the show, LIVE on the pages and once the agent runs; the agent's real time
  expect(shows).toContain("badge:live");
  expect(shows).toContain("badge:prepared");
  expect(shows).toContain("clock");
  // no slideshow: no card, no big word, no made-for-stage view, no slate — and only a slight zoom
  expect(shows.filter((s) => /^(idea|kicker|proof|stamp|light):/.test(s) || s === "slate")).toEqual([]);
  expect(overlays).toBe(0);
  expect(zoom).toBeGreaterThan(1);
  expect(zoom).toBeLessThanOrEqual(1.045);

  // at the end the app is as it is — the live task with its result; Nova stays connected, silent and deaf (D-869); Esc ends her
  await clean(page);
  expect(where(page)).toBe(at("spec").path);
  expect(await page.evaluate(() => document.documentElement.dataset.presenting ?? null)).toBe("1");
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.presenting ?? null), { timeout: 2000 }).toBeNull();
  expect(await page.evaluate(() => (window as unknown as { __presenting: boolean[] }).__presenting)).toEqual([true, false]);
  expect(((await readLog(page)) as Log).fake.ended).toBe(true);
});

test("a quiet Simo and a job that does not finish: T types the task; back on the live run she is silent for her limit at most, says it still works and hands over", async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    (window as unknown as { __harnovaFakeSimoQuiet: boolean }).__harnovaFakeSimoQuiet = true;
  });
  // the copy is named: after the whole tour above, Prepare by itself would take that run's own finished task (D-844)
  await arm(page, { done: proofs.done, caught: proofs.caught });
  // ⌥⌘N in the desktop app sends this event
  await page.evaluate(() => window.dispatchEvent(new Event("harnova:stage-wake")));
  let typed = false;
  const approve = simo(page);
  const { log, stray } = await follow(page, {
    until: Date.now() + 260_000,
    onLog: async (l) => {
      await approve(l);
      // the second time the microphone opens it is for the task
      if (!typed && l.shows.filter((x) => x === "mic:open").length >= 2) {
        typed = true;
        await page.keyboard.press("t");
      }
    },
  });
  expect(log.done).toBe(true);
  timing("quiet Simo", log);
  onlyStageLines(log, stray);
  const said = aloud(log).map((x) => x.text);
  expect(log.shows).toContain("task:typed");
  expect(said).toContain(TOUR_TYPED);
  // Simo approved it; the job was started and never moves (no worker). She did not wait on its screen: the caught
  // task, the earlier result — and back on it, still splitting the work, she says so and hands over
  expect(log.shows).toContain("start:person");
  expect(log.shows.filter((s) => s.startsWith("run:"))).toEqual(["run:planning", "run:late"]);
  expect(said.slice(said.indexOf(LAUNCH))).toEqual([LAUNCH, TOUR_STARTED, RUN[0], ...CAUGHT, ...EARLIER_RESULT, STILL, END]);
  const at = (id: string) => log.steps.find((s) => s.id === id)!;
  for (const id of ["run", "run-on", "end"]) expect(at(id).path, id).toBe(at("spec").path);
  for (const id of ["ready", "change", "verdict", "why", "rule", "remains"]) expect(at(id).path, id).toMatch(/^\/\?chat=c_done/);
  expect(at("why").mark).toBe("check-bad");
  // no verdict is said for a task that is not sealed
  expect(log.steps.map((s) => s.id)).toEqual(TOUR.map((s) => s.id).filter((id) => id !== "live-verdict"));
  expect(log.shows.filter((s) => /^(budget|skip|line|nav):/.test(s))).toEqual(["skip:live-verdict"]);
  // nobody pressed anything but the approval of the start
  expect(log.shows.filter((s) => s.startsWith("approve:"))).toEqual(["approve:shown"]);
  expect(log.byPerson).toBe(1);
  expect(log.shows.filter((s) => s === "click").length).toBe(1);
  // her silence on the live screen: the limit, not more (and the line after it)
  const lines = aloud(log);
  const still = lines.find((l) => l.text === STILL)!;
  const before = lines[lines.indexOf(still) - 1]!;
  expect(still.start! - before.end!).toBeLessThanOrEqual(RUN_QUIET_MS + 4000);
  expect(at("run-on").ms).toBeLessThanOrEqual(RUN_QUIET_MS + 8000);
  expect(log.fake.cut).toEqual([]);
  expect(order(lines, 3000, WAITS)).toEqual([]);
  for (const s of log.steps) expect(s.ms, `${s.id} took`).toBeLessThanOrEqual(BUDGET.get(s.id)!);
  await page.keyboard.press("Escape");
  await clean(page);
  expect(await page.evaluate(() => document.documentElement.dataset.presenting ?? null)).toBeNull();
  const after = (await readLog(page)) as Log;
  expect(after.fake.ended).toBe(true);
  const n = after.fake.lines.length;
  await page.waitForTimeout(3000);
  expect(((await readLog(page)) as Log).fake.lines.length).toBe(n);
});

test("a live task that is sealed before the walk-through begins: its own result is the one she walks through, she asks Simo for the merge and never presses it", async ({ page }) => {
  test.setTimeout(300_000);
  await arm(page, { done: proofs.done, caught: proofs.caught });
  await page.keyboard.press("PageDown");
  const approve = simo(page);
  let sealedNow = false;
  let merged = false;
  let overMerge: boolean | null = null;
  const { log, stray } = await follow(page, {
    until: Date.now() + 260_000,
    onLog: async (l) => {
      await approve(l);
      // a very fast agent: the job is sealed while she says her first line about it
      if (!sealedNow && l.shows.includes("run:planning")) {
        sealedNow = true;
        await advanceJob(E2E_DB, liveOf(l), "sealed");
      }
      // Simo presses the merge bar's button when she asks him to (a real, trusted click)
      if (merged || !l.fake.lines.some((x) => x.text === REMAINS && x.end !== null)) return;
      merged = true;
      overMerge = await bubbleOverMerge(page);
      const box = await page.locator("[data-stage='job-approve'] button").last().boundingBox();
      if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    },
  });
  expect(log.done).toBe(true);
  timing("sealed at once", log);
  onlyStageLines(log, stray);
  const said = aloud(log).map((x) => x.text);
  // the caught task is not shown beside a task that no longer works; the earlier copy is not needed
  expect(said.slice(said.indexOf(LAUNCH))).toEqual([LAUNCH, TOUR_STARTED, RUN[0], READY, CHANGE, "Проверено: минаха 9 от 10 проверки.", RULE, REMAINS, END]);
  const at = (id: string) => log.steps.find((s) => s.id === id)!;
  for (const id of ["ready", "change", "verdict", "rule", "remains", "end"]) expect(at(id).path, id).toBe(at("spec").path);
  expect(log.steps.map((s) => s.id)).toEqual(TOUR.filter((s) => s.path !== "caught" && !["why", "run-on", "live-verdict"].includes(s.id)).map((s) => s.id));
  // D-882: the button she asked him to press was not under her bubble
  expect(overMerge, "her bubble over the merge button").toBe(false);
  // the start and the merge were Simo's presses; the stage pressed the send, nothing else
  expect(log.shows.filter((s) => s.startsWith("approve:"))).toEqual(["approve:person"]);
  expect(log.byPerson).toBe(2);
  expect(log.shows.filter((s) => s === "click").length).toBe(1);
  expect(log.shows).toContain("run:sealed");
  expect(log.fake.cut).toEqual([]);
  for (const s of log.steps) expect(s.ms, `${s.id} took`).toBeLessThanOrEqual(BUDGET.get(s.id)!);
  await page.keyboard.press("Escape");
  await clean(page);
});

test("a slow agent: back on the live run a state that lasts gets its one more line — she is never silent there for more than her limit, and its seal is still caught", async ({ page }) => {
  test.setTimeout(300_000);
  await arm(page, { done: proofs.done, caught: proofs.caught });
  await page.keyboard.press("PageDown");
  const approve = simo(page);
  const did = new Set<string>();
  const { log, stray } = await follow(page, {
    until: Date.now() + 260_000,
    onLog: async (l) => {
      await approve(l);
      // the agent already writes when she first looks and still writes when she is back; the final check and the seal
      // come only after her second line about the state before
      const moves: [boolean, "running" | "converging" | "sealed"][] = [
        [l.shows.includes("start:person"), "running"],
        [l.shows.includes("run:running+"), "converging"],
        [l.shows.includes("run:converging+"), "sealed"],
      ];
      for (const [seen, to] of moves) {
        if (did.has(to) || !seen) continue;
        did.add(to);
        await advanceJob(E2E_DB, liveOf(l), to);
      }
    },
  });
  expect(log.done).toBe(true);
  timing("slow agent", log);
  onlyStageLines(log, stray);
  const lines = aloud(log);
  const said = lines.map((x) => x.text);
  expect(said.slice(said.indexOf(LAUNCH))).toEqual([LAUNCH, TOUR_STARTED, RUN[1], ...CAUGHT, ...EARLIER_RESULT, MORE[0], RUN[2], MORE[1], TOUR_LIVE_READY, "Проверено: минаха 9 от 10 проверки.", END]);
  expect(log.shows.filter((s) => s.startsWith("run:"))).toEqual(["run:running", "run:running+", "run:converging", "run:converging+", "run:sealed"]);
  // each "one more" line comes after a real silence, and before the limit
  for (const m of MORE) {
    const i = said.indexOf(m);
    const gap = lines[i]!.start! - lines[i - 1]!.end!;
    expect(gap, m).toBeGreaterThanOrEqual(RUN_MORE_MS - 500);
    expect(gap, m).toBeLessThanOrEqual(RUN_QUIET_MS);
  }
  expect(log.fake.cut).toEqual([]);
  expect(order(lines, 3000, WAITS)).toEqual([]);
  for (const s of log.steps) expect(s.ms, `${s.id} took`).toBeLessThanOrEqual(BUDGET.get(s.id)!);
  expect(log.byPerson).toBe(1);
  await page.keyboard.press("Escape");
  await clean(page);
});

test("it never freezes: a line that never ends and a module that is not there are left behind; an approval Simo did not press is said as it is", async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    // the line of the projects page never ends (a stuck voice)
    (window as unknown as { __harnovaFakeHang: string }).__harnovaFakeHang = "Проекти: всеки има";
    // the tests' module is not on the screen (a screen that changed, a marker that is gone)
    const strip = () => document.querySelectorAll("[data-stage='oracle-point'], [data-stage='oracle-red'], [data-stage='oracle']").forEach((e) => e.removeAttribute("data-stage"));
    new MutationObserver(strip).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-stage"] });
  });
  // the approval of the start is Simo's — and he does not press
  await arm(page, { done: proofs.done, caught: proofs.caught });
  await page.keyboard.press("PageDown");
  const t0 = Date.now();
  const { log, stray } = await follow(page, { until: Date.now() + 260_000 });
  expect(log.done).toBe(true);
  timing("never freezes", log);
  onlyStageLines(log, stray);
  // the stuck line held its step for the step's budget, not a moment more; it was cut and logged
  expect(log.shows).toContain("budget:page-projects");
  expect(log.shows).toContain("line:cut");
  const stuck = log.steps.find((s) => s.id === "page-projects")!;
  expect(stuck.ms).toBeGreaterThanOrEqual(BUDGET.get("page-projects")! - 500);
  expect(stuck.ms).toBeLessThanOrEqual(BUDGET.get("page-projects")! + 1500);
  // the missing module: its steps are skipped in about the time it takes to look for it
  expect(log.shows).toContain("skip:exam-point");
  expect(log.shows).toContain("skip:exam-red");
  // everything after them still came, in order, to the hand-over
  // (the caught task is shown only while an agent works, and there is no live run to come back to: none was started)
  expect(log.steps.map((s) => s.id)).toEqual(TOUR.filter((s) => !["exam-point", "exam-red", "run-on", "live-verdict"].includes(s.id) && s.path !== "caught").map((s) => s.id));
  // she asked Simo for the approval and never pressed it herself: nothing was started, no clock, and she says so
  const said = aloud(log).map((x) => x.text);
  expect(said).toContain(LAUNCH);
  expect(said).not.toContain(TOUR_STARTED);
  expect(log.shows.filter((s) => s.startsWith("start:"))).toEqual(["start:none"]);
  expect(log.byPerson).toBe(0);
  expect(log.shows).not.toContain("clock");
  expect(log.shows.filter((s) => s === "click").length).toBe(1);
  expect(said.slice(said.indexOf(LAUNCH))).toEqual([LAUNCH, "Не е пусната.", ...EARLIER_RESULT, END]);
  // the next line started only after the stuck one was stopped (never two voices at once)
  expect(log.fake.cut).toEqual([]);
  // the whole run: far inside the sum of the budgets
  expect(Date.now() - t0).toBeLessThanOrEqual(200_000);
  await page.keyboard.press("Escape");
  await clean(page);
});

test("on a slow network (60 KB/s, 300 ms): slower, but every step ends inside its budget and the tour reaches the hand-over", async ({ page }) => {
  test.setTimeout(360_000);
  await arm(page, { done: proofs.done, caught: proofs.caught });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 300, downloadThroughput: 60_000, uploadThroughput: 30_000 });
  await page.keyboard.press("PageDown");
  const work = worker();
  const approve = simo(page);
  const { log, stray } = await follow(page, { until: Date.now() + 320_000, onLog: async (l) => { await approve(l); await work(l); } });
  expect(log.done).toBe(true);
  timing("slow network", log);
  console.log(`slow network: left out — ${log.shows.filter((s) => /^(budget|skip|line|nav):/.test(s)).join(", ") || "nothing"}`);
  for (const s of log.steps) expect(s.ms, `${s.id} took`).toBeLessThanOrEqual(BUDGET.get(s.id)! + 1500);
  expect(log.fake.cut).toEqual([]);
  expect(aloud(log).at(-1)!.text).toBe(END);
  expect(log.shows).toContain("run:sealed");
  onlyStageLines(log, stray);
  // without the agent's own time, her part stays inside the sum of the budgets, whatever the network does
  expect(log.spokenEnd - log.wokeAt - runMs(log)).toBeLessThanOrEqual(300_000);
  await page.keyboard.press("Escape");
  await clean(page);
});

test("D-869: a live agent that talks by herself all the time — nothing of hers is heard or shown, and the tour is not held", async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    // she re-engages every 2.5 s whatever the stage signals (the rehearsal's "Мълча и слушам", much worse)
    (window as unknown as { __harnovaFakeChatty: boolean }).__harnovaFakeChatty = true;
  });
  await arm(page, { done: proofs.done, caught: proofs.caught });
  await page.keyboard.press("PageDown");
  const approve = simo(page);
  let moved = false;
  const { log, stray } = await follow(page, {
    until: Date.now() + 260_000,
    onLog: async (l) => {
      await approve(l);
      // the job never moves (no worker); back on its screen, Simo's clicker ends her wait at once
      const back = l.steps.find((s) => s.id === "run-on");
      if (!moved && back && Date.now() - back.at > 2500) {
        moved = true;
        await page.keyboard.press("ArrowRight");
      }
    },
  });
  expect(log.done).toBe(true);
  timing("chatty agent", log);
  // she said a lot by herself…
  expect(log.stray.filter((x) => x === STRAY).length).toBeGreaterThan(8);
  // …and none of it was heard, none of it was on the screen, and every line heard was the stage's own
  onlyStageLines(log, stray);
  expect(aloud(log).every((l) => l.via === "ready")).toBe(true);
  // the tour did not wait for her: the same story, no step out of its budget; the clicker ended the look at the live run
  expect(log.shows.filter((s) => /^(budget|skip|line|nav):/.test(s))).toEqual(["skip:live-verdict"]);
  expect(log.steps.map((s) => s.id)).toEqual(LIVE_STEPS.filter((id) => id !== "live-verdict"));
  expect(log.shows.filter((s) => s.startsWith("run:"))).toEqual(["run:planning", "run:skipped"]);
  expect(log.steps.find((s) => s.id === "run-on")!.ms).toBeLessThan(RUN_QUIET_MS);
  expect(aloud(log).map((l) => l.text).slice(-2)).toEqual([STILL, END]);
  expect(order(aloud(log), 3000, WAITS)).toEqual([]);
  expect(aloud(log).at(-1)!.text).toBe(END);
  await page.keyboard.press("Escape");
  await clean(page);
});

test("D-869: the stage's voice cannot make its lines — the live agent says them, one at a time, and still nothing but them is heard", async ({ page }) => {
  test.setTimeout(360_000);
  await page.addInitScript(() => {
    const w = window as unknown as { __harnovaFakeNoReady: boolean; __harnovaFakeChatty: boolean };
    // no ready-made audio at all (a dead /api/voice/say), and an agent that still talks by herself in every pause
    w.__harnovaFakeNoReady = true;
    w.__harnovaFakeChatty = true;
  });
  await arm(page, { done: proofs.done, caught: proofs.caught });
  await page.keyboard.press("PageDown");
  const work = worker();
  const approve = simo(page);
  const { log, stray } = await follow(page, { until: Date.now() + 320_000, onLog: async (l) => { await approve(l); await work(l); } });
  expect(log.done).toBe(true);
  timing("live fallback", log);
  onlyStageLines(log, stray);
  // every line heard came from the live agent, on the stage's cue — her sound open only for it
  const lines = aloud(log);
  expect(lines.length).toBeGreaterThanOrEqual(22);
  expect(lines.every((l) => l.via === "live" && !l.own)).toBe(true);
  expect(log.shows.filter((s) => s === "line:live").length).toBe(lines.length);
  expect(lines.at(-1)!.text).toBe(END);
  expect(log.shows).toContain("run:sealed");
  // her own words were there — and stayed unheard; no line of the stage was cut off
  expect(log.stray.length).toBeGreaterThanOrEqual(1);
  expect(log.fake.cut).toEqual([]);
  for (const s of log.steps) expect(s.ms, `${s.id} took`).toBeLessThanOrEqual(BUDGET.get(s.id)! + 500);
  expect(log.shows.filter((s) => /^(budget|skip):/.test(s))).toEqual([]);
  await page.keyboard.press("Escape");
  await clean(page);
});
