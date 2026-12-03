import { mkdirSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import pg from "pg";
import { E2E_DB } from "../playwright.config";
import { EMAIL, login } from "./fixtures";

// D-881 (Simo 3.12.2026: "how will I navigate with over 500 tasks?"): above the task list's three groups a search by
// title and a project picker narrow all of them; with a filter on the done group is not folded; the picked project is
// remembered on this device; on a project's page the older done tasks open on a click. A second project with eleven
// done tasks is added for this file and removed after it (the disposable e2e database).
const BAKERY = "d0000000-0000-4000-8000-0000000000b2";
const N = 11;
const db = async <T>(f: (c: pg.Client) => Promise<T>): Promise<T> => {
  const c = new pg.Client({ connectionString: E2E_DB });
  await c.connect();
  try {
    return await f(c);
  } finally {
    await c.end();
  }
};

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  await db(async (c) => {
    await c.query("insert into public.repos (id, org_id, provider, full_name, remote_url, default_branch) select $1::uuid, org_id, 'local', 'mandat-demo/bakery', 'file:///tmp/e2e-bakery.git', 'main' from public.repos order by created_at limit 1", [BAKERY]);
    for (let i = 1; i <= N; i++) {
      await c.query(`insert into public.tasks (id, org_id, repo_id, type, agent, text, state, wait_reason, usd, minutes, effective_level, last_result, outcome_decided)
        select $1, org_id, $2::uuid, type, agent, $3, state, wait_reason, usd, minutes, effective_level, last_result, outcome_decided from public.tasks where id = 't_seed_css'`, [`t_e2e_bake_${String(i).padStart(2, "0")}`, BAKERY, `Bakery task ${String(i).padStart(2, "0")}: bake the bread`]);
    }
  });
});
test.afterAll(async () => {
  await db(async (c) => {
    await c.query("delete from public.tasks where repo_id = $1::uuid", [BAKERY]);
    await c.query("delete from public.repos where id = $1::uuid", [BAKERY]);
  });
});

const list = (page: Page) => page.getByRole("navigation", { name: "Tasks" });
const bakery = (page: Page) => list(page).getByRole("link", { name: /Bakery task/ });
/** a row of the seed's own project (its running task) */
const shop = (page: Page) => list(page).getByRole("link", { name: /README/ });

test("the list: a search by title and a project picker narrow the three groups", async ({ page }) => {
  await login(page, EMAIL.approver);
  await page.goto("/");
  const nav = list(page);
  const search = nav.getByRole("searchbox", { name: "Search tasks" });
  // without a filter the list is as before: the groups in the order of action, the done one folded to its first few
  await expect(nav.getByRole("heading", { name: /^Waiting for you/ })).toBeVisible();
  await expect(nav.getByRole("heading", { name: /^Running/ })).toBeVisible();
  await expect(nav.getByRole("heading", { name: /^Done/ })).toBeVisible();
  await expect(bakery(page)).toHaveCount(8);
  await expect(shop(page)).toHaveCount(1);
  await expect(nav.getByRole("button", { name: /^Show \d+ more done$/ })).toBeVisible();

  // typing narrows every group; the done group is not folded and its number follows the filter
  await search.fill("bakery task");
  await expect(bakery(page)).toHaveCount(N);
  await expect(shop(page)).toHaveCount(0);
  await expect(nav.getByRole("heading", { name: /^Waiting for you/ })).toHaveCount(0);
  await expect(nav.getByRole("heading", { name: /^Done/ })).toContainText(String(N));
  await expect(nav.getByRole("button", { name: /more done$/ })).toHaveCount(0);
  await expect(nav.getByRole("status")).toHaveText(`Tasks found: ${N}`);
  // every word, in any order
  await search.fill("07 BAKERY");
  await expect(bakery(page)).toHaveCount(1);
  // nothing found is said in one line, with the way back
  await search.fill("no such task anywhere");
  await expect(nav.getByRole("status")).toHaveText("No task matches.");
  await expect(nav.getByRole("link", { name: /Bakery|README/ })).toHaveCount(0);
  await nav.getByRole("button", { name: "Show all" }).click();
  await expect(search).toHaveValue("");
  await expect(shop(page)).toHaveCount(1);
  // Escape empties the field from the keyboard
  await search.fill("bakery");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(bakery(page)).toHaveCount(8);

  // the picker: all projects, then each project that has tasks; picked from the keyboard
  const picker = nav.getByRole("button", { name: /^Project/ });
  await expect(picker).toContainText("All projects");
  await picker.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option")).toHaveText(["All projects", "bakery", "shop"]);
  await page.getByRole("option", { name: "bakery" }).click();
  await expect(picker).toContainText("bakery");
  await expect(bakery(page)).toHaveCount(N);
  await expect(shop(page)).toHaveCount(0);
  // the words narrow within the project
  await search.fill("03");
  await expect(bakery(page)).toHaveCount(1);
  await search.fill("");
  // the project is remembered on this device
  await page.reload();
  await expect(list(page).getByRole("button", { name: /^Project/ })).toContainText("bakery");
  await expect(bakery(page)).toHaveCount(N);
  await expect(shop(page)).toHaveCount(0);
  // back to all projects: the list as it was
  await list(page).getByRole("button", { name: /^Project/ }).click();
  await page.getByRole("option", { name: "All projects" }).click();
  await expect(shop(page)).toHaveCount(1);
  await expect(bakery(page)).toHaveCount(8);
});

