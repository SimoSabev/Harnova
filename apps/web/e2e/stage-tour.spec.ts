import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { TOUR_RESEARCH_QUESTION } from "@mandat/contract";
import { E2E_DB } from "../playwright.config";
import { STAGE_TASK, stageTemplate } from "./stage-fixture";

// D-820 (Simo 1.12.2026, after the live run: "she does not finish her sentences, the showing is choppy, the outline
// stays"): the whole stage tour in a real browser with the silent test Nova (?nova=fake — mode events with realistic
// durations and a dry playback buffer mid-line, no sound, no ElevenLabs). Every step's screen opens and its module is
// outlined; no line starts before the one before it has ended and none is cut off; the prompt is typed and sent, the
// research question typed and not sent; "Approve and start" is pressed only with autoStart; the outline is gone at the
// end and on Esc.
interface Log {
  shows: string[];
  fake: { lines: { text: string; sent: number; start: number | null; end: number | null }[]; cut: unknown[]; muted: boolean; ended: boolean; activity: number };
  steps: { id: string; path: string; mark: string | null; at: number }[];
  approved: number;
  done: boolean;
}
const readLog = (page: Page) => page.evaluate(() => (window as unknown as { __harnovaStage?: Log }).__harnovaStage ?? null);

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  await stageTemplate(E2E_DB);
});

async function wake(page: Page, settings: Record<string, unknown>) {
  await page.addInitScript((s) => window.localStorage.setItem("harnova.stage", JSON.stringify(s)), { live: "", done: "", task: "", project: "", template: "", autoArm: false, ...settings });
  await page.goto("/home?stage=1&nova=fake");
  const panel = page.getByRole("region", { name: "Stage" });
  // prepared and checked: a live task that nothing has started
  await expect(panel.getByText("Ready.")).toBeVisible({ timeout: 20_000 });
  await expect(panel.getByLabel(/^Live task/)).toHaveValue(/^c_[a-z0-9]+$/);
  await panel.getByRole("button", { name: "Arm", exact: true }).click();
  await page.getByRole("button", { name: "Wake Nova now" }).click();
}

