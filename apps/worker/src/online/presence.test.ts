import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pgliteDb } from "./pglite-db.test-helper.js";
import { DEMO_ORG_ID, DEMO_REPO_ID, seedMinimal } from "./seed.js";
import { drainWorker, proxyHealth, startPresence } from "./presence.js";
import { setWorkerState } from "./workers.js";

// D-939, D-945: a worker beats in the background, stops when it hears it was declared dead (the fence), and on a stop
// signal drains: no new claims, a grace period for its tasks, then hands back what is left and leaves as stopped.
let db: Awaited<ReturnType<typeof pgliteDb>>;
const W = { id: "w_presence1", host: "vps-1", storage: "vps-1", version: "0.1.0", capacity: 1 };
beforeAll(async () => {
  db = await pgliteDb();
  await seedMinimal(db, { remoteUrl: "file:///tmp/x.git" });
});
afterAll(() => db.end());
beforeEach(async () => {
  await db.query("delete from public.tasks");
  await db.query("delete from private.workers");
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("startPresence (D-939)", () => {
  it("registers at once and beats with the running count and the proxy's health", async () => {
    let running = 0;
    const p = await startPresence({ db, identity: W, running: () => running, proxyOk: () => Promise.resolve(true), everyMs: 20 });
    expect((await db.query("select state from private.workers where id = $1", [W.id])).rows).toEqual([{ state: "online" }]);
    running = 1;
    await wait(80);
    expect((await db.query("select running, proxy_ok from private.workers where id = $1", [W.id])).rows).toEqual([{ running: 1, proxy_ok: true }]);
    await p.stop();
  });
  it("the fence: a worker marked stopped by another hears it and calls onFenced once", async () => {
    const fenced: string[] = [];
    const p = await startPresence({ db, identity: W, running: () => 0, proxyOk: () => Promise.resolve(null), everyMs: 20, onFenced: (why) => fenced.push(why) });
    await setWorkerState(db, W.id, "stopped");
    await wait(80);
    expect(fenced).toEqual(["stopped"]);
    await p.stop();
  });
  it("a database that is down for a beat is no fence (the next beat tries again)", async () => {
    const fenced: string[] = [];
    let down = true;
    const flaky = { ...db, query: async <T>(q: string, a?: unknown[]) => { if (down && q.startsWith("update private.workers set beat_at")) throw Object.assign(new Error("x"), { code: "ECONNREFUSED" }); return db.query<T>(q, a); } };
    const p = await startPresence({ db: flaky, identity: W, running: () => 0, proxyOk: () => Promise.resolve(null), everyMs: 20, onFenced: (why) => fenced.push(why) });
    await wait(60);
    down = false;
    await wait(60);
    expect(fenced).toEqual([]);
    await p.stop();
  });
});

describe("drainWorker (D-945)", () => {
  it("tasks that finish within the grace are not touched; what is left goes back to the queue; the worker leaves stopped", async () => {
    await db.query("insert into private.workers (id, host, storage, version, capacity) values ($1, 'h', 's', '0', 1)", [W.id]);
    for (const id of ["t_fast", "t_slow"]) await db.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, state, claimed_by) values ($1, $2, $3, 'bugfix', 'claude', 'x', 'RUNNING', $4)", [id, DEMO_ORG_ID, DEMO_REPO_ID, W.id]);
    const inFlight = new Set(["t_fast", "t_slow"]);
    setTimeout(() => inFlight.delete("t_fast"), 20);
    const r = await drainWorker({ db, id: W.id, inFlight: () => [...inFlight], graceMs: 120, pollMs: 10 });
    expect(r).toEqual({ released: ["t_slow"] });
    expect((await db.query("select state from public.tasks where id = 't_slow'")).rows).toEqual([{ state: "CREATED" }]);
    expect((await db.query("select state from private.workers where id = $1", [W.id])).rows).toEqual([{ state: "stopped" }]);
  });
  it("nothing in flight → stopped at once, nothing released", async () => {
    await db.query("insert into private.workers (id, host, storage, version, capacity) values ($1, 'h', 's', '0', 1)", [W.id]);
    const t0 = Date.now();
    expect(await drainWorker({ db, id: W.id, inFlight: () => [], graceMs: 5000, pollMs: 10 })).toEqual({ released: [] });
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

describe("proxyHealth (D-944)", () => {
  it("true on 200 from /healthz, false on an error or a refused port, never throws", async () => {
    expect(await proxyHealth("http://127.0.0.1:9/healthz", 200)).toBe(false);
    const ok = await proxyHealth("http://x/healthz", 200, () => Promise.resolve(new Response("{}", { status: 200 })));
    expect(ok).toBe(true);
    expect(await proxyHealth("http://x/healthz", 200, () => Promise.resolve(new Response("", { status: 503 })))).toBe(false);
  });
});
