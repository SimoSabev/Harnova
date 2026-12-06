import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ApiDeps } from "./api";
import { RateLimiter } from "./guard";
import { getOrgEvents, getSystemStatus, taskWaker } from "./system";
import type { NotifySource } from "./system";
import { U, webDb } from "./web-db.test-helper";

// D-943, D-944: the web shows the system honestly — workers online, the queue, the proxy as the workers saw it — and
// pushes task changes to the open pages without a refresh (SSE, woken by LISTEN/NOTIFY, else a poll).
let db: Awaited<ReturnType<typeof webDb>>;
let deps: ApiDeps;
let who: string | null = U.approver;
beforeAll(async () => {
  db = await webDb();
  deps = { db, user: () => Promise.resolve(who), secondFactor: () => Promise.resolve(null), createLimiter: new RateLimiter(10, 60_000) };
});
afterAll(async () => db.end());
const get = (p: string, signal?: AbortSignal) => new Request(`http://localhost:3000${p}`, { headers: { host: "localhost:3000" }, ...(signal ? { signal } : {}) });
const orgOf = async () => (await db.query<{ org_id: string }>("select org_id::text as org_id from public.members where user_id = $1", [U.approver])).rows[0]?.org_id ?? "";

/** Reads SSE events off a response until `n` events or `ms` pass. */
async function events(r: Response, n: number, ms: number): Promise<{ event: string; data: unknown }[]> {
  const out: { event: string; data: unknown }[] = [];
  const reader = r.body?.getReader();
  if (!reader) return out;
  const dec = new TextDecoder();
  let buf = "";
  const until = Date.now() + ms;
  while (out.length < n && Date.now() < until) {
    const chunk = await Promise.race([reader.read(), new Promise<{ done: true; value: undefined }>((res) => setTimeout(() => res({ done: true, value: undefined }), Math.max(1, until - Date.now())))]);
    if (chunk.done) break;
    buf += dec.decode(chunk.value);
    for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = /^event: (.+)$/m.exec(block)?.[1];
      const data = /^data: (.+)$/m.exec(block)?.[1];
      if (ev && data) out.push({ event: ev, data: JSON.parse(data) as unknown });
    }
  }
  await reader.cancel().catch(() => undefined);
  return out;
}

describe("GET /api/status (D-944)", () => {
  it("signed out → 401; no worker → health no_worker and the org's queue", async () => {
    who = null;
    expect((await getSystemStatus(get("/api/status"), deps)).status).toBe(401);
    who = U.approver;
    await db.query("delete from private.workers");
    const r = await getSystemStatus(get("/api/status"), deps);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const b = (await r.json()) as { health: string; status: { workers_online: number; queued_org: number } };
    expect(b.health).toBe("no_worker");
    expect(b.status.workers_online).toBe(0);
    expect(typeof b.status.queued_org).toBe("number");
  });
  it("a live worker → ok; a worker that cannot reach its proxy → degraded", async () => {
    await db.query("insert into private.workers (id, host, storage, version, capacity, proxy_ok) values ('w_webtest1', 'vps-1', 'vps-1', '0.1.0', 2, true)");
    expect(((await (await getSystemStatus(get("/api/status"), deps)).json()) as { health: string }).health).toBe("ok");
    await db.query("update private.workers set proxy_ok = false where id = 'w_webtest1'");
    expect(((await (await getSystemStatus(get("/api/status"), deps)).json()) as { health: string }).health).toBe("degraded");
    await db.query("delete from private.workers");
  });
});

