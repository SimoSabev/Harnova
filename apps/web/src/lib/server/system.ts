import { z } from "zod";
import { SystemStatus, systemHealth } from "@mandat/contract";
import { membership } from "./queries";
import type { ApiDeps } from "./api";
import { listRunners } from "./runners";
import type { RunnerView } from "./runners";
import { asUser } from "./sql";

// D-943: the open pages learn of task changes without a refresh. One Server-Sent Events stream per page (/api/events):
// woken by Postgres LISTEN mandat_tasks (the trigger of migration 939) when the web has a session connection for it
// (MANDAT_EVENTS_DB_URL: a direct or session-mode address — a transaction pooler cannot LISTEN), else by a cheap poll of
// the org's tasks every 2 s. The stream also carries the system's state (D-944) every 15 s and closes after maxMs (a
// function on Vercel has a time limit); EventSource opens it again by itself.

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

/** D-944 + D-1027: the counts, and the team's connected computers (names, online or not, what they run — no secrets). */
export async function readSystem(d: Pick<ApiDeps, "db">, uid: string, org: string): Promise<{ status: SystemStatus; health: ReturnType<typeof systemHealth>; runners: RunnerView[]; hosted: string[] }> {
  const r = await asUser(d.db, uid, (sql) => sql.query<{ s: unknown }>("select public.system_status($1::uuid) as s", [org]));
  const status = SystemStatus.parse(r.rows[0]?.s);
  // D-1075: the team's subscriptions signed in on the hosted server (their tasks wait for a worker, not a computer)
  const hosted = await asUser(d.db, uid, (sql) => sql.query<{ a: string }>("select cli || '@' || name as a from public.subscription_accounts where org_id = $1::uuid and state = 'signed_in'", [org])).then((x) => x.rows.map((y) => y.a), () => []);
  return { status, health: systemHealth(status), runners: await listRunners(d.db, { uid, org }), hosted };
}

async function who(req: Request, d: ApiDeps): Promise<{ uid: string; org: string } | Response> {
  const uid = await d.user(req);
  if (!uid) return json(401, { error: "not_signed_in" });
  const m = await membership(d.db, uid);
  if (!m) return json(403, { error: "no_org" });
  return { uid, org: m.org_id };
}

/** GET /api/status — workers, queue, proxy: counts only (D-944). */
export async function getSystemStatus(req: Request, d: ApiDeps): Promise<Response> {
  const c = await who(req, d);
  if (c instanceof Response) return c;
  return json(200, await readSystem(d, c.uid, c.org));
}

const Notice = z.object({ org: z.string().uuid(), id: z.string().min(1).max(64), state: z.string().min(1).max(32), seq: z.number().int() });
export type TaskNotice = { id: string; state: string; seq: number };

/** Where LISTEN comes from: a pg client in production, a fake in tests. */
export interface NotifySource { listen(channel: string, fn: (payload: string) => void): Promise<() => Promise<void>> }
export interface TaskWaker { subscribe(org: string, fn: (e: TaskNotice) => void): Promise<() => void> }

/** One LISTEN per process, fanned out by org; a payload that does not parse is dropped (never echoed). */
export function taskWaker(src: NotifySource): TaskWaker {
  const subs = new Map<string, Set<(e: TaskNotice) => void>>();
  let started: Promise<unknown> | null = null;
  const on = (payload: string) => {
    let v: unknown;
    try {
      v = JSON.parse(payload);
    } catch {
      return;
    }
    const n = Notice.safeParse(v);
    if (!n.success) return;
    for (const fn of subs.get(n.data.org) ?? []) fn({ id: n.data.id, state: n.data.state, seq: n.data.seq });
  };
  return {
    subscribe: async (org, fn) => {
      started ??= src.listen("mandat_tasks", on).catch(() => {
        started = null; // the next subscriber tries again; the stream falls back to its poll meanwhile
      });
      await started;
      const set = subs.get(org) ?? new Set();
      set.add(fn);
      subs.set(org, set);
      return () => {
        set.delete(fn);
        if (set.size === 0) subs.delete(org);
      };
    },
  };
}

