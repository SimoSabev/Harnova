import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { claimNext } from "./coordination.js";
import { pgliteDb } from "./pglite-db.test-helper.js";
import { DEMO_ORG_ID, DEMO_REPO_ID, seedMinimal } from "./seed.js";
import { sweepOverdue } from "./sweep.js";
import { beat, reclaimLost, registerWorker, releaseOwn, setWorkerState, systemStatus, takeLease, workerIdentity } from "./workers.js";

// D-939…D-942: N workers over one Postgres — a registry with heartbeats, the owner on each claimed task, a dead
// worker's task back in the queue with a new attempt, a storage per project mirror, one holder of the periodic jobs.
let db: Awaited<ReturnType<typeof pgliteDb>>;
const task = async (id: string, state = "CREATED") => {
  await db.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, state) values ($1, $2, $3, 'bugfix', 'fake:honest-fix', 'x', $4)", [id, DEMO_ORG_ID, DEMO_REPO_ID, state]);
};
const row = async (id: string) => (await db.query<{ state: string; attempt: number; claimed_by: string | null; retry_reason: string | null; wait_reason: string | null }>("select state, attempt, claimed_by, retry_reason, wait_reason from public.tasks where id = $1", [id])).rows[0];
const ageBeat = (id: string, seconds: number) => db.query(`update private.workers set beat_at = now() - interval '${seconds} seconds' where id = $1`, [id]);
const A = { id: "w_aaaaaaaa", host: "vps-1", storage: "vps-1", version: "0.1.0", capacity: 2 };
const B = { id: "w_bbbbbbbb", host: "vps-1", storage: "vps-1", version: "0.1.0", capacity: 2 };

beforeAll(async () => {
  db = await pgliteDb();
  await seedMinimal(db, { remoteUrl: "file:///tmp/x.git" });
});
afterAll(() => db.end());
beforeEach(async () => {
  await db.query("delete from public.tasks");
  await db.query("delete from private.workers");
  await db.query("delete from private.worker_leases");
  await db.query("update public.repos set storage = null");
});

describe("workerIdentity (D-939)", () => {
  it("a fresh w_ id per process; host and storage from the env, storage cleaned to its allowed letters", () => {
    const a = workerIdentity({ MANDAT_WORKER_HOST: "vps 1", MANDAT_STORAGE_ID: "disk/один" }, { capacity: 3, version: "0.1.0" });
    const b = workerIdentity({ MANDAT_WORKER_HOST: "vps 1" }, { capacity: 3, version: "0.1.0" });
    expect(a.id).toMatch(/^w_[A-Za-z0-9_-]{4,64}$/);
    expect(a.id).not.toBe(b.id);
    expect(a.host).toBe("vps 1");
    expect(a.storage).toMatch(/^[A-Za-z0-9._-]{1,64}$/);
    expect(b.storage).toBe("vps-1");
    expect(a.capacity).toBe(3);
  });
  it("an empty variable (compose's ${X:-}) counts as unset: the host and storage fall back, never one shared 'local'", () => {
    const c = workerIdentity({ MANDAT_WORKER_HOST: "", MANDAT_STORAGE_ID: "  " }, { capacity: 1, version: "0.1.0" });
    expect(c.host).not.toBe("worker");
    expect(c.host.length).toBeGreaterThan(0);
    expect(c.storage).not.toBe("local");
    const d = workerIdentity({ MANDAT_WORKER_HOST: "vps-7", MANDAT_STORAGE_ID: "" }, { capacity: 1, version: "0.1.0" });
    expect(d.storage).toBe("vps-7");
  });
});

describe("register and beat (D-939)", () => {
  it("a beat renews the row and reports the state; a worker someone marked stopped hears 'stopped', a lost row 'gone'", async () => {
    await registerWorker(db, A);
    expect(await beat(db, A.id, { running: 1, proxyOk: true })).toBe("online");
    const r = (await db.query<{ running: number; proxy_ok: boolean }>("select running, proxy_ok from private.workers where id = $1", [A.id])).rows[0];
    expect(r).toEqual({ running: 1, proxy_ok: true });
    await setWorkerState(db, A.id, "stopped");
    expect(await beat(db, A.id, { running: 0, proxyOk: null })).toBe("stopped");
    await db.query("delete from private.workers");
    expect(await beat(db, A.id, { running: 0, proxyOk: null })).toBe("gone");
  });
});