describe("taskWaker (D-943)", () => {
  it("fans one LISTEN out by org; a payload that is not ours is dropped; unsubscribe stops delivery", async () => {
    let push: (p: string) => void = () => undefined;
    const src: NotifySource = { listen: (_ch, fn) => ((push = fn), Promise.resolve(() => Promise.resolve())) };
    const w = taskWaker(src);
    const a: unknown[] = [];
    const b: unknown[] = [];
    const offA = await w.subscribe("00000000-0000-4000-8000-00000000000a", (e) => a.push(e));
    await w.subscribe("00000000-0000-4000-8000-00000000000b", (e) => b.push(e));
    push(JSON.stringify({ org: "00000000-0000-4000-8000-00000000000a", id: "t_1", state: "RUNNING", seq: 3 }));
    push("not json");
    push(JSON.stringify({ org: "x", id: "t_2", state: "RUNNING", seq: 1 }));
    offA();
    push(JSON.stringify({ org: "00000000-0000-4000-8000-00000000000a", id: "t_3", state: "CLOSED", seq: 4 }));
    expect(a).toEqual([{ id: "t_1", state: "RUNNING", seq: 3 }]);
    expect(b).toEqual([]);
  });
  it("the migration's trigger really notifies on a task change (PGlite LISTEN)", async () => {
    const org = "e2000000-0000-4000-8000-0000000000aa";
    const got: string[] = [];
    // a fresh PGlite with the migrations, listened to directly
    const pg = (await import("../../../../../scripts/test-db.mjs")) as { freshDb: () => Promise<{ listen: (c: string, f: (p: string) => void) => Promise<() => Promise<void>>; query: (q: string, p?: unknown[]) => Promise<unknown>; close: () => Promise<void> }> };
    const fresh = await pg.freshDb();
    try {
      await fresh.listen("mandat_tasks", (p) => got.push(p));
      await fresh.query("insert into public.orgs (id, name) values ($1, 'x')", [org]);
      await fresh.query("insert into public.repos (id, org_id, provider, full_name, remote_url) values ('d0000000-0000-4000-8000-0000000000aa', $1, 'local', 'local/a', 'file:///tmp/a.git')", [org]);
      await fresh.query("insert into public.tasks (id, org_id, repo_id, type, agent, text) values ('t_n1', $1, 'd0000000-0000-4000-8000-0000000000aa', 'bugfix', 'claude', 'x')", [org]);
      await fresh.query("update public.tasks set state = 'CONTRACTED', seq = seq + 1 where id = 't_n1'");
      await new Promise((r) => setTimeout(r, 50));
      expect(got.map((p) => (JSON.parse(p) as { state: string }).state)).toEqual(["CREATED", "CONTRACTED"]);
      expect(JSON.parse(got[0] ?? "{}")).toMatchObject({ org, id: "t_n1" });
    } finally {
      await fresh.close();
    }
  });
});

describe("GET /api/events (D-943)", () => {
  it("signed out → 401; a stream that starts with the system and carries the org's task changes, not another org's", async () => {
    who = null;
    expect((await getOrgEvents(get("/api/events"), deps, null)).status).toBe(401);
    who = U.approver;
    const org = await orgOf();
    let push: (p: string) => void = () => undefined;
    const waker = taskWaker({ listen: (_c, fn) => ((push = fn), Promise.resolve(() => Promise.resolve())) });
    const ac = new AbortController();
    const r = await getOrgEvents(get("/api/events", ac.signal), deps, waker, { systemEveryMs: 60_000 });
    expect(r.headers.get("content-type")).toMatch(/text\/event-stream/);
    setTimeout(() => {
      push(JSON.stringify({ org: "00000000-0000-4000-8000-0000000000ff", id: "t_other", state: "RUNNING", seq: 1 }));
      push(JSON.stringify({ org, id: "t_mine", state: "VERIFY_1", seq: 7 }));
    }, 30);
    const ev = await events(r, 2, 2000);
    ac.abort();
    expect(ev[0]?.event).toBe("system");
    expect(ev[1]).toEqual({ event: "tasks", data: { id: "t_mine", state: "VERIFY_1", seq: 7 } });
  });
  it("without LISTEN (a pooler that cannot) the stream polls and still says a task changed", async () => {
    const ac = new AbortController();
    const r = await getOrgEvents(get("/api/events", ac.signal), deps, null, { pollMs: 20, systemEveryMs: 60_000 });
    const t = (await db.query<{ id: string }>("select id from public.tasks t join public.members m on m.org_id = t.org_id where m.user_id = $1 limit 1", [U.approver])).rows[0]?.id ?? "";
    setTimeout(() => void db.query("update public.tasks set seq = seq + 1, updated_at = now() where id = $1", [t]), 60);
    const ev = await events(r, 2, 2000);
    ac.abort();
    expect(ev.map((e) => e.event)).toEqual(["system", "tasks"]);
    expect(ev[1]?.data).toEqual({ changed: true });
  });
  it("D-952: at most 6 open streams per profile (each one reads the database); the 7th is 429 until one closes", async () => {
    const acs = Array.from({ length: 7 }, () => new AbortController());
    const rs: Response[] = [];
    for (const ac of acs.slice(0, 6)) rs.push(await getOrgEvents(get("/api/events", ac.signal), deps, null, { pollMs: 60_000, systemEveryMs: 60_000 }));
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    const seventh = await getOrgEvents(get("/api/events", acs[6]?.signal), deps, null, { pollMs: 60_000, systemEveryMs: 60_000 });
    expect(seventh.status).toBe(429);
    expect(await seventh.json()).toEqual({ error: "too_many_streams" });
    acs[0]?.abort();
    await new Promise((r) => setTimeout(r, 20));
    const again = await getOrgEvents(get("/api/events", acs[6]?.signal), deps, null, { pollMs: 60_000, systemEveryMs: 60_000 });
    expect(again.status).toBe(200);
    for (const ac of acs) ac.abort();
  });
});