/** A pg client that LISTENs, reconnecting with a backoff when the connection drops. */
export function pgNotifySource(url: string): NotifySource {
  return {
    listen: async (channel, fn) => {
      const pg = (await import("pg")).default;
      let client: InstanceType<typeof pg.Client> | null = null;
      let stopped = false;
      let delay = 1000;
      const connect = async (): Promise<void> => {
        const c = new pg.Client({ connectionString: url });
        c.on("notification", (m) => {
          if (m.channel === channel && m.payload) fn(m.payload);
        });
        c.on("error", () => {
          if (stopped) return;
          client = null;
          setTimeout(() => void connect().catch(() => undefined), delay).unref();
          delay = Math.min(delay * 2, 30_000);
        });
        await c.connect();
        await c.query(`listen ${channel}`);
        client = c;
        delay = 1000;
      };
      await connect();
      return async () => {
        stopped = true;
        await client?.end().catch(() => undefined);
      };
    },
  };
}

let shared: TaskWaker | null | undefined;
/** The process's waker from MANDAT_EVENTS_DB_URL, or null (poll). */
export function sharedWaker(env: Record<string, string | undefined> = process.env): TaskWaker | null {
  if (shared === undefined) shared = env.MANDAT_EVENTS_DB_URL ? taskWaker(pgNotifySource(env.MANDAT_EVENTS_DB_URL)) : null;
  return shared;
}

// D-952: each open stream reads the database (a poll every 2 s, the system every 15 s); a profile may hold at most
// MAX_STREAMS at once in one process (a browser opens at most 6 HTTP/1.1 connections per host anyway).
export const MAX_STREAMS = 6;
const openStreams = new Map<string, number>();

/** GET /api/events — the org's task changes and the system's state as SSE. */
export async function getOrgEvents(req: Request, d: ApiDeps, waker: TaskWaker | null, o: { pollMs?: number; systemEveryMs?: number; maxMs?: number } = {}): Promise<Response> {
  const c = await who(req, d);
  if (c instanceof Response) return c;
  if ((openStreams.get(c.uid) ?? 0) >= MAX_STREAMS) return json(429, { error: "too_many_streams" });
  openStreams.set(c.uid, (openStreams.get(c.uid) ?? 0) + 1);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const n = (openStreams.get(c.uid) ?? 1) - 1;
    if (n > 0) openStreams.set(c.uid, n);
    else openStreams.delete(c.uid);
  };
  const enc = new TextEncoder();
  const pollMs = o.pollMs ?? 2000;
  const systemEveryMs = o.systemEveryMs ?? 15_000;
  const maxMs = o.maxMs ?? 240_000;
  const sig = async (): Promise<string> => {
    const r = await asUser(d.db, c.uid, (sql) => sql.query<{ n: number; s: string; u: string | null }>("select count(*)::int as n, coalesce(sum(seq), 0)::text as s, max(updated_at)::text as u from public.tasks where org_id = $1::uuid", [c.org]));
    const x = r.rows[0];
    return `${x?.n ?? 0}:${x?.s ?? 0}:${x?.u ?? ""}`;
  };
  const timers: ReturnType<typeof setTimeout>[] = [];
  let off: (() => void) | null = null;
  let closed = false;
  const body = new ReadableStream<Uint8Array>({
    async start(ctl) {
      const close = () => {
        if (closed) return;
        closed = true;
        release();
        for (const t of timers) clearTimeout(t);
        off?.();
        try {
          ctl.close();
        } catch {
          // the client left first
        }
      };
      const send = (event: string, data: unknown) => {
        if (!closed) ctl.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      req.signal.addEventListener("abort", close);
      timers.push(setTimeout(close, maxMs));
      const system = async () => {
        if (closed) return;
        try {
          send("system", await readSystem(d, c.uid, c.org));
        } catch {
          return close();
        }
        timers.push(setTimeout(() => void system(), systemEveryMs));
      };
      await system();
      off = waker ? await waker.subscribe(c.org, (e) => send("tasks", e)).catch(() => null) : null;
      if (off) {
        const ping = () => {
          if (closed) return;
          ctl.enqueue(enc.encode(": ping\n\n"));
          timers.push(setTimeout(ping, 15_000));
        };
        timers.push(setTimeout(ping, 15_000));
        return;
      }
      // no LISTEN: compare a signature of the org's tasks
      let last = await sig().catch(() => "");
      const poll = async () => {
        if (closed) return;
        try {
          const now = await sig();
          if (now !== last) {
            last = now;
            send("tasks", { changed: true });
          }
        } catch {
          return close();
        }
        timers.push(setTimeout(() => void poll(), pollMs));
      };
      timers.push(setTimeout(() => void poll(), pollMs));
    },
    cancel() {
      closed = true;
      release();
      for (const t of timers) clearTimeout(t);
      off?.();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } });
}
