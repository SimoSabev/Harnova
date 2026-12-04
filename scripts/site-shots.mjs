#!/usr/bin/env node
// E9g B step 7 (D-378): the real UI screenshots of the docs site (apps/site/public/shots), in English and Bulgarian, in
// the dark and the light theme. The screens are listed once, in apps/site/shots.json.
//
//   pnpm build && node scripts/site-shots.mjs                       # default: a disposable database with the demo seed
//   node scripts/site-shots.mjs --url http://127.0.0.1:3000         # against a running `pnpm local`
//
// Default mode: the same web server `pnpm local` runs (`next start` of apps/web, the local owner instead of a login,
// D-368) on its own port, against a throw-away database `mandat_shots` on the local Postgres (127.0.0.1:54329, the
// container `pnpm local` starts) with the demo seed (tasks, verdicts) and the labelled sample (apps/web/src/lib/sample.ts).
// Why not the database of `pnpm local`: it holds the person's own tasks and repos, which must not end up in images
// committed to the repo. The web server gets no API key and no KEK; nothing is sent anywhere.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SiteShotList } from "../packages/contract/dist/index.js";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SHOT_LANGS = /** @type {const} */ (["en", "bg"]);
export const SHOT_THEMES = /** @type {const} */ (["dark", "light"]);
const SHOTS_PORT = 3210;
const DEFAULT_DB = "postgresql://postgres:postgres@127.0.0.1:54329/mandat_shots";

/** @param {string} name @param {string} lang @param {string} theme */
export function shotFile(name, lang, theme) {
  return `${name}-${lang}-${theme}.png`;
}

/** @param {{ name: string, route: string }[]} shots */
export function shotPlan(shots) {
  return shots.flatMap((s) => {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s.name)) throw new Error(`site-shots: bad name ${s.name}`);
    if (!s.route.startsWith("/") || s.route.startsWith("//")) throw new Error(`site-shots: route must be a local path: ${s.route}`);
    return SHOT_LANGS.flatMap((lang) => SHOT_THEMES.map((theme) => ({ name: s.name, route: s.route, lang, theme, file: shotFile(s.name, lang, theme) })));
  });
}

/** The throw-away database: only a name that starts with mandat_shots is ever dropped. @param {string} url */
export function safeDbName(url) {
  const name = new URL(url).pathname.slice(1);
  if (!/^mandat_shots[a-z0-9_]*$/.test(name)) throw new Error(`site-shots: refusing to reset database ${name}`);
  return name;
}

/**
 * The web server's env: PATH and HOME, the database and the local owner (D-368). No API key, no KEK, no dev login.
 * @param {Record<string, string | undefined>} env @param {{ dbUrl: string, owner: string }} o
 */
export function shotsWebEnv(env, o) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const k of ["PATH", "HOME"]) if (env[k] !== undefined) out[k] = /** @type {string} */ (env[k]);
  return { ...out, MANDAT_DB_URL: o.dbUrl, MANDAT_LOCAL_OWNER: o.owner, NEXT_TELEMETRY_DISABLED: "1" };
}

/** @param {string[]} argv @returns {{ url: string | undefined, out: string | undefined }} */
export function parseArgs(argv) {
  /** @type {{ url: string | undefined, out: string | undefined }} */
  const o = { url: undefined, out: undefined };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const key = flag === "--url" ? "url" : flag === "--out" ? "out" : null;
    if (!key) throw new Error(`site-shots: unknown argument ${flag}`);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(`site-shots: ${flag} needs a value`);
    if (key === "url" && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?\/?$/.test(v)) throw new Error(`site-shots: --url must be a loopback address (the local harness): ${v}`);
    o[key] = v;
  }
  return o;
}

// D-905: the demo seed writes its tasks in Bulgarian; the English shots show them in English. The night page needs a
// planned night and a finished one to show anything (D-384 took the app's samples away). Only the throw-away database
// gets these, never the database of `pnpm local` (--url mode writes nothing).
const TASKS_EN = {
  t_seed_feature: "Add the SAVE10 discount code to the cart",
  t_seed_bugfix: "Fix the VAT rounding in the total",
  t_seed_failed: "Make the 10% discount test pass",
  t_seed_css: "Raise the contrast of the Buy button",
  t_seed_docs: "Describe the discount code in the README",
};
const NIGHT_TEXTS = {
  en: ["Add a test for an empty cart", "Show the discount line on the receipt", "Round the shipping price to cents", "Rename totalPrice to total in cart.ts", "Describe the checkout steps in the README"],
  bg: ["Добави тест за празна количка", "Покажи реда с отстъпката в бележката", "Закръгли цената на доставката до стотинки", "Преименувай totalPrice на total в cart.ts", "Опиши стъпките на поръчката в README"],
};
const LAST_TEXTS = {
  en: ["Fix the free shipping limit", "Add a test for two discount codes", "Make the price format follow the locale", "Remove the old coupon field"],
  bg: ["Поправи прага за безплатна доставка", "Добави тест за два кода за отстъпка", "Форматът на цената да следва езика", "Махни старото поле за купон"],
};