test("a project's page: its older done tasks open on a click", async ({ page }) => {
  await login(page, EMAIL.approver);
  await page.goto(`/projects/${BAKERY}`);
  await expect(page.getByRole("heading", { name: "bakery", level: 1 })).toBeVisible();
  const rows = page.getByRole("main").getByRole("link", { name: /Bakery task/ });
  await expect(rows).toHaveCount(8);
  await page.getByRole("button", { name: `Show ${N - 8} more done` }).click();
  await expect(rows).toHaveCount(N);
  await page.getByRole("button", { name: "Show fewer" }).click();
  await expect(rows).toHaveCount(8);
});

// the list with a filter on, in both themes: axe finds nothing serious; MANDAT_SHOTS=<folder> keeps a picture of each
for (const scheme of ["light", "dark"] as const) {
  test(`the filtered list is accessible (${scheme})`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "theme", value: scheme, url: baseURL ?? "http://localhost:3000" }]);
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page, EMAIL.approver);
    await page.goto("/");
    const nav = list(page);
    const check = async (name: string) => {
      // the picker's list fades in over the rows; half-way through, a row's time shows through it and axe measures
      // that mix, so the look is checked once nothing moves
      await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
      const r = await new AxeBuilder({ page }).include("aside").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${name}: ${v.id} — ${v.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`)).toEqual([]);
      const dir = process.env.MANDAT_SHOTS;
      if (dir) {
        mkdirSync(dir, { recursive: true });
        await page.screenshot({ path: path.join(dir, `${name}-${scheme}.png`), clip: { x: 0, y: 0, width: 760, height: 800 } });
      }
    };
    await check("list");
    await nav.getByRole("searchbox", { name: "Search tasks" }).fill("bake");
    await expect(bakery(page)).toHaveCount(N);
    await bakery(page).first().hover();
    await check("list-search");
    await nav.getByRole("searchbox", { name: "Search tasks" }).fill("");
    await nav.getByRole("button", { name: /^Project/ }).click();
    await expect(page.getByRole("option", { name: "bakery" })).toBeVisible();
    await check("list-picker-open");
    await page.getByRole("option", { name: "bakery" }).click();
    await expect(shop(page)).toHaveCount(0);
    await check("list-project");
    await nav.getByRole("searchbox", { name: "Search tasks" }).fill("nothing like this");
    await expect(nav.getByRole("status")).toHaveText("No task matches.");
    await check("list-empty");
  });
}
