import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import pg from "pg";
import { oracleHash, specHash } from "@mandat/contract";
import type { OracleManifest, Spec } from "@mandat/contract";
import { E2E_DB } from "../playwright.config";
import { EMAIL, login } from "./fixtures";

// D-845–D-852 (night before NETIT, part C): while Harnova is shown to a room (<html data-presenting="1"> and the event
// `harnova:presenting`, set by the stage) the screen is clean: no list of tasks, no account next to the agent, the spec
// as short lines, the exam as red points with a calm second-read note, a calm Home, the project's frame with its four
// markers; everyday pages are unchanged. Test data only (the disposable e2e database).
let chat = "";
let repo = "";
let before: { brief_hash: string | null; brief_approved_at: string | null } | null = null;

async function present(page: Page, on: boolean): Promise<void> {
  await page.evaluate((v) => {
    if (v) document.documentElement.dataset.presenting = "1";
    else delete document.documentElement.dataset.presenting;
    window.dispatchEvent(new CustomEvent("harnova:presenting", { detail: v }));
  }, on);
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const c = new pg.Client({ connectionString: E2E_DB });
  await c.connect();
  try {
    const owner = (await c.query<{ id: string }>("select id from auth.users where email = $1", [EMAIL.owner])).rows[0]?.id;
    const r = (await c.query<{ id: string; org_id: string; brief_hash: string | null; brief_approved_at: string | null }>("select id, org_id, brief_hash, brief_approved_at from public.repos order by created_at limit 1")).rows[0];
    if (!owner || !r) throw new Error("the e2e seed has no owner or repo");
    repo = r.id;
    before = { brief_hash: r.brief_hash, brief_approved_at: r.brief_approved_at };
    await c.query("update public.repos set brief_hash = $2, brief_approved_at = now() where id = $1", [repo, `sha256:${"c".repeat(64)}`]);
    const spec: Spec = {
      goal: "Dual prices in euro and lev.",
      product: "The shop shows every price in euro and in lev.",
      criteria: [
        { id: "AC-1", when: "a product's price is shown (on the product page and in the cart)", shall: "the system shows it in euro and in lev at the fixed rate; nothing else changes", proof: "tests" },
        { id: "AC-2", when: "a price in lev is rounded", shall: "it is rounded to the cent", proof: "tests" },
      ],
      unchanged: ["The cart adds up as before."],
      out_of_scope: ["Paying in euro."],
      profile: "feature",
    };
    const hash = specHash(spec);
    const manifest: OracleManifest = {
      spec_hash: hash,
      hidden_tests: [{ path: "src/__hidden__/dual-price.test.ts", sha256: `sha256:${"a".repeat(64)}` }],
      red_on_base: [{ criterion_id: "AC-1", red: true }, { criterion_id: "AC-2", red: true }],
      titles: [{ id: "AC-1", title: "shows euro and lev", masked: false }, { id: "AC-1", title: "uses the fixed rate", masked: false }, { id: "AC-2", title: "rounds to the cent", masked: false }],
    };
    chat = `c_present${Date.now().toString(36)}`;
    await c.query(
      `insert into public.conversations (id, org_id, repo_id, created_by, agent, budget_usd, expires_at, status, phase, purpose, profile, spec, spec_hash, spec_ready, approved_spec, approved_spec_hash, approved_by, approved_at)
       values ($1, $2, $3, $4, 'claude@lichno', 5, now() + interval '2 hours', 'idle', 'conversation', 'task', 'feature', $5::jsonb, $6, true, $5::jsonb, $6, $4, now())`,
      [chat, r.org_id, repo, owner, JSON.stringify(spec), hash],
    );
    await c.query("insert into public.conversation_turns (org_id, conversation_id, seq, kind, data) values ($1, $2, 0, 'human', $3::jsonb), ($1, $2, 1, 'spec', $4::jsonb)", [
      r.org_id, chat, JSON.stringify({ text: "Dual prices" }), JSON.stringify({ spec, hash, ready: true, unknown: [], untestable: [] }),
    ]);
    await c.query(
      `insert into public.oracles (id, org_id, repo_id, conversation_id, spec_hash, status, red_on_base, manifest, oracle_hash, hidden_version, created_by, review_status)
       values ($1, $2, $3, $4, $5, 'ready', $6::jsonb, $7::jsonb, $8, 1, $9, 'unavailable')`,
      [`o_present${Date.now().toString(36)}`, r.org_id, repo, chat, hash, JSON.stringify(manifest.red_on_base), JSON.stringify(manifest), oracleHash(manifest), owner],
    );
  } finally {
    await c.end();
  }
});