/** The texts of the scene in a language; for bg the tasks keep the seed's own titles. @param {"en" | "bg"} lang */
export function sceneTexts(lang) {
  return lang === "en" ? { tasks: TASKS_EN, night: NIGHT_TEXTS.en, last: LAST_TEXTS.en, diff: "(demo)" } : { tasks: {}, night: NIGHT_TEXTS.bg, last: LAST_TEXTS.bg, diff: "(демо)" };
}

/** Tonight's planned shift (23:00, eight hours) and the one that ended this morning, in local time. @param {Date} now */
export function nightScene(now) {
  const start = new Date(now);
  start.setHours(23, 0, 0, 0);
  if (start.getTime() <= now.getTime()) start.setDate(start.getDate() + 1);
  const lastEnd = new Date(now);
  lastEnd.setHours(7, 0, 0, 0);
  if (lastEnd.getTime() > now.getTime()) lastEnd.setDate(lastEnd.getDate() - 1);
  const h = 3600_000;
  return {
    rules: { auto_merge: { min_level: 2, max_lines: 200 }, on_fail: "retry_then_park", retries: 1, same_file: "wait", forbid_tools: ["bash:curl *", "mcp:stripe.*"] },
    planned: { starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 8 * h).toISOString(), budget_usd: 18 },
    queue: [
      { type: "bugfix", risk: "low", est_minutes: 20, est_usd: 1.5 },
      { type: "feature", risk: "medium", est_minutes: 45, est_usd: 4 },
      { type: "bugfix", risk: "low", est_minutes: 25, est_usd: 2 },
      { type: "free", risk: "low", est_minutes: 15, est_usd: 1 },
      { type: "docs", risk: "low", est_minutes: 20, est_usd: 1.2 },
    ],
    last: { starts_at: new Date(lastEnd.getTime() - 8 * h).toISOString(), ends_at: lastEnd.toISOString(), budget_usd: 15, spent_usd: 9.4, statuses: ["merged", "merged", "waiting", "failed"] },
  };
}

/** Writes the night scene into the throw-away database. @param {{ query: Function }} c @param {string} org @param {string} owner */
async function seedNightScene(c, org, owner) {
  const n = nightScene(new Date());
  const repo = (await c.query("select id::text as id from public.repos where org_id = $1::uuid order by created_at limit 1", [org])).rows[0]?.id;
  const shift = async (s, status, spent, report) =>
    (await c.query("insert into public.night_shifts (org_id, starts_at, ends_at, budget_usd, spent_usd, status, rules, report, created_by) values ($1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::uuid) returning id::text as id", [org, s.starts_at, s.ends_at, s.budget_usd, spent, status, JSON.stringify(n.rules), report, owner])).rows[0].id;
  const planned = await shift(n.planned, "planned", 0, null);
  const texts = sceneTexts("bg");
  for (const [i, q] of n.queue.entries()) await c.query("insert into public.night_queue (org_id, shift_id, repo_id, position, text, risk, est_minutes, est_usd, type) values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9)", [org, planned, repo, i, texts.night[i], q.risk, q.est_minutes, q.est_usd, q.type]);
  const last = await shift(n.last, "done", n.last.spent_usd, JSON.stringify({ seed: true }));
  for (const [i, status] of n.last.statuses.entries()) await c.query("insert into public.night_queue (org_id, shift_id, repo_id, position, text, risk, est_minutes, est_usd, status) values ($1::uuid, $2::uuid, $3::uuid, $4, $5, 'low', 20, 1.5, $6)", [org, last, repo, i, texts.last[i], status]);
  return { planned, last };
}

/** Puts the scene's texts in a language: the demo tasks' titles, the diff's note and the night queues. */
async function sceneLanguage(url, lang, scene) {
  const pg = webRequire("pg");
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    const t = sceneTexts(lang);
    for (const [id, text] of Object.entries(scene.original)) await c.query("update public.tasks set text = $2 where id = $1", [id, t.tasks[id] ?? text]);
    await c.query("update public.changeset_diffs set diff = replace(replace(diff, '(демо)', $1), '(demo)', $1)", [t.diff]);
    for (const [shift, list] of [[scene.night.planned, t.night], [scene.night.last, t.last]]) {
      for (const [i, text] of list.entries()) await c.query("update public.night_queue set text = $3 where shift_id = $1::uuid and position = $2", [shift, i, text]);
    }
  } finally {
    await c.end();
  }
}

const webRequire = createRequire(path.join(repo, "apps/web/package.json"));

