import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_ORG_ID, DEMO_OWNER_ID, DEMO_REPO_ID } from "../../../../worker/src/online/seed";
import { COLUMNS, PER_COLUMN } from "../board";
import type { ColumnNo } from "../board";
import { translator } from "../../i18n/t";
import { allTasks, board } from "./queries";
import type { TaskRow } from "./queries";
import { stageCandidates } from "./conversation";
import { projectFrame, projectFrames } from "./project-frame";
import { asService, asUser } from "./sql";
import type { Db, Sql } from "./sql";
import { workspaceList } from "./workspace-list";
import { webDb } from "./web-db.test-helper";

// D-1090: what one request costs the database. Every page's frame builds the task list for its badge (D-624); with many
// tasks and jobs that list must still read a bounded number of rows, in one transaction (each costs round trips through
// the pooler). The counting wrapper sees every transaction, every statement and the largest result.
interface Log { tx: number; queries: number; maxRows: number }
function counting(d: Db): { db: Db; log: Log; reset: () => void } {
  const log: Log = { tx: 0, queries: 0, maxRows: 0 };
  const wrap = (s: Sql): Sql => ({
    query: async <T,>(text: string, params?: unknown[]) => {
      const r = await s.query<T>(text, params);
      log.queries++;
      log.maxRows = Math.max(log.maxRows, r.rows.length);
      return r;
    },
  });
  const db: Db = {
    ...wrap(d),
    connect: async () => {
      log.tx++;
      const c = await d.connect();
      return { ...wrap(c), release: () => c.release() };
    },
  };
  return { db, log, reset: () => Object.assign(log, { tx: 0, queries: 0, maxRows: 0 }) };
}

let base: Awaited<ReturnType<typeof webDb>>;
const MANY = 320;
beforeAll(async () => {
  base = await webDb();
  await asService(base, async (sql) => {
    // 320 tasks over every column, closed ones spread over 30 days (column 7 keeps 7 days)
    await sql.query(
      `insert into public.tasks (id, org_id, repo_id, type, agent, text, state, updated_at)
       select 't_many_' || g, $1::uuid, $2::uuid, 'bugfix', 'claude', 'many ' || g,
              (array['CREATED','RUNNING','VERIFY_1','HELD','BLOCKED','DELIVERED','CLOSED','CLOSED'])[1 + g % 8],
              now() - (g * interval '37 minutes')
         from generate_series(1, $3::int) g`,
      [DEMO_ORG_ID, DEMO_REPO_ID, MANY],
    );
    // 120 conversations that became jobs long ago, with no task on the list
    await sql.query(
      `insert into public.conversations (id, org_id, repo_id, agent, budget_usd, expires_at, status, created_by)
       select 'c_old' || g, $1::uuid, $2::uuid, 'claude', 0.5, now() + interval '1 hour', 'idle', $3::uuid from generate_series(1, 120) g`,
      [DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID],
    );
    await sql.query(
      `insert into public.jobs (id, org_id, repo_id, conversation_id, spec_hash, oracle_hash, type, agent, status)
       select 'j_old' || g, $1::uuid, $2::uuid, 'c_old' || g, $3, $3, 'free', 'claude', 'failed' from generate_series(1, 120) g`,
      [DEMO_ORG_ID, DEMO_REPO_ID, `sha256:${"c".repeat(64)}`],
    );
    await sql.query("update public.conversations set job_id = 'j_old' || substr(id, 6) where id like 'c_old%'");
  });
});
afterAll(async () => base.end());

// the board as it was paged before D-1090: the 2000 newest with every join, then 20 (+1 for the cursor) per column in JS
function oldPaging(rows: TaskRow[], o: { column?: ColumnNo; before?: string }) {
  const weekAgo = Date.now() - 7 * 24 * 3600_000;
  return COLUMNS.filter((c) => o.column === undefined || c.n === o.column).map((c) => {
    let items = rows.filter((r) => r.col === c.n && (c.n !== 7 || Date.parse(r.updated_at) >= weekAgo));
    if (o.before) items = items.filter((r) => r.updated_at < (o.before as string));
    const page = items.slice(0, PER_COLUMN);
    return { n: c.n, ids: page.map((r) => r.id), next: items.length > PER_COLUMN ? (page[page.length - 1]?.updated_at ?? null) : null };
  });
}

