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
// remembered on this device; on a project's page the older done tasks open on a click.
// D-883 (Simo 3.12.2026: "yes, lift it"): with a filter on the list asks the server, so the search and the picker reach
// what the page's own list (the newest 100 rows, closed tasks of the last week) does not hold. For this file a second
// project gets eleven done tasks and one closed a month ago; a third only tasks closed over two months ago, more of
// them than the page's whole list holds. All removed after it (the disposable e2e database).
const BAKERY = "d0000000-0000-4000-8000-0000000000b2";
const ARCHIVE = "d0000000-0000-4000-8000-0000000000b3";
/** the bakery's tasks in the page's own list */
const N = 11;
/** and with the one closed a month ago, which only the server finds */
const ALL = N + 1;
/** the archive's tasks, none of them in the page's own list; the oldest is past the first hundred of any order */
const OLD = 120;
/** a done group opens a page at a time (lib/side-list.ts DONE_STEP) */
const PAGE = 100;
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
    const old = `insert into public.tasks (id, org_id, repo_id, type, agent, text, state, wait_reason, usd, minutes, effective_level, last_result, outcome_decided, updated_at)
      select $1, org_id, $2::uuid, type, agent, $3, state, wait_reason, usd, minutes, effective_level, last_result, outcome_decided, now() - make_interval(days => $4::int) from public.tasks where id = 't_seed_css'`;
    await c.query(old, ["t_e2e_bake_00", BAKERY, "Bakery task 00: the oldest loaf", 30]);
    await c.query("insert into public.repos (id, org_id, provider, full_name, remote_url, default_branch) select $1::uuid, org_id, 'local', 'mandat-demo/archive', 'file:///tmp/e2e-archive.git', 'main' from public.repos order by created_at limit 1", [ARCHIVE]);
    await c.query(`insert into public.tasks (id, org_id, repo_id, type, agent, text, state, wait_reason, usd, minutes, effective_level, last_result, outcome_decided, updated_at)
      select 't_e2e_arch_' || lpad(i::text, 3, '0'), s.org_id, $1::uuid, s.type, s.agent, 'Archive task ' || lpad(i::text, 3, '0') || ': the summer sale banner', s.state, s.wait_reason, s.usd, s.minutes, s.effective_level, s.last_result, s.outcome_decided, now() - make_interval(days => 60 + i)
      from public.tasks s, generate_series(1, $2::int) i where s.id = 't_seed_css'`, [ARCHIVE, OLD]);
  });
});
test.afterAll(async () => {
  await db(async (c) => {
    await c.query("delete from public.tasks where repo_id in ($1::uuid, $2::uuid)", [BAKERY, ARCHIVE]);
    await c.query("delete from public.repos where id in ($1::uuid, $2::uuid)", [BAKERY, ARCHIVE]);
  });
});

const list = (page: Page) => page.getByRole("navigation", { name: "Tasks" });
const bakery = (page: Page) => list(page).getByRole("link", { name: /Bakery task/ });
/** a row of the seed's own project (its running task) */
const shop = (page: Page) => list(page).getByRole("link", { name: /README/ });
const archive = (page: Page) => list(page).getByRole("link", { name: /Archive task/ });

// D-885 (Simo 4.12.2026): the list opens by project; each project is a section that opens and closes. Inside it the rows
// keep the order of action; a project with only done work starts closed, the one that runs open.
test("the list by project: a section per project that opens and closes, remembered", async ({ page }) => {
  await login(page, EMAIL.approver);
  await page.goto("/");
  const nav = list(page);
  await expect(nav.getByRole("button", { name: "By project" })).toHaveAttribute("aria-pressed", "true");
  const head = (name: string) => nav.getByRole("button", { name: new RegExp(`^${name}\\b`) });
  // the seed's project runs a task: open; the bakery has only done work: closed, its rows not drawn
  await expect(head("shop")).toHaveAttribute("aria-expanded", "true");
  await expect(shop(page)).toHaveCount(1);
  await expect(head("bakery")).toHaveAttribute("aria-expanded", "false");
  await expect(bakery(page)).toHaveCount(0);
  // opened: its first few done rows, the rest on a click
  await head("bakery").click();
  await expect(bakery(page)).toHaveCount(5);
  await nav.getByRole("button", { name: `Show ${N - 5} more done` }).click();
  await expect(bakery(page)).toHaveCount(N);
  // the open section is remembered on this device
  await page.reload();
  await expect(head("bakery")).toHaveAttribute("aria-expanded", "true");
  // closing hides its rows again
  await head("bakery").click();
  await expect(bakery(page)).toHaveCount(0);
  // a search opens every section that has a match
  await nav.getByRole("searchbox", { name: "Search tasks" }).fill("bakery task");
  await expect(bakery(page)).toHaveCount(ALL);
  await nav.getByRole("searchbox", { name: "Search tasks" }).fill("");
  // the order of action is one click away, and remembered
  await nav.getByRole("button", { name: "By action" }).click();
  await expect(nav.getByRole("heading", { name: /^Done/ })).toBeVisible();
  await page.reload();
  await expect(list(page).getByRole("button", { name: "By action" })).toHaveAttribute("aria-pressed", "true");
});

