import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { TOUR_BIG_WORDS, TOUR_STEPS, TOUR_TEST_TASK, TOUR_TYPED, tourLine } from "@mandat/contract";
import { E2E_DB } from "../playwright.config";
import { stageProofs, stageTemplate } from "./stage-fixture";

// D-820 → D-835 (night plan, Simo 3.12.2026): the whole stage tour in a real browser with the silent test Nova
// (?nova=fake — mode events with realistic durations and a dry playback buffer mid-line, no sound, no ElevenLabs).
// What it is in seven dark cards; she asks for the task and "Simo" says it (the key T types it when he is quiet); the
// interview; the project's harness; the exam; Simo presses "Approve and start" (the stage only after ~10 s, and only
// when allowed); the Proof view twice (the caught task FAILED, the same task VERIFIED); back; the slate. Nova's part is
// at most 4:30, no line is cut off, no silence over 3 s, the LIVE / PREPARED badge on every step, only three big words,
// the presenting signal on while she is on stage, nothing of the show left at the end and on Esc.
// MANDAT_STAGE_SHOTS=<dir> snaps every step (and the proof's stamps); MANDAT_STAGE_VIEWPORT=1920x1080 sets the screen.
interface Line { text: string; sent: number; start: number | null; end: number | null }
interface Log {
  shows: string[];
  fake: { lines: Line[]; cut: unknown[]; muted: boolean; ended: boolean; activity: number };
  steps: { id: string; path: string; mark: string | null; at: number }[];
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

const GREETING = "Здравей, Симо! На демото ли сме? Мой ред ли е вече?";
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

/** follow the tour until it is done; snap each step (and the stamps) for a person to look at */
async function follow(page: Page, o: { until: number; onLog?: (l: Log) => Promise<void> }): Promise<Log> {
  const shots = process.env.MANDAT_STAGE_SHOTS;
  let steps = 0;
  let marks = 0;
  for (;;) {
    const l = await readLog(page);
    if (l?.done || Date.now() > o.until) break;
    if (l && o.onLog) await o.onLog(l);
    if (shots && l && l.steps.length > steps) {
      steps = l.steps.length;
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${shots}/${String(steps).padStart(2, "0")}-${l.steps[steps - 1]!.id}.png` });
    }
    const special = l?.shows.filter((s) => s.startsWith("stamp:") || s === "interview:on" || s === "light:D2.inventory:fail") ?? [];
    if (shots && special.length > marks) {
      marks = special.length;
      await page.waitForTimeout(900);
      await page.screenshot({ path: `${shots}/${String(steps).padStart(2, "0")}b-${special.at(-1)!.replace(/[^a-zA-Z0-9.]+/g, "-")}.png` });
    }
    await page.waitForTimeout(200);
  }
  if (shots) await page.screenshot({ path: `${shots}/99-end.png` });
  return (await readLog(page)) as Log;
}

test("the whole tour: the cards, the task in Simo's voice, the harness, the exam, Simo starts it, the proof twice, the slate — in 4:30", async ({ page }) => {
  test.setTimeout(420_000);
  await arm(page, { autoStart: true, caught: proofs.caught, done: proofs.done });
  // the clicker wakes her (→ / PageDown)
  await page.keyboard.press("PageDown");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.presenting ?? null), { timeout: 5000 }).toBe("1");
  let pressed = false;
  const log = await follow(page, {
    until: Date.now() + 400_000,
    // Simo presses "Approve and start" when she asks him to
    onLog: async (l) => {
      if (pressed || !l.fake.lines.some((x) => x.text === "Симо, пусни го." && x.end !== null)) return;
      pressed = true;
      const box = await page.locator("[data-stage='oracle-start']").last().boundingBox();
      if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    },
  });
  expect(log.done).toBe(true);
  const lines = log.fake.lines;

  // no dead time after the clap: her greeting starts at once
  expect(lines[0]!.text).toBe(GREETING);
  expect(lines[0]!.start! - log.wokeAt).toBeLessThanOrEqual(2000);
  // no line was cut off; each started only after the one before it ended; never a silence over 3 s
  expect(log.fake.cut).toEqual([]);
  const gaps: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    expect(lines[i]!.start, lines[i]!.text).not.toBeNull();
    expect(lines[i]!.sent, `"${lines[i]!.text}" after "${lines[i - 1]!.text}"`).toBeGreaterThanOrEqual(lines[i - 1]!.end ?? Number.POSITIVE_INFINITY);
    const gap = lines[i]!.start! - lines[i - 1]!.end!;
    if (gap > 3000) gaps.push(`${gap} ms before "${lines[i]!.text}"`);
  }
  expect(gaps).toEqual([]);
  // Nova's part — from the clap to "Симо, твой ред." — at most 4:30
  const part = log.spokenEnd - log.wokeAt;
  console.log(`Nova's part: ${(part / 1000).toFixed(1)} s, ${lines.length} lines`);
  expect(part).toBeLessThanOrEqual(270_000);
  expect(lines.at(-1)!.text).toBe("Агентите пишат. Harnova доказва. Симо, твой ред.");
  // her replies were her own: one go-ahead, one "Пускам я." after Simo said the task
  expect(lines.filter((l) => l.text === "С удоволствие. Гледайте екрана.")).toHaveLength(1);
  expect(lines.filter((l) => l.text === "Пускам я.")).toHaveLength(1);
  expect(log.fake.muted).toBe(false);

  // the story, in order
  const ids = log.steps.map((s) => s.id);
  expect(ids.slice(0, 7)).toEqual(["idea-goal", "idea-interview", "idea-harness", "idea-exam", "idea-room", "idea-verdict", "idea-ledger"]);
  for (const id of ["ask", "interview", "project-brief", "project-rules", "project-plan", "spec", "exam", "launch", "working", "caught", "done", "back", "handover"]) expect(ids, id).toContain(id);
  const at = (id: string) => log.steps.find((s) => s.id === id)!;
  expect(at("ask").path).toMatch(/^\/\?repo=[0-9a-f-]{36}&agent=claude$/);
  expect(at("interview").path).toMatch(/^\/\?chat=c_/);
  expect(at("interview").path).not.toBe(at("spec").path);
  expect(at("spec").path).toMatch(/^\/\?chat=c_stage/);
  expect(at("project-brief").path).toMatch(/^\/harness\?repo=[0-9a-f-]{36}$/);
  for (const s of log.steps) if (!["card", "slate", "caught", "done"].includes(s.path) && s.id !== "launch") expect(s.mark, `${s.id} outlined`).not.toBeNull();
  // the task came from Simo's voice and was typed and sent; the microphone was open only for it
  expect(log.shows).toContain("task:voice");
  expect(log.shows.filter((s) => s === "mic:open")).toHaveLength(1);
  expect(log.shows.indexOf("mic:closed")).toBeGreaterThan(log.shows.indexOf("mic:open"));
  // Simo started the agent; the stage did not press
  expect(log.byPerson).toBe(1);
  expect(log.approved).toBe(0);
  // the proof: the caught task FAILED with its two checks lit red, then the same task VERIFIED
  const shows = log.shows;
  expect(shows.indexOf("proof:caught")).toBeLessThan(shows.indexOf("stamp:FAILED"));
  expect(shows.indexOf("stamp:FAILED")).toBeLessThan(shows.indexOf("proof:done"));
  expect(shows.indexOf("proof:done")).toBeLessThan(shows.indexOf("stamp:VERIFIED"));
  expect(shows).toContain("light:D2.inventory:fail");
  expect(shows).toContain("light:D11.mutation:unknown");
  for (const l of ["Провал.", "Един тестов файл изобщо не е пуснат.", "Нарочно счупен ред — а тестовете не забелязаха.", "Проверено. 9 от 9 проверки минаха."]) expect(lines.map((x) => x.text), l).toContain(l);
  expect(lines.some((l) => l.text.startsWith("Докато чакаме — истинска задача от 28 ноември."))).toBe(true);
  expect(lines.some((l) => /^А това е същата задача, пусната (по-рано днес|вчера), в \d{1,2}:\d{2}\.$/.test(l.text))).toBe(true);
  // the badge on every step that shows the app: LIVE and PREPARED both seen; only the three big words
  expect(shows).toContain("badge:live");
  expect(shows).toContain("badge:prepared");
  expect(shows.filter((s) => s.startsWith("kicker:")).map((s) => s.slice(7))).toEqual([...TOUR_BIG_WORDS]);
  expect(shows.filter((s) => s.startsWith("idea:"))).toHaveLength(7);
  expect(shows).toContain("clock");
  expect(shows.at(-1)).toBe("slate");

  // the slate stays while Nova answers questions; nothing else of the show is left; Esc ends her and the slate
  await expect(page.locator("[data-stage-card='slate']")).toHaveCount(1);
  await expect(page.locator("[data-stage-cursor], [data-stage-clock], [data-stage-kicker], [data-stage-proof], [data-stage-badge]")).toHaveCount(0);
  expect(await page.locator("main").evaluate((m) => (m as HTMLElement).style.transform)).toBe("");
  expect(await page.evaluate(() => document.documentElement.dataset.presenting ?? null)).toBe("1");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-stage-card]")).toHaveCount(0, { timeout: 1000 });
  await expect(page.locator("[data-stage-spot]")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.dataset.presenting ?? null)).toBeNull();
  expect(await page.evaluate(() => (window as unknown as { __presenting: boolean[] }).__presenting)).toEqual([true, false]);
  expect(TOUR_TEST_TASK.length).toBeGreaterThan(10);
});

