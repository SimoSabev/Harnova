import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getHealthz, getReadyz } from "./health";
import type { Db } from "./sql";
import { webDb } from "./web-db.test-helper";

const fake = (query: Db["query"]): Db => ({ query, connect: () => Promise.reject(new Error("no")) });

describe("web probes (D-946)", () => {
  it("healthz is always 200; readyz is 200 while the database answers, 503 db on an error or a slow answer, no detail", async () => {
    expect(getHealthz().status).toBe(200);
    expect((await getReadyz(fake(() => Promise.resolve({ rows: [] })))).status).toBe(200);
    const bad = await getReadyz(fake(() => Promise.reject(new Error("password authentication failed for user mandat_web"))));
    expect(bad.status).toBe(503);
    expect(await bad.text()).toBe('{"ok":false,"why":"db"}');
    const slow = await getReadyz(fake(() => new Promise(() => undefined)), { timeoutMs: 30 });
    expect(slow.status).toBe(503);
  });
});

describe("readyz?need=worker for the external uptime monitor (D-951)", () => {
  let db: Awaited<ReturnType<typeof webDb>>;
  beforeAll(async () => {
    db = await webDb();
  });
  afterAll(async () => db.end());
  it("no live worker → 503 no_worker; one beating worker → 200; a silent one does not count; only yes or no", async () => {
    await db.query("delete from private.workers");
    const none = await getReadyz(db, { needWorker: true });
    expect(none.status).toBe(503);
    expect(await none.text()).toBe('{"ok":false,"why":"no_worker"}');
    await db.query("insert into private.workers (id, host, storage, version, capacity, beat_at) values ('w_stale0001', 'vps-1', 'vps-1', '0.1.0', 2, now() - interval '5 minutes')");
    expect((await getReadyz(db, { needWorker: true })).status).toBe(503);
    await db.query("insert into private.workers (id, host, storage, version, capacity) values ('w_live00001', 'vps-2', 'vps-2', '0.1.0', 2)");
    const ok = await getReadyz(db, { needWorker: true });
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('{"ok":true}');
    expect((await getReadyz(db)).status).toBe(200);
    await db.query("delete from private.workers");
  });
});
