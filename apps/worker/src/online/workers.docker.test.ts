import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { repoRoot } from "../testing.js";
import { claimNext } from "./coordination.js";
import { openDb } from "./db.js";
import type { Db } from "./db.js";
import { startPostgres } from "./pg-container.test-helper.js";
import { beat, reclaimLost, registerWorker, takeLease } from "./workers.js";
import type { WorkerIdentity } from "./workers.js";

// D-939…D-942 on a real Postgres 17 (PGlite has one connection, so no race can be shown there): three workers, each
// with its own pool, take 36 tasks at once — every task is taken exactly once; a worker that dies holding tasks has them
// taken back by the others (two reclaimers at once, one retry each) and finished; one lease holder among the three.
const NAME = `mandat-pgworkers-${process.pid}`;
const ORG = "00000000-0000-4000-8000-000000000001";
let pg: { url: string; stop(): void };
let admin: Db;
const pools: Db[] = [];

beforeAll(async () => {
  pg = startPostgres(NAME);
  admin = openDb(pg.url);
  for (let k = 0; k < 60; k++) {
    try {
      await admin.query("select 1");
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  await admin.query(readFileSync(path.join(repoRoot, "supabase/shim/supabase-shim.sql"), "utf8"));
  const dir = path.join(repoRoot, "supabase/migrations");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await admin.query(readFileSync(path.join(dir, f), "utf8"));
  await admin.query("insert into public.orgs (id, name) values ($1, 'demo')", [ORG]);
  // 12 projects × 3 tasks: the WIP limit (3 per project) never holds a claim back
  for (let r = 0; r < 12; r++) {
    const repo = `00000000-0000-4000-8000-0000000001${String(r).padStart(2, "0")}`;
    await admin.query("insert into public.repos (id, org_id, provider, full_name, remote_url) values ($1, $2, 'local', $3, 'file:///tmp/x.git')", [repo, ORG, `local/p${r}`]);
    for (let k = 0; k < 3; k++) await admin.query("insert into public.tasks (id, org_id, repo_id, type, agent, text) values ($1, $2, $3, 'bugfix', 'claude', 'x')", [`t_${r}_${k}`, ORG, repo]);
  }
  await admin.query("create table public.test_work (task_id text, attempt int, worker text, at timestamptz default clock_timestamp())");
}, 180_000);
afterAll(async () => {
  for (const p of pools) await p.end().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  pg?.stop();
});

const ident = (n: string): WorkerIdentity => ({ id: `w_dock${n}xxxx`, host: "vps-1", storage: "vps-1", version: "0.1.0", capacity: 2 });

/** One worker: claim, "work" a moment (log it), finish; `die` = stop after claiming `dieAfter` tasks, never finishing them. */
async function runWorker(w: WorkerIdentity, o: { dieAfter?: number; stopWhen: () => boolean }): Promise<string[]> {
  const db = openDb(pg.url);
  pools.push(db);
  await registerWorker(db, w);
  const mine: string[] = [];
  const slot = async () => {
    while (!o.stopWhen()) {
      if (o.dieAfter !== undefined && mine.length >= o.dieAfter) return; // dead: holds its tasks, beats no more
      await beat(db, w.id, { running: 0, proxyOk: null });
      const id = await claimNext(db, { worker: w.id, storage: w.storage });
      if (!id) {
        await reclaimLost(db, { self: w.id, staleSeconds: 2 });
        await new Promise((r) => setTimeout(r, 50));
        continue;
      }
      mine.push(id);
      const a = (await db.query<{ attempt: number }>("select attempt from public.tasks where id = $1", [id])).rows[0]?.attempt ?? 0;
      await db.query("insert into public.test_work (task_id, attempt, worker) values ($1, $2, $3)", [id, a, w.id]);
      if (o.dieAfter !== undefined) await db.query("update public.tasks set state = 'RUNNING' where id = $1", [id]);
      else {
        await new Promise((r) => setTimeout(r, 5 + Math.random() * 20));
        await db.query("update public.tasks set state = 'CLOSED', claimed_by = null, seq = seq + 1 where id = $1 and claimed_by = $2", [id, w.id]);
      }
    }
  };
  await Promise.all([slot(), slot()]);
  return mine;
}

describe("N workers over one Postgres (D-939…D-942, docker)", () => {
  it("36 tasks, 3 workers, one dies holding 2–3: every task closes, each claim of an attempt is one worker's, the dead one's come back once", async () => {
    const left = async () => (await admin.query<{ n: number }>("select count(*)::int as n from public.tasks where state <> 'CLOSED'")).rows[0]?.n ?? 0;
    let done = false;
    const watcher = (async () => {
      const until = Date.now() + 90_000;
      while (Date.now() < until && (await left()) > 0) await new Promise((r) => setTimeout(r, 100));
      done = true;
    })();
    const [a, b, c] = await Promise.all([
      runWorker(ident("a"), { stopWhen: () => done }),
      runWorker(ident("b"), { stopWhen: () => done }),
      runWorker(ident("c"), { dieAfter: 2, stopWhen: () => done }),
      watcher,
    ]);
    expect(await left()).toBe(0);
    // no task attempt was worked twice
    const dup = await admin.query("select task_id, attempt, count(*)::int as n from public.test_work group by 1, 2 having count(*) > 1");
    expect(dup.rows).toEqual([]);
    // the dead worker's two tasks: attempt 1 by it, attempt 2 by a live worker, one task_retry each (two reclaimers ran)
    // its two slots may both pass the check before either claims: 2 or 3 tasks die with it
    expect(c?.length).toBeGreaterThanOrEqual(2);
    for (const id of c ?? []) {
      const w = (await admin.query<{ attempt: number; worker: string }>("select attempt, worker from public.test_work where task_id = $1 order by attempt", [id])).rows;
      expect(w.map((x) => x.attempt)).toEqual([1, 2]);
      expect(w[1]?.worker).not.toBe(ident("c").id);
      const retries = (await admin.query<{ n: number }>("select count(*)::int as n from public.ledger where task_id = $1 and kind = 'task_retry'", [id])).rows[0]?.n;
      expect(retries).toBe(1);
    }
    // the work was shared, and the dead worker is fenced
    expect((a?.length ?? 0) > 0 && (b?.length ?? 0) > 0).toBe(true);
    expect((a?.length ?? 0) + (b?.length ?? 0) + (c?.length ?? 0)).toBe(36 + (c?.length ?? 0));
    expect((await admin.query("select state from private.workers where id = $1", [ident("c").id])).rows).toEqual([{ state: "stopped" }]);
  });

  it("three workers ask for the lease at once: exactly one holds it", async () => {
    const dbs = [openDb(pg.url), openDb(pg.url), openDb(pg.url)];
    pools.push(...dbs);
    const got = await Promise.all(dbs.map((d, k) => takeLease(d, "cron_race", `w_lease${k}xxx`, 30)));
    expect(got.filter(Boolean)).toHaveLength(1);
  });
});
