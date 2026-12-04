import { expect, test } from "@playwright/test";

// D-905: the home page's scroll story, the docs search and the copy button, in a real browser.
const STEPS = ["task", "sandbox", "checks", "verdict", "ledger"] as const;

for (const size of [{ width: 1280, height: 800 }, { width: 375, height: 760 }]) {
  test(`hero: the stage follows the step being read (${size.width}px)`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/");
    const stage = page.locator("[data-hero] [data-step]").first();
    await expect(stage).toHaveAttribute("data-step", "task");
    for (const step of STEPS) {
      await page.locator(`[data-hero-step="${step}"]`).evaluate((el) => el.scrollIntoView({ block: "center" }));
      await expect(stage).toHaveAttribute("data-step", step);
      await expect(page.locator(`[data-scene="${step}"]`)).toHaveAttribute("aria-hidden", "false");
    }
    // scrolling back brings the earlier scene back
    await page.locator('[data-hero-step="sandbox"]').evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(stage).toHaveAttribute("data-step", "sandbox");
  });
}

test("hero: with reduced motion nothing animates, the steps still change", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const scene = page.locator('[data-scene="verdict"]');
  expect(await scene.evaluate((el) => getComputedStyle(el).transitionDuration)).toMatch(/^0s/);
  await page.locator('[data-hero-step="verdict"]').evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(page.locator("[data-hero] [data-step]").first()).toHaveAttribute("data-step", "verdict");
});

test("docs search: typing finds a section, Enter opens the first result", async ({ page }) => {
  await page.goto("/docs/getting-started/");
  const box = page.getByRole("searchbox");
  await box.fill("canary");
  const results = page.locator("[data-search-results] a");
  await expect(results.first()).toBeVisible();
  await expect(page.locator('[data-search-results] a[href="/docs/how-it-works/#export"]')).toHaveCount(1);
  await box.press("Enter");
  await expect(page).toHaveURL(/\/docs\/.+/);
});

test("docs search in Bulgarian, and / focuses the box", async ({ page }) => {
  await page.goto("/bg/docs/verdicts/");
  await page.waitForLoadState("networkidle"); // the "/" key is the search box's once the page has hydrated
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox")).toBeFocused();
  await page.keyboard.type("пясъчник");
  await expect(page.locator("[data-search-results] a").first()).toHaveAttribute("href", /^\/bg\/docs\//);
});

test("copy button: copies the command and says so", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/docs/getting-started/");
  const block = page.locator("[data-code]").first();
  const code = (await block.locator("code").innerText()).trim();
  const button = block.locator('[data-copy="true"]');
  await button.click();
  await expect(button).toHaveAttribute("data-copied", "true");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);
});

test("docs on a phone: the page list opens from a button", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto("/docs/verdicts/");
  const menu = page.locator("details[data-docs-menu]");
  await expect(menu.locator("nav a").first()).toBeHidden();
  await menu.locator("summary").click();
  await expect(menu.locator('nav a[href="/docs/security/"]')).toBeVisible();
});
