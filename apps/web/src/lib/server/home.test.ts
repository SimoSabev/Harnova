import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HOME_DEFAULT, homePreset } from "@mandat/contract";
import { DEMO_ORG_ID, DEMO_REPO_ID } from "../../../../worker/src/online/seed";
import { deleteHomeLayout, putHomeLayout } from "./api";
import type { ApiDeps } from "./api";
import { RateLimiter } from "./guard";
import { homeProjects, readHomeLayout } from "./home";
import { asService } from "./sql";
import { U, webDb } from "./web-db.test-helper";
import { workspaceList } from "./workspace-list";
import { translator } from "../../i18n/t";

let db: Awaited<ReturnType<typeof webDb>>;
let deps: ApiDeps;
let who: string | null = U.viewer;
const csrf = "c".repeat(43);
beforeAll(async () => {
  db = await webDb();
  deps = { db, user: () => Promise.resolve(who), secondFactor: () => Promise.resolve(null), createLimiter: new RateLimiter(10, 60_000) };
});
afterAll(async () => db.end());

const send = (method: "PUT" | "DELETE", body: unknown, h: Record<string, string> = {}) =>
  new Request("http://localhost:3000/api/home/layout", { method, headers: { host: "localhost:3000", origin: "http://localhost:3000", cookie: `mandat_csrf=${csrf}`, "x-mandat-csrf": csrf, "content-type": "application/json", ...h }, body: JSON.stringify(body) });
const conv = (id: string, status: string, at: string, purpose = "project") =>
  asService(db, (sql) => sql.query("insert into public.conversations (id, org_id, repo_id, agent, budget_usd, expires_at, status, purpose, updated_at) values ($1, $2::uuid, $3::uuid, 'fake:x', 1, now() + interval '1 day', $4, $5, $6::timestamptz)", [id, DEMO_ORG_ID, DEMO_REPO_ID, status, purpose, at]));

// D-827: Home's step follows the project's own newest interview (the bug: it only knew whether the brief was approved)
describe("the projects of Home with their newest interview (D-827)", () => {
  it("no interview → null; then the newest project interview (a task conversation is not one)", async () => {
    await db.query("update public.repos set brief_hash = null, brief_approved_at = null where id = $1::uuid", [DEMO_REPO_ID]);
    const before = (await homeProjects(db, DEMO_ORG_ID)).find((p) => p.id === DEMO_REPO_ID);
    expect(before).toMatchObject({ brief: false, interview: null });
    await conv("c_home_old", "failed", "2026-12-01T08:00:00Z");
    await conv("c_home_new", "idle", "2026-12-02T08:00:00Z");
    await conv("c_home_task", "running", "2026-12-02T09:00:00Z", "task");
    const p = (await homeProjects(db, DEMO_ORG_ID)).find((x) => x.id === DEMO_REPO_ID);
    expect(p?.interview).toEqual({ id: "c_home_new", status: "idle", phase: "conversation", ended: false });
    // past its time it is ended, though the worker has not written "expired" yet
    await db.query("update public.conversations set expires_at = now() - interval '1 minute' where id = 'c_home_new'");
    expect((await homeProjects(db, DEMO_ORG_ID)).find((x) => x.id === DEMO_REPO_ID)?.interview?.ended).toBe(true);
  });
  it("the list marks a project interview, so Home can count and fold them", async () => {
    const rows = await workspaceList(db, U.owner, DEMO_ORG_ID, translator("en"));
    expect(rows.find((r) => r.id === "c_home_new")?.interview).toBe(true);
    expect(rows.find((r) => r.id === "c_home_task")?.interview).toBeUndefined();
  });
});

// D-827: the layout is the person's, on the server: any member saves their own; the schema guards it; reset deletes it
describe("the person's Home layout (D-827)", () => {
  it("default without a row; Origin, CSRF and the schema; saved per person; reset back to the default", async () => {
    expect(await readHomeLayout(db, U.viewer, DEMO_ORG_ID)).toEqual(HOME_DEFAULT);
    who = null;
    expect((await putHomeLayout(send("PUT", homePreset("focus")), deps)).status).toBe(401);
    who = U.viewer;
    expect((await putHomeLayout(send("PUT", homePreset("focus"), { origin: "https://evil.example" }), deps)).status).toBe(403);
    expect((await putHomeLayout(send("PUT", homePreset("focus"), { "x-mandat-csrf": "d".repeat(43) }), deps)).status).toBe(403);
    const bad = await putHomeLayout(send("PUT", { ...homePreset("focus"), density: "huge" }), deps);
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "bad_layout" });
    // a viewer may arrange their own Home
    const mine = { ...homePreset("focus"), preset: "custom" as const, density: "compact" as const };
    expect((await putHomeLayout(send("PUT", mine), deps)).status).toBe(200);
    expect(await readHomeLayout(db, U.viewer, DEMO_ORG_ID)).toEqual(mine);
    // saved again: one row, the newest wins
    expect((await putHomeLayout(send("PUT", homePreset("stage")), deps)).status).toBe(200);
    expect(await readHomeLayout(db, U.viewer, DEMO_ORG_ID)).toEqual(homePreset("stage"));
    // another person's Home is untouched, and they cannot read this one (RLS)
    expect(await readHomeLayout(db, U.approver, DEMO_ORG_ID)).toEqual(HOME_DEFAULT);
    const seen = await db.query<{ n: string }>("select count(*)::text as n from public.home_layouts");
    expect(seen.rows[0]?.n).toBe("1");
    expect((await deleteHomeLayout(send("DELETE", {}), deps)).status).toBe(200);
    expect(await readHomeLayout(db, U.viewer, DEMO_ORG_ID)).toEqual(HOME_DEFAULT);
  });
});
