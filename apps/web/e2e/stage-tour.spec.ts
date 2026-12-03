import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { E2E_DB } from "../playwright.config";
import { TOUR, TOUR_HELLO, TOUR_LINE_WORDS, TOUR_STARTED, TOUR_TYPED, tourBudgetMs, wordsOf } from "../src/lib/stage-tour";
import { notStageLines } from "../src/lib/stage-gate";
import { stageProofs, stageTemplate } from "./stage-fixture";

// D-820 → D-868 (Simo 3.12.2026, after the rehearsal: "much less talk, no slideshow, show it on the real screens, fast;
// it froze once — never again; zoom only slightly"): the whole stage tour in a real browser with the silent test Nova
// (?nova=fake — mode events with realistic durations and a dry playback buffer mid-line, no sound, no ElevenLabs).
// She asks for the task and "Simo" says it (the key T types it when he is quiet); the interview; the project's frame in
// three quick outlines; the exam; only Simo presses "Approve and start"; the caught task and the finished one on their
// own real pages; back, and the word goes to Simo. Nova's part is at most 90 s, every line at most eight words, no line
// is cut off, no silence over 3 s, nothing is drawn over the app but the outline, the badge, the cursor and the clock,
// the page is never zoomed more than a little, and no step can hold the tour: each has a hard budget.
// MANDAT_STAGE_SHOTS=<dir> snaps every step and every hop; MANDAT_STAGE_VIEWPORT=1920x1080 sets the screen.
//
// D-869 (Simo 3.12.2026, after the rehearsal with the real voice: "buzzing at one point"; "in the pauses a slightly
// changed voice says 'Мълча и слушам' — this must not exist"; "present how it works, so a person who does not know what
// a test is understands"): every line of the tour is the stage's own, in one voice; the live agent only listens — what
// she says by herself (her answers to Simo, her re-engaging in a silence) is never heard and never shown, and it does
// not hold the tour. Each run checks that nothing was heard aloud but the tour's lines. The lines now explain the
// mechanism (at most fourteen words each); Nova's part is at most 110 s.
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