test("a quiet Simo: T types the task; without autoStart the stage never presses; a missing proof is skipped; Esc ends it clean", async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    (window as unknown as { __harnovaFakeSimoQuiet: boolean }).__harnovaFakeSimoQuiet = true;
  });
  await arm(page, { autoStart: false });
  // ⌥⌘N in the desktop app sends this event
  await page.evaluate(() => window.dispatchEvent(new Event("harnova:stage-wake")));
  let typed = false;
  await expect.poll(async () => {
    const l = await readLog(page);
    if (!typed && l?.shows.includes("mic:open")) {
      typed = true;
      await page.keyboard.press("t");
    }
    return l?.fake.lines.some((x) => x.text === "Симо, пусни го." && x.end !== null) ?? false;
  }, { timeout: 280_000, intervals: [300] }).toBe(true);
  // nobody presses: the stage does not either (no autoStart); after ~10 s the tour goes on and says it honestly (D-843)
  const notStarted = "Нашата задача още не е пусната. Ще я пуснем след въпросите.";
  await expect.poll(async () => (await readLog(page))?.fake.lines.some((x) => x.text === notStarted) ?? false, { timeout: 40_000, intervals: [300] }).toBe(true);
  const l = (await readLog(page)) as Log;
  expect(l.shows).toContain("task:typed");
  expect(l.fake.lines.map((x) => x.text)).toContain(TOUR_TYPED);
  expect(l.approved).toBe(0);
  expect(l.byPerson).toBe(0);
  // no job: no clock, no "the agent started" line, the badge never LIVE on the live task
  expect(l.shows).toContain("start:none");
  expect(l.shows).not.toContain("clock");
  expect(l.fake.lines.map((x) => x.text)).not.toContain(tourLine(TOUR_STEPS.find((x) => x.id === "working")!, { task: "", project: "", live: { criteria: 0, tests: 0, job: null }, done: { criteria: 0, tests: 0, job: null } }));
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-stage-spot]")).toHaveCount(0, { timeout: 1000 });
  await expect(page.locator("[data-stage-card], [data-stage-cursor], [data-stage-clock], [data-stage-kicker], [data-stage-proof], [data-stage-badge]")).toHaveCount(0);
  expect(await page.locator("main").evaluate((m) => (m as HTMLElement).style.transform)).toBe("");
  expect(await page.evaluate(() => document.documentElement.dataset.presenting ?? null)).toBeNull();
  const after = (await readLog(page)) as Log;
  expect(after.fake.ended).toBe(true);
  const n = after.fake.lines.length;
  await page.waitForTimeout(3000);
  expect(((await readLog(page)) as Log).fake.lines.length).toBe(n);
  // no caught task set (Prepare never picks one; only the finished task fills itself): its step never came (no empty screen)
  expect(after.shows).not.toContain("proof:caught");
});