test.afterAll(async () => {
  // the other specs see the project as it was
  const c = new pg.Client({ connectionString: E2E_DB });
  await c.connect();
  await c.query("update public.repos set brief_hash = $2, brief_approved_at = $3 where id = $1", [repo, before?.brief_hash ?? null, before?.brief_approved_at ?? null]);
  await c.end();
});

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "lang", value: "bg", url: baseURL ?? "http://localhost:3100" }]);
});

test("the conversation: no task list, no account, short spec, the exam as red points, a calm second read", async ({ page }) => {
  await login(page, EMAIL.owner);
  await page.goto(`/?chat=${chat}`);
  const spec = page.locator("[data-stage='spec']");
  // everyday: the list of tasks, the account's name, the criteria in EARS words, the oracle's grid
  await expect(page.getByRole("complementary", { name: "Задачи" })).toBeVisible();
  await expect(page.getByText("Claude · lichno")).toBeVisible();
  await expect(spec.getByText(/^КОГА .* СИСТЕМАТА ТРЯБВА/).first()).toBeVisible();
  await expect(page.locator("[data-stage='oracle-red']")).toHaveCount(0);

  await present(page, true);
  await expect(page.getByRole("complementary", { name: "Задачи" })).toBeHidden();
  await expect(page.getByText("Claude · абонамент")).toBeVisible();
  await expect(page.getByText("lichno")).toHaveCount(0);
  // the criteria as short lines (the EARS words and the bracketed details gone), the full text one click away
  await expect(spec.getByText("Когато").first()).toBeVisible();
  await expect(spec).toContainText("a product's price is shown → shows it in euro and in lev at the fixed rate");
  await expect(spec).not.toContainText("(on the product page");
  await spec.getByRole("button", { name: "Покажи всичко" }).click();
  await expect(spec.getByText(/^КОГА .* СИСТЕМАТА ТРЯБВА/).first()).toBeVisible();
  // the exam: each criterion red on the old code, a dot per hidden test, the count; the second read calm and honest
  const red = page.locator("[data-stage='oracle-red']");
  await expect(red).toBeVisible();
  await expect(red).toContainText("2 от 2 критерия са червени на стария код");
  await expect(red).toContainText("3 скрити теста са червени на стария код");
  await expect(red.getByText("червен на стария код", { exact: true })).toHaveCount(2);
  const note = page.getByRole("note").filter({ hasText: "Втори прочит" });
  await expect(note).toBeVisible();
  await expect(note).toContainText("никога не спира работата");
  await expect(note).not.toHaveClass(/warn|bad/);

  // off again: everyday as before
  await present(page, false);
  await expect(page.getByRole("complementary", { name: "Задачи" })).toBeVisible();
  await expect(page.getByText("Claude · lichno")).toBeVisible();
});

test("Home: a calm block with the ready projects, no counts", async ({ page }) => {
  await login(page, EMAIL.owner);
  await page.goto("/home");
  await expect(page.locator("[data-home-widget='pulse']")).toBeVisible();
  await present(page, true);
  const next = page.locator("[data-stage='home-next']");
  await expect(next).toBeVisible();
  await expect(next.getByRole("link", { name: "Рамката му" })).toHaveAttribute("href", `/harness?repo=${repo}`);
  await expect(page.locator("[data-home-widget]")).toHaveCount(0);
});

test("the project page: one project, its frame in four marked blocks", async ({ page }) => {
  await login(page, EMAIL.owner);
  await page.goto(`/harness?repo=${repo}`);
  await expect(page.locator("[data-stage='project-brief']")).toBeHidden();
  await present(page, true);
  for (const id of ["project-brief", "project-rules", "project-profile", "project-plan"]) {
    await expect(page.locator(`[data-stage='${id}']`), id).toHaveCount(1);
    await expect(page.locator(`[data-stage='${id}']`), id).toBeVisible();
  }
  await expect(page.getByText("Рамката на проекта", { exact: true })).toBeVisible();
});

// The box's agent from the address (agent=…) is chosen by lib/chat.ts boxAgent (unit tests in chat.test.ts): the e2e app
// has no `mandat local`, so its box offers no agent at all. Here: the address with agent= opens the box for the project.
test("the address with agent=… opens the box for the project", async ({ page }) => {
  await login(page, EMAIL.owner);
  await page.goto(`/?repo=${repo}&agent=fake:skip-test`);
  await expect(page.getByLabel("Какво да направи агентът")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Проект/ })).toBeVisible();
  // D-846: a room never sees "sign in to run an agent" (here the e2e app has no agent; on the stage it has)
  await expect(page.getByRole("link", { name: "Влез в акаунт, за да пуснеш агент" })).toBeVisible();
  await present(page, true);
  await expect(page.getByRole("link", { name: "Влез в акаунт, за да пуснеш агент" })).toBeHidden();
});