const LAUNCH = "Агентът няма да види тези тестове. Симо, пусни го.";
/** what the test Nova says by herself when she re-engages (lib/stage-fake-nova.ts FAKE_STRAY) */
const STRAY = "Мълча и слушам.";
/** every line the stage may say with the fixture's tasks (anything else heard aloud is a failure of the demo's rule) */
const STAGE_LINES = [
  TOUR_HELLO,
  "С удоволствие. Гледайте екрана.",
  "Кажи ми задачата.",
  "Пращам я на Harnova.",
  TOUR_TYPED,
  "Harnova не започва веднага. Първо пита, докато целта стане ясна.",
  "За проекта вече е записано: какво е, правилата и кога е готово.",
  "Същата задача, подготвена по-рано. Целта вече е два критерия — всеки може да се провери.",
  "За всеки критерий има тест — малка програма, която го проверява сама.",
  "Написани са преди работата. Сега са червени — не минават, защото работата я няма.",
  LAUNCH,
  TOUR_STARTED,
  "Друга задача, от по-рано. Агентът е докладвал: готово, всичко мина.",
  "Harnova не приема доклада на доверие. Пуска всички проверки наново, в нова затворена среда.",
  "Провал. Един тестов файл изобщо не е пуснат.",
  "А първата задача, свършена по-рано: проверено — 9 от 10 проверки.",
  "Затова присъдата идва от проверките, а не от доклада на агента.",
  "Нашата задача още върви. Симо, твой ред.",
  "Нашата задача още не е пусната. Симо, твой ред.",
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
let proofs: { caught: string; done: string };

test.beforeAll(async () => {
  // the caught and finished tasks first: "Prepare" takes the newest unused conversation as the live one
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
  await panel.getByRole("button", { name: "Arm", exact: true }).click();
  await expect(page.getByRole("button", { name: "Wake Nova now" })).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
}

/** the camera's scale on the page now (1: none) and whether anything made-for-stage covers the app */
const look = (page: Page) => page.evaluate(({ sel, stray }) => {
  const m = document.querySelector<HTMLElement>("main");
  const t = m ? new DOMMatrixReadOnly(getComputedStyle(m).transform) : null;
  return { scale: t ? t.a : 1, overlays: document.querySelectorAll(sel).length, stray: document.body.innerText.includes(stray) };
}, { sel: OVERLAYS, stray: STRAY.replace(".", "") });

/** follow the tour until it is done; snap each step and hop for a person to look at; the closest the camera came */
async function follow(page: Page, o: { until: number; onLog?: (l: Log) => Promise<void> }): Promise<{ log: Log; zoom: number; overlays: number; stray: boolean }> {
  const shots = process.env.MANDAT_STAGE_SHOTS;
  let steps = 0;
  let marks = 0;
  let zoom = 1;
  let overlays = 0;
  let stray = false;
  for (;;) {
    const l = await readLog(page);
    if (l?.done || Date.now() > o.until) break;
    if (l && o.onLog) await o.onLog(l);
    const seen = await look(page);
    zoom = Math.max(zoom, seen.scale);
    overlays = Math.max(overlays, seen.overlays);
    stray ||= seen.stray;
    if (shots && l && l.steps.length > steps) {
      steps = l.steps.length;
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${shots}/${String(steps).padStart(2, "0")}-${l.steps[steps - 1]!.id}.png` });
    }
    const special = l?.shows.filter((s) => s.startsWith("hop:") || s === "questions" || s === "clock") ?? [];
    if (shots && special.length > marks) {
      marks = special.length;
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${shots}/${String(steps).padStart(2, "0")}b-${special.at(-1)!.replace(/[^a-zA-Z0-9.]+/g, "-")}.png` });
    }
    await page.waitForTimeout(150);
  }
  if (shots) await page.screenshot({ path: `${shots}/99-end.png` });
  return { log: (await readLog(page)) as Log, zoom, overlays, stray };
}

/** no line was cut off; each started only after the one before it ended; the silences over `ms` (but the one after
 * `but`: her wait for Simo's press) */
function order(lines: Line[], ms: number, but = ""): string[] {
  const gaps: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    expect(lines[i]!.start, lines[i]!.text).not.toBeNull();
    expect(lines[i]!.sent, `"${lines[i]!.text}" after "${lines[i - 1]!.text}"`).toBeGreaterThanOrEqual(lines[i - 1]!.end ?? Number.POSITIVE_INFINITY);
    const gap = lines[i]!.start! - lines[i - 1]!.end!;
    if (gap > ms && lines[i - 1]!.text !== but) gaps.push(`${gap} ms before "${lines[i]!.text}"`);
  }
  return gaps;
}

/** what a run took, step by step, for the report */
function timing(name: string, log: Log): void {
  const part = log.spokenEnd - log.wokeAt;
  console.log(`${name}: Nova's part ${(part / 1000).toFixed(1)} s, ${aloud(log).length} lines aloud, ${log.stray.length} of her own unheard · ${log.steps.map((s) => `${s.id} ${((s.ms ?? 0) / 1000).toFixed(1)}`).join(" · ")}`);
}

async function clean(page: Page) {
  await expect(page.locator("[data-stage-spot]")).toHaveCount(0, { timeout: 1000 });
  await expect(page.locator(`${OVERLAYS}, [data-stage-cursor], [data-stage-clock], [data-stage-badge]`)).toHaveCount(0);
  expect(await page.locator("main").evaluate((m) => (m as HTMLElement).style.transform)).toBe("");
}

