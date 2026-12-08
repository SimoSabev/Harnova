import { expect, test } from "@playwright/test";
import { EMAIL, login } from "./fixtures";

// D-1053: a finished task opens on its verdict — the title, the word, the checks and the decision, without scrolling.
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, EMAIL.owner);
});

test("a task waiting for approval shows the verdict and the decision on opening", async ({ page }) => {
  await page.goto("/?task=t_seed_bugfix");
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
  const verdict = page.getByRole("region", { name: "Verdict" });
  await expect(verdict).toContainText("VERIFIED");
  await expect(verdict.getByRole("listitem").first()).toBeInViewport();
  await expect(verdict.getByRole("button", { name: "Approve the change" })).toBeInViewport();
});

// the other specs may have run the seeded failed task again by now, so this one asserts only where the page opens
test("a failed task opens on its verdict, not on the end of the page", async ({ page }) => {
  await page.goto("/?task=t_seed_failed");
  const verdict = page.getByRole("region", { name: "Verdict" });
  await expect(verdict.locator("p").first()).toBeInViewport();
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
});
