import { randomBytes } from "node:crypto";
import os from "node:os";
import { SystemStatus } from "@mandat/contract";
import { appendLedgerOnline } from "@mandat/ledger";
import type { Db } from "./db.js";
import { inTransaction } from "./db.js";
import { WORKING_STATES } from "./lease.js";
import { enqueueOutbox } from "./pg-outbox.js";

// D-939…D-945: the online server runs N workers over one Postgres (the queue). Each worker registers in private.workers
// and beats every BEAT_SECONDS; a task it claims names it (tasks.claimed_by). A worker silent for STALE_SECONDS, or one
// marked stopped while it still owns tasks, is dead: any other worker puts its tasks back in the queue with a new attempt
// (the attempt is in every step's key and the verdict's, so nothing of the dead attempt is reused or counted twice).
// The periodic jobs that must run once for the whole system run on the holder of a lease (takeLease).

export const BEAT_SECONDS = 10;
export const STALE_SECONDS = 45;
export const LEASE_SECONDS = 30;

export type WorkerState = "online" | "draining" | "stopped";
export interface WorkerIdentity { id: string; host: string; storage: string; version: string; capacity: number }

const cleanStorage = (s: string): string => s.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "local";

/** This process's identity: a fresh id per start (a restarted worker is a new worker; its old tasks are reclaimed). */
export function workerIdentity(env: Record<string, string | undefined>, o: { capacity: number; version: string }): WorkerIdentity {
  // compose passes an unset ${X:-} as "": empty counts as unset (else every server would share the storage "local")
  const set = (v: string | undefined) => (v?.trim() ? v.trim() : undefined);
  const host = (set(env.MANDAT_WORKER_HOST) ?? os.hostname()).slice(0, 120) || "worker";
  return { id: `w_${randomBytes(12).toString("base64url")}`, host, storage: cleanStorage(set(env.MANDAT_STORAGE_ID) ?? host), version: o.version.slice(0, 64) || "0", capacity: Math.max(0, Math.min(64, Math.trunc(o.capacity))) };
}

export async function registerWorker(db: Pick<Db, "query">, w: WorkerIdentity): Promise<void> {
  await db.query(
    `insert into private.workers (id, host, storage, version, capacity) values ($1, $2, $3, $4, $5)
     on conflict (id) do update set host = excluded.host, storage = excluded.storage, version = excluded.version, capacity = excluded.capacity, state = 'online', beat_at = now(), stopped_at = null`,
    [w.id, w.host, w.storage, w.version, w.capacity],
  );
}

/** One heartbeat. 'stopped' = someone declared this worker dead (its tasks may be another's now); 'gone' = no row. */
export async function beat(db: Pick<Db, "query">, id: string, o: { running: number; proxyOk: boolean | null }): Promise<WorkerState | "gone"> {
  const r = await db.query<{ state: WorkerState }>(
    "update private.workers set beat_at = now(), running = $2, proxy_ok = $3 where id = $1 returning state",
    [id, Math.max(0, Math.trunc(o.running)), o.proxyOk],
  );
  return r.rows[0]?.state ?? "gone";
}

export async function setWorkerState(db: Pick<Db, "query">, id: string, state: WorkerState): Promise<void> {
  await db.query("update private.workers set state = $2, stopped_at = case when $2 = 'stopped' then now() else null end where id = $1", [id, state]);
}

const WORKING = `(${WORKING_STATES.map((s) => `'${s}'`).join(", ")})`;

export interface Reclaimed { task_id: string; kind: "requeued" | "blocked"; from: string }