test("the whole tour on the real screens: the task in Simo's voice, the frame, the tests, Simo starts it, the caught task, the finished one, back — in 110 s, and nothing heard but its lines", async ({ page }) => {
  test.setTimeout(240_000);
  await arm(page, { caught: proofs.caught, done: proofs.done });
  // the clicker wakes her (→ / PageDown)
  await page.keyboard.press("PageDown");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.presenting ?? null), { timeout: 5000 }).toBe("1");
  let pressed = false;
  const { log, zoom, overlays, stray } = await follow(page, {
    until: Date.now() + 200_000,
    // Simo presses "Approve and start" when she asks him to
    onLog: async (l) => {
      if (pressed || !l.fake.lines.some((x) => x.text === LAUNCH && x.end !== null)) return;
      pressed = true;
      const box = await page.locator("[data-stage='oracle-start']").last().boundingBox();
      if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    },
  });
  expect(log.done).toBe(true);
  timing("whole tour", log);
  const lines = aloud(log);
  // D-869: nothing but the tour's lines was heard — the live agent answered Simo by herself twice, unheard and unseen
  onlyStageLines(log, stray);
  expect(log.stray).toEqual(["С удоволствие. Гледайте екрана.", "Пращам я на Harnova."]);
  expect(lines.every((l) => l.via === "ready")).toBe(true);
  // the stage kept telling ElevenLabs the person is there, so she never re-engaged in a silence
  expect(log.fake.activity).toBeGreaterThan(10);

  // no dead time after the clap: her short greeting starts at once
  expect(lines[0]!.text).toBe(TOUR_HELLO);
  expect(lines[0]!.start! - log.wokeAt).toBeLessThanOrEqual(2000);
  // no line was cut off; never a silence over 3 s
  expect(log.fake.cut).toEqual([]);
  expect(order(lines, 3000)).toEqual([]);
  // Nova's part — from the clap to "Симо, твой ред." — at most 110 s, in short lines
  expect(log.spokenEnd - log.wokeAt).toBeLessThanOrEqual(110_000);
  for (const l of lines) expect(wordsOf(l.text), l.text).toBeLessThanOrEqual(TOUR_LINE_WORDS);
  expect(lines.map((l) => l.text)).toEqual([
    TOUR_HELLO,
    "С удоволствие. Гледайте екрана.",
    "Кажи ми задачата.",
    "Пращам я на Harnova.",
    "Harnova не започва веднага. Първо пита, докато целта стане ясна.",
    "За проекта вече е записано: какво е, правилата и кога е готово.",
    "Същата задача, подготвена по-рано. Целта вече е два критерия — всеки може да се провери.",
    "За всеки критерий има тест — малка програма, която го проверява сама.",
    "Написани са преди работата. Сега са червени — не минават, защото работата я няма.",
    LAUNCH,
    TOUR_STARTED,
    "Друга задача, от по-рано. Агентът е докладвал: готово, всичко мина.",
    "Harnova не приема доклада на доверие. Пуска всички проверки наново, в нова затворена среда.",
    "Провал. Един тестов файл изобщо не е пуснат.",
    "А първата задача, свършена по-рано: проверено — 9 от 10 проверки.",
    "Затова присъдата идва от проверките, а не от доклада на агента.",
    "Нашата задача още върви. Симо, твой ред.",
  ]);

  // the story, in order, every step on a real screen with its module outlined
  expect(log.steps.map((s) => s.id)).toEqual(TOUR.map((s) => s.id));
  const at = (id: string) => log.steps.find((s) => s.id === id)!;
  expect(at("ask").path).toMatch(/^\/\?repo=[0-9a-f-]{36}&agent=claude$/);
  expect(at("interview").path).toMatch(/^\/\?chat=c_/);
  expect(at("interview").path).not.toBe(at("spec").path);
  expect(at("spec").path).toMatch(/^\/\?chat=c_stage/);
  expect(at("frame").path).toMatch(/^\/harness\?repo=[0-9a-f-]{36}$/);
  expect(at("caught").path).toBe(`/?chat=${proofs.caught}`);
  expect(at("caught-rerun").path).toBe(`/?chat=${proofs.caught}`);
  expect(at("caught-why").path).toBe(`/?chat=${proofs.caught}`);
  expect(at("done").path).toBe(`/?chat=${proofs.done}`);
  expect(at("rule").path).toBe(`/?chat=${proofs.done}`);
  expect(at("back").path).toBe(at("spec").path);
  for (const s of log.steps) expect(s.mark, `${s.id} outlined`).not.toBeNull();
  // the frame's three quick outlines; the finished task's verdict, then its checks
  const shows = log.shows;
  expect(shows).toContain("hop:project-rules");
  expect(shows).toContain("hop:project-plan");
  expect(shows).toContain("hop:checks");
  // the caught task: what the agent reported (its units), then the one check that failed — not the whole card
  expect(at("caught").mark).toBe("units|seal|job");
  // what a test is, on one real point of the exam; then Harnova's own checks on the caught task
  expect(at("exam-point").mark).toBe("oracle-point|oracle-red|oracle");
  expect(at("caught-rerun").mark).toBe("checks|gates|job");
  // first the page's own words for the failure (the parked job's notice), then the one check that failed
  expect(at("caught-why").mark).toBe("check-bad");
  expect(shows).toContain("hop:check-bad");
  expect(at("interview").mark).toBe("interview|path");
  // no step held the tour: each inside its budget, none ran out, nothing was skipped or left unsaid
  for (const s of log.steps) expect(s.ms, `${s.id} took`).toBeLessThanOrEqual(BUDGET.get(s.id)!);
  expect(shows.filter((s) => /^(budget|skip|line|nav):/.test(s))).toEqual([]);
  // the task came from Simo's voice and was typed and sent; the microphone was open only for his two answers (the
  // go-ahead and the task), each time closed again before the next line
  expect(shows).toContain("task:voice");
  expect(shows.filter((s) => s === "mic:open" || s === "mic:closed")).toEqual(["mic:open", "mic:closed", "mic:open", "mic:closed"]);
  // Simo started the agent; the stage did not press
  expect(log.byPerson).toBe(1);
  expect(log.approved).toBe(0);
  // the badge on every step: LIVE and PREPARED both seen; the agent's real time
  expect(shows).toContain("badge:live");
  expect(shows).toContain("badge:prepared");
  expect(shows).toContain("clock");
  // no slideshow: no card, no big word, no made-for-stage view, no slate — and only a slight zoom
  expect(shows.filter((s) => /^(idea|kicker|proof|stamp|light):/.test(s) || s === "slate")).toEqual([]);
  expect(overlays).toBe(0);
  expect(zoom).toBeGreaterThan(1);
  expect(zoom).toBeLessThanOrEqual(1.045);

  // at the end the app is as it is — the live task; Nova stays connected, silent and deaf (D-869); Esc ends her
  await clean(page);
  expect(where(page)).toBe(at("spec").path);
  expect(await page.evaluate(() => document.documentElement.dataset.presenting ?? null)).toBe("1");
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.presenting ?? null), { timeout: 2000 }).toBeNull();
  expect(await page.evaluate(() => (window as unknown as { __presenting: boolean[] }).__presenting)).toEqual([true, false]);
  expect(((await readLog(page)) as Log).fake.ended).toBe(true);
});