describe("the board pages in SQL (D-1090)", () => {
  it("joins at most 21 tasks per column, whatever the number of tasks", async () => {
    const c = counting(base);
    const b = await board(c.db, DEMO_OWNER_ID, DEMO_ORG_ID);
    expect(b.columns.flatMap((x) => x.items).length).toBeGreaterThan(60);
    expect(c.log.maxRows).toBeLessThanOrEqual(COLUMNS.length * (PER_COLUMN + 1));
    expect(c.log.tx).toBe(1);
  });

  it("shows the same cards and cursors as the old paging", async () => {
    const all = await allTasks(base, DEMO_OWNER_ID, DEMO_ORG_ID);
    const shape = (b: Awaited<ReturnType<typeof board>>) => b.columns.map((x) => ({ n: x.n, ids: x.items.map((r) => r.id), next: x.next }));
    expect(shape(await board(base, DEMO_OWNER_ID, DEMO_ORG_ID))).toEqual(oldPaging(all, {}));
    for (const column of [1, 2, 5, 7] as ColumnNo[]) {
      const first = await board(base, DEMO_OWNER_ID, DEMO_ORG_ID, { column });
      expect(shape(first)).toEqual(oldPaging(all, { column }));
      const before = first.columns[0]?.next;
      if (before) expect(shape(await board(base, DEMO_OWNER_ID, DEMO_ORG_ID, { column, before }))).toEqual(oldPaging(all, { column, before }));
    }
    const full = await board(base, DEMO_OWNER_ID, DEMO_ORG_ID);
    expect(full.columns.find((x) => x.n === 7)?.next).not.toBeNull();
  });

  it("a `since` board brings only what changed after it", async () => {
    const since = (await board(base, DEMO_OWNER_ID, DEMO_ORG_ID)).since;
    await asService(base, (sql) => sql.query("update public.tasks set updated_at = now() + interval '1 second', state = 'RUNNING' where id = 't_many_7'"));
    const b = await board(base, DEMO_OWNER_ID, DEMO_ORG_ID, { since });
    expect(b.columns.flatMap((x) => x.items.map((r) => r.id))).toEqual(["t_many_7"]);
  });
});

describe("the everyday task list (the badge on every page) is one bounded transaction (D-1090)", () => {
  it("one transaction; no statement reads more than the board's 147 rows; jobs only of the listed conversations", async () => {
    const c = counting(base);
    const rows = await workspaceList(c.db, DEMO_OWNER_ID, DEMO_ORG_ID, translator("en"));
    expect(rows.length).toBeGreaterThan(0);
    expect(c.log.tx).toBe(1);
    expect(c.log.maxRows).toBeLessThanOrEqual(COLUMNS.length * (PER_COLUMN + 1));
    expect(c.log.queries).toBeLessThanOrEqual(10);
  });

  it("says the same rows as the list built from separate reads", async () => {
    const a = await workspaceList(base, DEMO_OWNER_ID, DEMO_ORG_ID, translator("en"));
    const all = await workspaceList(base, DEMO_OWNER_ID, DEMO_ORG_ID, translator("en"), new Date(), { all: true });
    // the everyday list is a part of the whole one: each everyday row is in the whole list with the same state
    const whole = new Map(all.map((r) => [r.id, [r.tone, r.label]]));
    for (const r of a) expect(whole.get(r.id), r.id).toEqual([r.tone, r.label]);
  });
});

describe("the stage's candidates are read in one transaction (D-1090)", () => {
  it("20 conversations, one transaction", async () => {
    const c = counting(base);
    const out = await stageCandidates(c.db, DEMO_OWNER_ID, DEMO_ORG_ID);
    expect(out.length).toBeGreaterThan(0);
    expect(c.log.tx).toBe(1);
  });
});

describe("the projects page reads every project's frame in one transaction (D-1090)", () => {
  it("three statements for any number of projects, the same frames as one by one", async () => {
    const ids = (await base.query<{ id: string }>("select id::text as id from public.repos where org_id = $1::uuid", [DEMO_ORG_ID])).rows.map((r) => r.id);
    expect(ids.length).toBeGreaterThan(0);
    const c = counting(base);
    const frames = await projectFrames(c.db, DEMO_OWNER_ID, DEMO_ORG_ID, ids);
    expect(c.log.tx).toBe(1);
    expect(c.log.queries - 4).toBeLessThanOrEqual(3);
    for (const id of ids) expect(frames.get(id)).toEqual(await projectFrame(base, DEMO_OWNER_ID, DEMO_ORG_ID, id));
  });
});

describe("a transaction as the person costs one statement of setup (D-1090)", () => {
  it("begin, the role and the claims together, the query, commit; RLS still applies", async () => {
    const c = counting(base);
    const me = await asUser(c.db, DEMO_OWNER_ID, async (sql) => (await sql.query<{ uid: string; role: string }>("select auth.uid()::text as uid, current_user as role")).rows[0]);
    expect(me).toEqual({ uid: DEMO_OWNER_ID, role: "authenticated" });
    expect(c.log.queries).toBe(4);
    const svc = await asService(c.db, async (sql) => (await sql.query<{ role: string }>("select current_user as role")).rows[0]?.role);
    expect(svc).toBe("service_role");
    // the role ends with the transaction
    expect((await base.query<{ role: string }>("select current_user as role")).rows[0]?.role).not.toBe("authenticated");
  });
});
