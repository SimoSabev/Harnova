import { expect, test } from "@playwright/test";
import pg from "pg";
import { E2E_DB } from "../playwright.config";
import { EMAIL, login } from "./fixtures";

// D-1053: a finished task opens on its verdict — the title, the word, the checks and the decision, without scrolling.
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, EMAIL.owner);
});

// inbox.spec and lang-bg.spec approve both seeded HELD cards before this file runs, so the decision test makes its own
// HELD copy of the seeded bugfix (its checks stay on t_seed_bugfix) (as global-setup makes t_seed_mobile) and removes it after, so no other spec's counts change
const own = "t_seed_verdict";
const sql = async (f: (c: pg.Client) => Promise<unknown>): Promise<void> => {
  const c = new pg.Client({ connectionString: E2E_DB });
  await c.connect();
  try { await f(c); } finally { await c.end(); }
};
test.beforeAll(async () => sql(async (c) => {
  await c.query(`insert into public.tasks (id, org_id, repo_id, type, agent, text, state, wait_reason, usd, minutes, effective_level, last_result)
    select $1, org_id, repo_id, type, agent, text, 'HELD', 'approval', usd, minutes, effective_level, last_result from public.tasks where id = 't_seed_bugfix'`, [own]);
  await c.query(`insert into public.changesets (org_id, task_id, base_sha, tree_sha, diff_hash, integrity, effective_level, requires_second_factor, approval_needed, head_sha, risk_class)
    select org_id, $1, base_sha, tree_sha, diff_hash, integrity, effective_level, false, true, repeat('7', 40), risk_class from public.changesets where task_id = 't_seed_bugfix'`, [own]);
}));
test.afterAll(async () => sql(async (c) => {
  await c.query("delete from public.changesets where task_id = $1", [own]);
  await c.query("delete from public.tasks where id = $1", [own]);
}));

test("a finished task opens on its title, word and checks", async ({ page }) => {
  await page.goto("/?task=t_seed_bugfix");
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
  const verdict = page.getByRole("region", { name: "Verdict" });
  await expect(verdict).toContainText("VERIFIED");
  await expect(verdict.getByRole("listitem").first()).toBeInViewport();
});

test("a task waiting for approval shows the decision on opening", async ({ page }) => {
  await page.goto(`/?task=${own}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
  const verdict = page.getByRole("region", { name: "Verdict" });
  await expect(verdict).toContainText("VERIFIED");
  await expect(verdict.getByRole("button", { name: "Approve the change" })).toBeInViewport();
});

// the other specs may have run the seeded failed task again by now, so this one asserts only where the page opens
test("a failed task opens on its verdict, not on the end of the page", async ({ page }) => {
  await page.goto("/?task=t_seed_failed");
  const verdict = page.getByRole("region", { name: "Verdict" });
  await expect(verdict.locator("p").first()).toBeInViewport();
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
});