const where = (page: Page): string => {
  const u = new URL(page.url());
  return `${u.pathname}${u.search}`;
};

test("a quiet Simo: T types the task; nobody presses and the stage never does; a task that is not there is skipped; Esc ends it clean", async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    (window as unknown as { __harnovaFakeSimoQuiet: boolean }).__harnovaFakeSimoQuiet = true;
  });
  await arm(page, {});
  // ⌥⌘N in the desktop app sends this event
  await page.evaluate(() => window.dispatchEvent(new Event("harnova:stage-wake")));
  let typed = false;
  const { log, stray } = await follow(page, {
    until: Date.now() + 200_000,
    onLog: async (l) => {
      // the second time the microphone opens it is for the task
      if (typed || l.shows.filter((x) => x === "mic:open").length < 2) return;
      typed = true;
      await page.keyboard.press("t");
    },
  });
  expect(log.done).toBe(true);
  timing("quiet Simo", log);
  onlyStageLines(log, stray);
  const said = aloud(log).map((x) => x.text);
  expect(log.shows).toContain("task:typed");
  expect(said).toContain(TOUR_TYPED);
  // nobody pressed: the stage did not either; after her 8 s the tour went on and said it as it is (D-843)
  expect(said).toContain(LAUNCH);
  expect(log.approved).toBe(0);
  expect(log.byPerson).toBe(0);
  expect(log.shows).toContain("start:none");
  expect(log.shows).not.toContain("clock");
  expect(said.at(-1)).toBe("Нашата задача още не е пусната. Симо, твой ред.");
  // no caught task set (Prepare never picks one; only the finished task fills itself): its steps never came
  expect(log.shows).toContain("skip:caught");
  expect(log.shows).toContain("skip:caught-rerun");
  expect(log.shows).toContain("skip:caught-why");
  expect(log.steps.map((s) => s.id)).not.toContain("caught");
  // the line about where the agent works is never said over a start that did not happen
  expect(said).not.toContain(TOUR_STARTED);
  expect(log.fake.cut).toEqual([]);
  expect(order(aloud(log), 3000, LAUNCH)).toEqual([]);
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