test("the whole tour: every screen and module, every line to its end, typed, sent, started by the stage, clean at the end", async ({ page }) => {
  test.setTimeout(360_000);
  const research: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === "/api/research") research.push(r.url());
  });
  await wake(page, { wait: 10, autoStart: true });
  // MANDAT_STAGE_SHOTS=<dir>: a screenshot of every step once its outline has landed (for a person to look at)
  const shots = process.env.MANDAT_STAGE_SHOTS;
  let seen = 0;
  const until = Date.now() + 330_000;
  for (;;) {
    const l = await readLog(page);
    if (l?.done || Date.now() > until) break;
    if (shots && l && l.steps.length > seen) {
      seen = l.steps.length;
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${shots}/${String(seen).padStart(2, "0")}-${l.steps[seen - 1]!.id}.png` });
    }
    await page.waitForTimeout(250);
  }
  if (shots) await page.screenshot({ path: `${shots}/99-end.png` });
  expect((await readLog(page))?.done).toBe(true);
  const log = (await readLog(page)) as Log;

  // no line was cut off, and each one started only after the one before it had ended
  expect(log.fake.cut).toEqual([]);
  const lines = log.fake.lines;
  for (let i = 1; i < lines.length; i++) {
    expect(lines[i]!.start, lines[i]!.text).not.toBeNull();
    expect(lines[i]!.sent, `"${lines[i]!.text}" after "${lines[i - 1]!.text}"`).toBeGreaterThanOrEqual(lines[i - 1]!.end ?? Number.POSITIVE_INFINITY);
  }
  // her reply to Simo was her own (no second go-ahead from the stage); the microphone is open again after the tour
  expect(lines.filter((l) => l.text === "С удоволствие. Гледайте екрана.")).toHaveLength(1);
  expect(log.fake.muted).toBe(false);

  // every step's screen and module
  const ids = log.steps.map((s) => s.id);
  // (Home's "next step" shows only when the app has one, and its line only then)
  for (const id of ["home", "start", "type", "send", "interview", "thinking", "research", "research-type", "projects", "memory", "models", "final", "oracle", "approve", "waiting", "handover"]) expect(ids, id).toContain(id);
  for (const s of log.steps) if (s.id !== "handover" && s.id !== "working") expect(s.mark, `${s.id} outlined`).not.toBeNull();
  const at = (id: string) => log.steps.find((s) => s.id === id)!;
  expect(at("home").path).toBe("/home");
  expect(at("research").path).toBe("/research?new=1");
  expect(at("models").path).toBe("/settings/models");
  // the prompt was typed and sent: a new conversation of its own, then the prepared task
  expect(at("interview").path).toMatch(/^\/\?chat=c_/);
  expect(at("final").path).toMatch(/^\/\?chat=c_stage/);
  expect(at("interview").path).not.toBe(at("final").path);
  // the research question was typed, never sent
  expect(research).toEqual([]);
  // autoStart: the stage pressed "Approve and start" once
  expect(log.approved).toBe(1);
  // D-821: one story — the hook first, the big words on the beats, the cursor that clicks, the agent's real time, the slate last
  expect(log.shows[0]).toBe("hook");
  expect(log.shows.at(-1)).toBe("slate");
  for (const w of ["kicker:ЗАДАЧА", "kicker:ИНТЕРВЮ", "kicker:СПЕЦИФИКАЦИЯ", "kicker:СКРИТИ ТЕСТОВЕ", "cursor", "click", "clock"]) expect(log.shows, w).toContain(w);
  expect(lines.some((l) => l.text === "Агентите пишат код. Кой го проверява?")).toBe(true);
  // the slate stays while Nova answers questions; nothing else of the show is left; Esc ends her and the slate
  await expect(page.locator("[data-stage-card='slate']")).toHaveCount(1);
  await expect(page.locator("[data-stage-cursor], [data-stage-clock], [data-stage-kicker]")).toHaveCount(0);
  expect(await page.locator("main").evaluate((m) => (m as HTMLElement).style.transform)).toBe("");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-stage-card]")).toHaveCount(0, { timeout: 1000 });

  // the end: no outline, no blur
  await expect(page.locator("[data-stage-spot]")).toHaveCount(0);
  await page.goto("/research");
  await expect(page.locator("textarea[data-stage='research-question']")).toHaveValue("");
  expect(TOUR_RESEARCH_QUESTION.length).toBeGreaterThan(10);
  expect(STAGE_TASK).toBeTruthy();
});

test("without autoStart she asks Simo to press it and the stage never presses; Esc ends her and the outline is gone", async ({ page }) => {
  test.setTimeout(300_000);
  await wake(page, { wait: 10, autoStart: false });
  await expect.poll(async () => (await readLog(page))?.steps.some((s) => s.id === "approve") ?? false, { timeout: 280_000, intervals: [1000] }).toBe(true);
  await expect.poll(async () => (await readLog(page))?.fake.lines.some((l) => /натисни „Одобри и започни“/.test(l.text) && l.start !== null) ?? false, { timeout: 20_000 }).toBe(true);
  await expect(page.locator("[data-stage-spot][data-visible='true']")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-stage-spot]")).toHaveCount(0, { timeout: 1000 });
  await expect(page.locator("[data-stage-card], [data-stage-cursor], [data-stage-clock], [data-stage-kicker]")).toHaveCount(0);
  expect(await page.locator("main").evaluate((m) => (m as HTMLElement).style.transform)).toBe("");
  const log = (await readLog(page)) as Log;
  expect(log.approved).toBe(0);
  expect(log.fake.ended).toBe(true);
  const n = log.fake.lines.length;
  await page.waitForTimeout(3000);
  expect(((await readLog(page)) as Log).fake.lines.length).toBe(n);
});