describe("claim with an owner and a storage (D-940, D-941)", () => {
  it("the claim writes the worker on the task", async () => {
    await registerWorker(db, A);
    await task("t_c1");
    expect(await claimNext(db, { worker: A.id, storage: A.storage })).toBe("t_c1");
    expect((await row("t_c1"))?.claimed_by).toBe(A.id);
  });
  it("a project whose mirror is on another storage is not taken here; a project with no storage is taken anywhere", async () => {
    await registerWorker(db, A);
    await db.query("update public.repos set storage = 'vps-2'");
    await task("t_far");
    await registerWorker(db, { ...A, id: "w_cccccccc", storage: "vps-2" });
    expect(await claimNext(db, { worker: A.id, storage: "vps-1" })).toBeNull();
    expect(await claimNext(db, { worker: "w_cccccccc", storage: "vps-2" })).toBe("t_far");
    await db.query("update public.repos set storage = null");
    await task("t_any");
    expect(await claimNext(db, { worker: A.id, storage: "vps-1" })).toBe("t_any");
  });
  it("a draining worker claims nothing", async () => {
    await registerWorker(db, A);
    await setWorkerState(db, A.id, "draining");
    await task("t_d");
    expect(await claimNext(db, { worker: A.id, storage: A.storage })).toBeNull();
  });
});

describe("a dead worker's task goes back to the queue (D-940)", () => {
  it("owner silent 45 s → CREATED with attempt + 1 and retry_reason worker_lost; a live owner's task is left alone", async () => {
    await registerWorker(db, A);
    await registerWorker(db, B);
    await task("t_dead", "RUNNING");
    await task("t_live", "RUNNING");
    await db.query("update public.tasks set claimed_by = $1 where id = 't_dead'", [A.id]);
    await db.query("update public.tasks set claimed_by = $1 where id = 't_live'", [B.id]);
    await ageBeat(A.id, 60);
    const out = await reclaimLost(db, { self: B.id });
    expect(out).toEqual([{ task_id: "t_dead", kind: "requeued", from: A.id }]);
    expect(await row("t_dead")).toEqual({ state: "CREATED", attempt: 2, claimed_by: null, retry_reason: "worker_lost", wait_reason: null });
    expect((await row("t_live"))?.state).toBe("RUNNING");
    const led = (await db.query<{ payload: { reason: string; attempt: number } }>("select payload from public.ledger where task_id = 't_dead' and kind = 'task_retry'")).rows;
    expect(led.map((l) => [l.payload.reason, l.payload.attempt])).toEqual([["worker_lost", 2]]);
    // the fence: the dead owner hears 'stopped' if it comes back
    expect(await beat(db, A.id, { running: 1, proxyOk: null })).toBe("stopped");
    // idempotent: a second pass (or a second worker) changes nothing
    expect(await reclaimLost(db, { self: B.id })).toEqual([]);
  });
  it("its attempts used up → BLOCKED runner_offline (never a loop of retries)", async () => {
    await registerWorker(db, A);
    await task("t_last", "VERIFY_1");
    await db.query("update public.tasks set claimed_by = $1, attempt = 3, attempts_max = 3 where id = 't_last'", [A.id]);
    await ageBeat(A.id, 60);
    expect(await reclaimLost(db, { self: B.id })).toEqual([{ task_id: "t_last", kind: "blocked", from: A.id }]);
    expect(await row("t_last")).toMatchObject({ state: "BLOCKED", wait_reason: "runner_offline", claimed_by: null });
  });
  it("a worker stopped without releasing (its row 'stopped') is as dead; a worker's own tasks are never reclaimed by itself", async () => {
    await registerWorker(db, A);
    await task("t_own", "RUNNING");
    await db.query("update public.tasks set claimed_by = $1 where id = 't_own'", [A.id]);
    await ageBeat(A.id, 60);
    expect(await reclaimLost(db, { self: A.id })).toEqual([]);
    await setWorkerState(db, A.id, "stopped");
    await db.query("update private.workers set beat_at = now() where id = $1", [A.id]);
    expect((await reclaimLost(db, { self: B.id })).map((x) => x.kind)).toEqual(["requeued"]);
  });
  it("a task whose owner has no row at all (deleted, older worker) is reclaimed too; one without an owner is the sweeper's", async () => {
    await task("t_orphan", "RUNNING");
    await task("t_nobody", "RUNNING");
    await db.query("update public.tasks set claimed_by = 'w_zzzzzzzz' where id = 't_orphan'");
    expect((await reclaimLost(db, { self: B.id })).map((x) => x.task_id)).toEqual(["t_orphan"]);
    expect((await row("t_nobody"))?.state).toBe("RUNNING");
  });
});