test("it never freezes: a line that never ends and a module that is not there are left behind, logged, and the tour goes on", async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    // the line of the project's frame never ends (a stuck voice)
    (window as unknown as { __harnovaFakeHang: string }).__harnovaFakeHang = "За проекта вече е записано";
    // the exam's module is not on the screen (a screen that changed, a marker that is gone)
    const strip = () => document.querySelectorAll("[data-stage='oracle-point'], [data-stage='oracle-red'], [data-stage='oracle']").forEach((e) => e.removeAttribute("data-stage"));
    new MutationObserver(strip).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-stage"] });
  });
  await arm(page, { caught: proofs.caught, done: proofs.done });
  await page.keyboard.press("PageDown");
  const t0 = Date.now();
  const { log, stray } = await follow(page, { until: Date.now() + 200_000 });
  expect(log.done).toBe(true);
  timing("never freezes", log);
  onlyStageLines(log, stray);
  // the stuck line held its step for the step's budget, not a moment more; it was cut and logged
  expect(log.shows).toContain("budget:frame");
  expect(log.shows).toContain("line:cut");
  const frame = log.steps.find((s) => s.id === "frame")!;
  expect(frame.ms).toBeGreaterThanOrEqual(BUDGET.get("frame")! - 500);
  expect(frame.ms).toBeLessThanOrEqual(BUDGET.get("frame")! + 1500);
  // the missing module: its step is skipped in about the time it takes to look for it
  expect(log.shows).toContain("skip:exam-point");
  expect(log.shows).toContain("skip:exam-red");
  expect(log.steps.map((s) => s.id)).not.toContain("exam-red");
  // everything after them still came, in order, to the hand-over
  const ids = log.steps.map((s) => s.id);
  expect(ids).toEqual(["ask", "interview", "frame", "spec", "launch", "caught", "caught-rerun", "caught-why", "done", "rule", "back"]);
  expect(aloud(log).at(-1)!.text).toBe("Нашата задача още не е пусната. Симо, твой ред.");
  // the next line started only after the stuck one was stopped (never two voices at once)
  expect(log.fake.cut).toEqual([]);
  // the whole run: far inside the sum of the budgets
  expect(Date.now() - t0).toBeLessThanOrEqual(140_000);
  await page.keyboard.press("Escape");
  await clean(page);
});