/** Back to the queue (attempt + 1) while attempts are left, else BLOCKED runner_offline; one task, in its own transaction. */
async function handBack(db: Db, o: { taskId: string; owner: string; reason: "worker_lost" | "worker_stopped" | "runner_lost"; guard: string; params: unknown[]; runner?: string }): Promise<Reclaimed | null> {
  return inTransaction(db, async (tx) => {
    const t = (await tx.query<{ id: string; org_id: string; attempt: number; attempts_max: number; state: string }>(
      `select t.id, t.org_id::text as org_id, t.attempt, t.attempts_max, t.state from public.tasks t
        where t.id = $1 and t.claimed_by = $2 and t.state in ${WORKING} and ${o.guard} for update of t skip locked`,
      [o.taskId, o.owner, ...o.params],
    )).rows[0];
    if (!t) return null; // moved on, released or taken by another reclaimer meanwhile
    // a fence: the owner declared dead hears 'stopped' at its next beat and stops (a worker cut off from the database
    // and back must not go on with a task that is another's now)
    if (o.reason === "worker_lost") await tx.query("update private.workers set state = 'stopped', stopped_at = coalesce(stopped_at, now()) where id = $1 and state <> 'stopped'", [o.owner]);
    if (t.attempt < t.attempts_max) {
      await tx.query(
        "update public.tasks set state = 'CREATED', attempt = attempt + 1, retry_reason = $2, wait_reason = null, last_result = null, effective_level = null, claimed_by = null, claimed_at = null, state_deadline_at = null, state_entered_at = now(), updated_at = now(), seq = seq + 1 where id = $1",
        [t.id, o.reason],
      );
      await appendLedgerOnline(tx, { org_id: t.org_id, kind: "task_retry", task_id: t.id, payload: { attempt: t.attempt + 1, reason: o.reason, worker: o.owner, state: t.state, ...(o.runner ? { runner: o.runner } : {}) } });
      return { task_id: t.id, kind: "requeued", from: o.owner };
    }
    await tx.query(
      "update public.tasks set state = 'BLOCKED', wait_reason = 'runner_offline', claimed_by = null, claimed_at = null, state_deadline_at = null, state_entered_at = now(), updated_at = now(), seq = seq + 1 where id = $1",
      [t.id],
    );
    await appendLedgerOnline(tx, { org_id: t.org_id, kind: "task_stopped", task_id: t.id, payload: { reason: "runner_offline", worker: o.owner, state: t.state } });
    await enqueueOutbox(tx, { org_id: t.org_id, kind: "web_push", idempotency_key: `push:${t.id}:${t.attempt}:runner_offline`, payload: { task_id: t.id, kind: "failed" } });
    return { task_id: t.id, kind: "blocked", from: o.owner };
  });
}

const DEAD = (stale: string) => `not exists (select 1 from private.workers w where w.id = t.claimed_by and w.state <> 'stopped' and w.beat_at > now() - (${stale} || ' seconds')::interval)`;

/** The tasks of dead workers (never this one's own) back in the queue. Safe to run on every worker at once. */
export async function reclaimLost(db: Db, o: { self: string; staleSeconds?: number }): Promise<Reclaimed[]> {
  const stale = String(Math.max(1, Math.trunc(o.staleSeconds ?? STALE_SECONDS)));
  const rows = (await db.query<{ id: string; claimed_by: string }>(
    `select t.id, t.claimed_by from public.tasks t where t.state in ${WORKING} and t.claimed_by is not null and t.claimed_by <> $1 and ${DEAD("$2")} order by t.id`,
    [o.self, stale],
  )).rows;
  const out: Reclaimed[] = [];
  for (const r of rows) {
    const x = await handBack(db, { taskId: r.id, owner: r.claimed_by, reason: "worker_lost", guard: DEAD("$3"), params: [stale] });
    if (x) out.push(x);
  }
  return out;
}

/** A draining worker hands back the tasks it could not finish in time (D-945); only its own. */
export async function releaseOwn(db: Db, self: string, taskIds: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const id of taskIds) {
    const x = await handBack(db, { taskId: id, owner: self, reason: "worker_stopped", guard: "true", params: [] });
    if (x) out.push(x.task_id);
  }
  return out;
}

/**
 * D-1025: the connected computer that ran this task's agent went silent (45 s) or none was there to take it: the task goes
 * back to the queue with a new attempt (only this worker's own task; this worker is not fenced — it did nothing wrong).
 * claimNext with runnerGate then leaves it there until a computer for its agent is live again.
 */
export async function requeueForRunner(db: Db, o: { taskId: string; self: string; runner: string | null }): Promise<Reclaimed | null> {
  return handBack(db, { taskId: o.taskId, owner: o.self, reason: "runner_lost", guard: "true", params: [], ...(o.runner ? { runner: o.runner } : {}) });
}

/** The lease `name` for `holder` (renewed if it holds it); false while another holds it unexpired. */
export async function takeLease(db: Pick<Db, "query">, name: string, holder: string, ttlSeconds: number = LEASE_SECONDS): Promise<boolean> {
  const r = await db.query<{ holder: string }>(
    `insert into private.worker_leases (name, holder, until) values ($1, $2, now() + ($3 || ' seconds')::interval)
     on conflict (name) do update set holder = excluded.holder, until = excluded.until
       where private.worker_leases.holder = excluded.holder or private.worker_leases.until < now()
     returning holder`,
    [name, holder, String(Math.max(1, Math.trunc(ttlSeconds)))],
  );
  return r.rows[0]?.holder === holder;
}

export async function systemStatus(db: Pick<Db, "query">, org: string): Promise<SystemStatus> {
  const r = await db.query<{ s: unknown }>("select public.system_status($1::uuid) as s", [org]);
  return SystemStatus.parse(r.rows[0]?.s);
}