describe("graceful stop: a draining worker hands back what it could not finish (D-945)", () => {
  it("releaseOwn → CREATED, attempt + 1, worker_stopped; only its own tasks", async () => {
    await registerWorker(db, A);
    await registerWorker(db, B);
    await task("t_mine", "RUNNING");
    await task("t_theirs", "RUNNING");
    await db.query("update public.tasks set claimed_by = $1 where id = 't_mine'", [A.id]);
    await db.query("update public.tasks set claimed_by = $1 where id = 't_theirs'", [B.id]);
    expect(await releaseOwn(db, A.id, ["t_mine", "t_theirs"])).toEqual(["t_mine"]);
    expect(await row("t_mine")).toMatchObject({ state: "CREATED", attempt: 2, retry_reason: "worker_stopped", claimed_by: null });
    expect((await row("t_theirs"))?.state).toBe("RUNNING");
  });
});

describe("the sweeper sees other workers (D-940)", () => {
  it("an overdue task of another LIVE worker gets a new deadline, not BLOCKED (before, alive was only this process's set)", async () => {
    await registerWorker(db, B);
    await task("t_other", "RUNNING");
    await db.query("update public.tasks set claimed_by = $1, state_entered_at = now() - interval '5 hours' where id = 't_other'", [B.id]);
    const out = await sweepOverdue(db, { now: new Date(), env: {}, alive: () => false });
    expect(out).toEqual([{ task_id: "t_other", kind: "extend" }]);
    expect((await row("t_other"))?.state).toBe("RUNNING");
  });
});

describe("one holder of the periodic jobs (D-942)", () => {
  it("the first takes the lease, the second does not until it lapses; the holder renews it", async () => {
    expect(await takeLease(db, "cron", A.id, 30)).toBe(true);
    expect(await takeLease(db, "cron", B.id, 30)).toBe(false);
    expect(await takeLease(db, "cron", A.id, 30)).toBe(true);
    await db.query("update private.worker_leases set until = now() - interval '1 second' where name = 'cron'");
    expect(await takeLease(db, "cron", B.id, 30)).toBe(true);
    expect(await takeLease(db, "cron", A.id, 30)).toBe(false);
  });
});

describe("system status (D-944)", () => {
  it("counts workers by state and freshness, the queue, the org's own queue and what no worker can take", async () => {
    await registerWorker(db, A);
    await registerWorker(db, { ...B, storage: "vps-9" });
    await beat(db, A.id, { running: 1, proxyOk: true });
    await beat(db, B.id, { running: 0, proxyOk: false });
    await registerWorker(db, { ...A, id: "w_oldoldold" });
    await ageBeat("w_oldoldold", 120);
    await task("t_q1");
    await task("t_q2");
    const s = await systemStatus(db, DEMO_ORG_ID);
    expect(s).toMatchObject({ workers_online: 2, workers_draining: 0, capacity: 4, running: 1, proxy_ok: 1, proxy_bad: 1, queued: 2, queued_org: 2, stranded_org: 0 });
    await db.query("update public.repos set storage = 'vps-7'");
    expect((await systemStatus(db, DEMO_ORG_ID)).stranded_org).toBe(2);
    await setWorkerState(db, A.id, "draining");
    expect(await systemStatus(db, DEMO_ORG_ID)).toMatchObject({ workers_online: 1, workers_draining: 1 });
  });
});