async function freshDatabase(url) {
  const pg = webRequire("pg");
  const name = safeDbName(url);
  const admin = new pg.Client({ connectionString: url.replace(/\/[^/]+$/, "/postgres") });
  try {
    await admin.connect();
  } catch {
    throw new Error("site-shots: the local Postgres (127.0.0.1:54329) does not answer. Start it once with `pnpm local`, or pass --url.");
  }
  await admin.query(`drop database if exists ${name} with (force)`);
  await admin.query(`create database ${name}`);
  await admin.end();
  const drop = async () => {
    const a = new pg.Client({ connectionString: url.replace(/\/[^/]+$/, "/postgres") });
    await a.connect();
    await a.query(`drop database if exists ${name} with (force)`);
    await a.end();
  };
  const c = new pg.Client({ connectionString: url });
  try {
    await c.connect();
    await c.query(readFileSync(path.join(repo, "supabase/shim/supabase-shim.sql"), "utf8"));
    for (const f of readdirSync(path.join(repo, "supabase/migrations")).filter((x) => x.endsWith(".sql")).sort()) await c.query(readFileSync(path.join(repo, "supabase/migrations", f), "utf8"));
    const { seedDemo, DEMO_OWNER_ID } = await import(pathToFileURL(path.join(repo, "apps/worker/dist/index.js")).href);
    // the demo accounts get throw-away secrets: the shots log in as the local owner, never with these
    const b32 = () => [...randomBytes(32)].map((b) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[b % 32]).join("");
    const seeded = await seedDemo({ query: async (text, params) => ({ rows: (await c.query(text, params)).rows }) }, { remoteUrl: "file:///tmp/demo-shop.git", password: () => randomBytes(18).toString("base64url"), totpSecret: b32 });
    const night = await seedNightScene(c, seeded.org, DEMO_OWNER_ID);
    const original = Object.fromEntries((await c.query("select id, text from public.tasks where id like 't_seed_%'")).rows.map((r) => [r.id, r.text]));
    return { owner: DEMO_OWNER_ID, drop, scene: { night, original } };
  } catch (e) {
    await c.end().catch(() => undefined);
    await drop();
    throw e;
  } finally {
    await c.end().catch(() => undefined);
  }
}

async function waitFor(url, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(url, { redirect: "manual" });
      if (r.status < 500) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`site-shots: ${url} did not answer in ${ms / 1000} s`);
}

/** @param {string} base @param {string} outDir @param {(lang: string) => Promise<void>} [onLang] the scene's language, before that language's shots */
async function shoot(base, outDir, onLang) {
  const list = SiteShotList.parse(JSON.parse(readFileSync(path.join(repo, "apps/site/shots.json"), "utf8")));
  const { chromium } = webRequire("@playwright/test");
  const browser = await chromium.launch(process.env.MANDAT_CHROMIUM ? { executablePath: process.env.MANDAT_CHROMIUM } : {});
  mkdirSync(outDir, { recursive: true });
  try {
    for (const lang of SHOT_LANGS) {
      if (onLang) await onLang(lang);
      for (const theme of SHOT_THEMES) {
        const context = await browser.newContext({ viewport: list.viewport, deviceScaleFactor: 1, colorScheme: theme, reducedMotion: "reduce" });
        await context.addCookies(["theme", "lang", "sample"].map((n) => ({ name: n, value: n === "theme" ? theme : n === "lang" ? lang : "1", url: base })));
        const page = await context.newPage();
        for (const p of shotPlan(list.shots).filter((x) => x.lang === lang && x.theme === theme)) {
          await page.goto(new URL(p.route, base).href, { waitUntil: "networkidle" });
          await page.evaluate(() => document.fonts.ready);
          // D-905: the task page scrolls its decision into view; the shot shows the screen from its top
          await page.waitForTimeout(400);
          await page.evaluate(() => {
            window.scrollTo(0, 0);
            for (const el of document.querySelectorAll("*")) if (el.scrollTop > 0) el.scrollTop = 0;
          });
          await page.screenshot({ path: path.join(outDir, p.file), animations: "disabled" });
          console.log(`site-shots: ${p.file}`);
        }
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = parseArgs(process.argv.slice(2));
  const outDir = a.out ? path.resolve(a.out) : path.join(repo, "apps/site/public/shots");
  if (a.url) {
    await shoot(a.url, outDir);
  } else {
    const dbUrl = process.env.MANDAT_SHOTS_DB_URL ?? DEFAULT_DB;
    const db = await freshDatabase(dbUrl);
    const next = webRequire.resolve("next/dist/bin/next");
    const web = spawn(process.execPath, [next, "start", "-p", String(SHOTS_PORT), "-H", "127.0.0.1"], { cwd: path.join(repo, "apps/web"), env: shotsWebEnv(process.env, { dbUrl, owner: db.owner }), stdio: ["ignore", "ignore", "inherit"] });
    try {
      const base = `http://127.0.0.1:${SHOTS_PORT}`;
      await waitFor(`${base}/`, 60_000);
      await shoot(base, outDir, (lang) => sceneLanguage(dbUrl, lang, db.scene));
    } finally {
      web.kill("SIGTERM");
      await db.drop();
    }
  }
}
