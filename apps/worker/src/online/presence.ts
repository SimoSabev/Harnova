import type { Db } from "./db.js";
import { isDbConnectionError } from "./db.js";
import type { WorkerIdentity, WorkerState } from "./workers.js";
import { BEAT_SECONDS, beat, registerWorker, releaseOwn, setWorkerState } from "./workers.js";

// D-939: the worker's presence — registered at start, a beat every BEAT_SECONDS with what it runs and what it saw of its
// llm-proxy. A beat that hears 'stopped' or 'gone' means another worker declared this one dead and may run its tasks
// now: the fence (onFenced) — the caller stops at once and a fresh process (Docker's restart) registers anew.
// D-945: drainWorker is the graceful stop: draining (no new claims), the grace for the tasks in flight, then what is
// left goes back to the queue with a new attempt and the row says stopped.

export interface Presence { stop(): Promise<void>; last(): WorkerState | "gone" | "unknown" }

type Q = Pick<Db, "query">;

export async function startPresence(o: { db: Q; identity: WorkerIdentity; running: () => number; proxyOk: () => Promise<boolean | null>; everyMs?: number; log?: (line: string) => void; onFenced?: (why: "stopped" | "gone") => void }): Promise<Presence> {
  await registerWorker(o.db, o.identity);
  let last: WorkerState | "gone" | "unknown" = "online";
  let fenced = false;
  let busy = false;
  let down = false;
  const tick = async () => {
    if (busy || fenced) return;
    busy = true;
    try {
      const ok = await o.proxyOk().catch(() => false);
      const s = await beat(o.db, o.identity.id, { running: o.running(), proxyOk: ok });
      if (down) {
        down = false;
        o.log?.("[presence] beating again");
      }
      last = s;
      if (s === "stopped" || s === "gone") {
        fenced = true;
        o.log?.(`[presence] this worker was declared ${s} by another; stopping`);
        o.onFenced?.(s);
      }
    } catch (e) {
      last = "unknown";
      if (!isDbConnectionError(e)) o.log?.(`[presence] beat failed: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`);
      else if (!down) {
        down = true;
        o.log?.("[presence] database out of reach; the next beat tries again");
      }
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void tick(), o.everyMs ?? BEAT_SECONDS * 1000);
  timer.unref();
  return {
    stop: async () => {
      clearInterval(timer);
      while (busy) await new Promise((r) => setTimeout(r, 5));
    },
    last: () => last,
  };
}

/** The graceful stop (SIGTERM): returns the tasks handed back to the queue. */
export async function drainWorker(o: { db: Db; id: string; inFlight: () => string[]; graceMs: number; pollMs?: number; log?: (line: string) => void }): Promise<{ released: string[] }> {
  await setWorkerState(o.db, o.id, "draining");
  const until = Date.now() + Math.max(0, o.graceMs);
  while (o.inFlight().length > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, o.pollMs ?? 500));
  const left = o.inFlight();
  const released = left.length > 0 ? await releaseOwn(o.db, o.id, left) : [];
  if (released.length > 0) o.log?.(`[drain] handed back: ${released.join(", ")}`);
  await setWorkerState(o.db, o.id, "stopped");
  return { released };
}

/** GET the proxy's /healthz: true on 2xx, false otherwise; never throws. */
export async function proxyHealth(url: string, timeoutMs = 2000, get: (u: string, init: RequestInit) => Promise<Response> = fetch): Promise<boolean> {
  try {
    const r = await get(url, { signal: AbortSignal.timeout(timeoutMs) });
    await r.body?.cancel().catch(() => undefined);
    return r.status >= 200 && r.status < 300;
  } catch {
    return false;
  }
}