test("the list: a search by title and a project picker narrow the three groups", async ({ page }) => {
  await login(page, EMAIL.approver);
  await page.goto("/");
  const nav = list(page);
  // D-885: the three groups are the list's order of action
  await nav.getByRole("button", { name: "By action" }).click();
  const search = nav.getByRole("searchbox", { name: "Search tasks" });
  // without a filter the list is as before: the groups in the order of action, the done one folded to its first few
  await expect(nav.getByRole("heading", { name: /^Waiting for you/ })).toBeVisible();
  await expect(nav.getByRole("heading", { name: /^Running/ })).toBeVisible();
  await expect(nav.getByRole("heading", { name: /^Done/ })).toBeVisible();
  await expect(bakery(page)).toHaveCount(8);
  await expect(shop(page)).toHaveCount(1);
  await expect(nav.getByRole("button", { name: /^Show \d+ more done$/ })).toBeVisible();

  // a task closed a month ago is not in the page's own list
  await expect(nav.getByRole("link", { name: /oldest loaf/ })).toHaveCount(0);

  // typing narrows every group; the done group is not folded and its number follows the filter; the server adds the
  // old task the page's own list does not hold
  await search.fill("bakery task");
  await expect(bakery(page)).toHaveCount(ALL);
  await expect(shop(page)).toHaveCount(0);
  await expect(nav.getByRole("heading", { name: /^Waiting for you/ })).toHaveCount(0);
  await expect(nav.getByRole("heading", { name: /^Done/ })).toContainText(String(ALL));
  await expect(nav.getByRole("button", { name: /more done$/ })).toHaveCount(0);
  await expect(nav.getByRole("status")).toHaveText(`Tasks found: ${ALL}`);
  // every word, in any order
  await search.fill("07 BAKERY");
  await expect(bakery(page)).toHaveCount(1);
  // a task only the server has: found, and it opens
  await search.fill("oldest loaf");
  await expect(nav.getByRole("status")).toHaveText("Tasks found: 1");
  await expect(nav.getByRole("link", { name: /Bakery task 00: the oldest loaf/ })).toHaveAttribute("href", "/?task=t_e2e_bake_00");
  // and the oldest task of all, past the first hundred rows of any list
  await search.fill(`banner ${OLD}`);
  await expect(archive(page)).toHaveCount(1);
  await expect(archive(page)).toHaveAttribute("href", `/?task=t_e2e_arch_${OLD}`);
  // many found: the done group shows a page of them, the rest open a page at a time
  await search.fill("summer sale");
  await expect(nav.getByRole("status")).toHaveText(`Tasks found: ${OLD}`);
  await expect(archive(page)).toHaveCount(PAGE);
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
  // a project whose only task is two months old is there too: the picker names every project that has tasks
  await expect(page.getByRole("option")).toHaveText(["All projects", "archive", "bakery", "shop"]);
  await page.getByRole("option", { name: "archive" }).click();
  await expect(nav.getByRole("heading", { name: /^Done/ })).toContainText(String(OLD));
  await expect(archive(page)).toHaveCount(PAGE);
  await expect(bakery(page)).toHaveCount(0);
  await expect(shop(page)).toHaveCount(0);
  await expect(nav.getByRole("link", { name: new RegExp(`Archive task ${OLD}`) })).toHaveCount(0);
  await nav.getByRole("button", { name: `Show ${OLD - PAGE} more done` }).click();
  await expect(archive(page)).toHaveCount(OLD);
  await expect(nav.getByRole("link", { name: new RegExp(`Archive task ${OLD}`) })).toHaveCount(1);
  await picker.click();
  await page.getByRole("option", { name: "bakery" }).click();
  await expect(picker).toContainText("bakery");
  await expect(bakery(page)).toHaveCount(ALL);
  await expect(shop(page)).toHaveCount(0);
  // the words narrow within the project
  await search.fill("03");
  await expect(bakery(page)).toHaveCount(1);
  await search.fill("");
  // the project is remembered on this device
  await page.reload();
  await expect(list(page).getByRole("button", { name: /^Project/ })).toContainText("bakery");
  await expect(bakery(page)).toHaveCount(ALL);
  await expect(shop(page)).toHaveCount(0);
  // back to all projects: the list as it was
  await list(page).getByRole("button", { name: /^Project/ }).click();
  await page.getByRole("option", { name: "All projects" }).click();
  await expect(shop(page)).toHaveCount(1);
  await expect(bakery(page)).toHaveCount(8);
});

test("the server does not answer: the page's own rows are searched, and that is said", async ({ page }) => {
  await login(page, EMAIL.approver);
  await page.goto("/");
  await page.route("**/api/tasks/list**", (r) => r.abort());
  const nav = list(page);
  await nav.getByRole("searchbox", { name: "Search tasks" }).fill("bakery task");
  await expect(nav.getByRole("alert")).toHaveText("Only the newest tasks were searched. The older ones could not be reached.");
  await expect(bakery(page)).toHaveCount(N);
  await nav.getByRole("searchbox", { name: "Search tasks" }).fill("");
  await expect(nav.getByRole("alert")).toHaveCount(0);
});

test("a project's page: its older done tasks open on a click", async ({ page }) => {
  await login(page, EMAIL.approver);
  await page.goto(`/projects/${BAKERY}`);
  await expect(page.getByRole("heading", { name: "bakery", level: 1 })).toBeVisible();
  const rows = page.getByRole("main").getByRole("link", { name: /Bakery task/ });
  await expect(rows).toHaveCount(8);
  // the one closed a month ago is among them: the project's page reads the whole list
  await page.getByRole("button", { name: `Show ${ALL - 8} more done` }).click();
  await expect(rows).toHaveCount(ALL);
  await expect(page.getByRole("main").getByRole("link", { name: /the oldest loaf/ })).toBeVisible();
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
    await expect(bakery(page)).toHaveCount(ALL);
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