test("on a slow network (60 KB/s, 300 ms): slower, but every step ends inside its budget and the tour reaches the hand-over", async ({ page }) => {
  test.setTimeout(300_000);
  await arm(page, { caught: proofs.caught, done: proofs.done });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 300, downloadThroughput: 60_000, uploadThroughput: 30_000 });
  await page.keyboard.press("PageDown");
  let pressed = false;
  const { log, stray } = await follow(page, {
    until: Date.now() + 260_000,
    onLog: async (l) => {
      if (pressed || !l.fake.lines.some((x) => x.text === LAUNCH && x.end !== null)) return;
      pressed = true;
      const box = await page.locator("[data-stage='oracle-start']").last().boundingBox();
      if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    },
  });
  expect(log.done).toBe(true);
  timing("slow network", log);
  console.log(`slow network: left out — ${log.shows.filter((s) => /^(budget|skip|line|nav):/.test(s)).join(", ") || "nothing"}`);
  for (const s of log.steps) expect(s.ms, `${s.id} took`).toBeLessThanOrEqual(BUDGET.get(s.id)! + 1500);
  expect(log.fake.cut).toEqual([]);
  expect(aloud(log).at(-1)!.text).toMatch(/Симо, твой ред\.$/);
  onlyStageLines(log, stray);
  // the whole of her part stays inside the sum of the budgets, whatever the network does
  expect(log.spokenEnd - log.wokeAt).toBeLessThanOrEqual(215_000);
  await page.keyboard.press("Escape");
  await clean(page);
});

test("D-869: a live agent that talks by herself all the time — nothing of hers is heard or shown, and the tour is not held", async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    // she re-engages every 2.5 s whatever the stage signals (the rehearsal's "Мълча и слушам", much worse)
    (window as unknown as { __harnovaFakeChatty: boolean }).__harnovaFakeChatty = true;
  });
  await arm(page, { caught: proofs.caught, done: proofs.done });
  await page.keyboard.press("PageDown");
  const { log, stray } = await follow(page, { until: Date.now() + 200_000 });
  expect(log.done).toBe(true);
  timing("chatty agent", log);
  // she said a lot by herself…
  expect(log.stray.filter((x) => x === STRAY).length).toBeGreaterThan(8);
  // …and none of it was heard, none of it was on the screen, and every line heard was the stage's own
  onlyStageLines(log, stray);
  expect(aloud(log).every((l) => l.via === "ready")).toBe(true);
  // the tour did not wait for her: the same lines, no step out of its budget, no silence over 3 s but his 8 s
  expect(log.shows.filter((s) => /^(budget|skip|line|nav):/.test(s))).toEqual([]);
  expect(order(aloud(log), 3000, LAUNCH)).toEqual([]);
  expect(log.spokenEnd - log.wokeAt).toBeLessThanOrEqual(110_000);
  await page.keyboard.press("Escape");
  await clean(page);
});

test("D-869: the stage's voice cannot make its lines — the live agent says them, one at a time, and still nothing but them is heard", async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    const w = window as unknown as { __harnovaFakeNoReady: boolean; __harnovaFakeChatty: boolean };
    // no ready-made audio at all (a dead /api/voice/say), and an agent that still talks by herself in every pause
    w.__harnovaFakeNoReady = true;
    w.__harnovaFakeChatty = true;
  });
  await arm(page, { caught: proofs.caught, done: proofs.done });
  await page.keyboard.press("PageDown");
  const { log, stray } = await follow(page, { until: Date.now() + 260_000 });
  expect(log.done).toBe(true);
  timing("live fallback", log);
  onlyStageLines(log, stray);
  // every line heard came from the live agent, on the stage's cue — her sound open only for it
  const lines = aloud(log);
  expect(lines.length).toBeGreaterThanOrEqual(14);
  expect(lines.every((l) => l.via === "live" && !l.own)).toBe(true);
  expect(log.shows.filter((s) => s === "line:live").length).toBe(lines.length);
  expect(lines.at(-1)!.text).toBe("Нашата задача още не е пусната. Симо, твой ред.");
  // her own words were there — and stayed unheard; no line of the stage was cut off
  expect(log.stray.length).toBeGreaterThanOrEqual(1);
  expect(log.fake.cut).toEqual([]);
  for (const s of log.steps) expect(s.ms, `${s.id} took`).toBeLessThanOrEqual(BUDGET.get(s.id)! + 500);
  expect(log.shows.filter((s) => /^(budget|skip):/.test(s))).toEqual([]);
  await page.keyboard.press("Escape");
  await clean(page);
});
