import { describe, expect, it } from "vitest";
import type { Db, Sql } from "../sql";
import { clientAddr, onlineRunner } from "./runner";

// D-1052: the web serves the runner protocol (/api/runner/*), so `mandat runner connect --url <the site>` works on
// Vercel with nothing public on the VPS. The database work runs as service_role, as in the hosted worker.
const ON = { MANDAT_ONLINE: "1", BETTER_AUTH_URL: "https://site.test", BETTER_AUTH_SECRET: "s".repeat(40), MANDAT_DB_URL: "postgresql://x@db.test/x" }; // test values only
const KEY = { MANDAT_RUNNER_JWT_SECRET: "k".repeat(48) }; // test value only

function fakeDb(): Db & { seen: string[] } {
  const seen: string[] = [];
  const sql: Sql = { query: async (text) => (seen.push(text), { rows: [] as never[] }) };
  return { seen, query: sql.query, connect: async () => ({ ...sql, release: () => undefined }) };
}
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://site.test${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("the runner protocol on the web (D-1052)", () => {
  it("off outside online mode (404) and without the runner key (503 runner_off)", async () => {
    expect((await onlineRunner({}, fakeDb())(post("/api/runner/register", {}))).status).toBe(404);
    const r = await onlineRunner(ON, fakeDb())(post("/api/runner/register", {}));
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "runner_off" });
  });

  it("with the key: zod at the edge (400), and a token request runs as service_role (401 for an unknown runner)", async () => {
    const db = fakeDb();
    const h = onlineRunner({ ...ON, ...KEY }, db);
    expect((await h(post("/api/runner/register", { token: "x" }))).status).toBe(400);
    expect(db.seen).toEqual([]);
    const r = await h(post("/api/runner/token", { runner_id: "3f2a6c1e-8b7d-4e5f-9a0b-1c2d3e4f5a6b", secret: `mrs_${"0".repeat(64)}` }));
    expect(r.status).toBe(401);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(db.seen).toEqual(["begin", "select set_config('role', 'service_role', true)", expect.stringContaining("private.runner_seen"), "commit"]);
    expect((await h(post("/api/runner/nothing", {}))).status).toBe(404);
  });

  it("the client's address: the first hop of the host's header (x-vercel-forwarded-for on Vercel)", () => {
    expect(clientAddr(new Headers({ "x-vercel-forwarded-for": "203.0.113.7, 10.0.0.1" }), ["x-vercel-forwarded-for"])).toBe("203.0.113.7");
    expect(clientAddr(new Headers({ "x-forwarded-for": "203.0.113.8" }), ["x-vercel-forwarded-for"])).toBe("?");
  });
});
