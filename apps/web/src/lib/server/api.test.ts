import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteMemoryRoute, getBoard, getInbox, getTaskList, getMemory, getMemoryHistory, getTask, patchMemoryRoute, postApprove, postFailureLabel, postMemory, postMemoryConsolidate, postRetry, postStop, postTask } from "./api";
import type { ApiDeps } from "./api";
import { RateLimiter } from "./guard";
import { U, changesetOf, webDb } from "./web-db.test-helper";

let db: Awaited<ReturnType<typeof webDb>>;
let deps: ApiDeps;
const sent: string[] = [];
let who: string | null = U.approver;
const csrf = "c".repeat(43);
beforeAll(async () => {
  db = await webDb();
  deps = { db, user: () => Promise.resolve(who), secondFactor: () => Promise.resolve(null), broadcast: (topic) => (sent.push(topic), Promise.resolve()), createLimiter: new RateLimiter(10, 60_000) };
});
afterAll(async () => db.end());

const get = (p: string) => new Request(`http://localhost:3000${p}`, { headers: { host: "localhost:3000" } });
const post = (p: string, body: unknown, h: Record<string, string> = {}) =>
  new Request(`http://localhost:3000${p}`, { method: "POST", headers: { host: "localhost:3000", origin: "http://localhost:3000", cookie: `mandat_csrf=${csrf}`, "x-mandat-csrf": csrf, "content-type": "application/json", ...h }, body: JSON.stringify(body) });

describe("API (т. 8.1)", () => {
  it("без вход → 401; GET inbox/board/task", async () => {
    who = null;
    expect((await getInbox(get("/api/inbox"), deps)).status).toBe(401);
    who = U.approver;
    const ib = (await (await getInbox(get("/api/inbox"), deps)).json()) as { items: unknown[]; waiting?: unknown };
    // D-624: the desktop's badge takes the list's own waiting count
    expect(typeof ib.waiting).toBe("number");
    expect(ib.items).toHaveLength(3);
    expect((await getBoard(get("/api/board?since=nope"), deps)).status).toBe(400);
    expect((await getBoard(get("/api/board?column=5"), deps)).status).toBe(200);
    expect((await getTask(get("/api/tasks/t_seed_failed"), deps, "t_seed_failed")).status).toBe(200);
    expect((await getTask(get("/api/tasks/x"), deps, "t_nope")).status).toBe(404);
  });
  it("POST: Origin + CSRF + zod", async () => {
    expect((await postStop(post("/api/tasks/t_seed_docs/stop", {}, { origin: "https://evil.example" }), deps, "t_seed_docs")).status).toBe(403);
    expect((await postStop(post("/api/tasks/t_seed_docs/stop", {}, { "x-mandat-csrf": "d".repeat(43) }), deps, "t_seed_docs")).status).toBe(403);
    expect((await postTask(post("/api/tasks", { type: "bugfix", agent: "claude", text: "x", extra: 1 }), deps)).status).toBe(400);
    // D-600: "work right away" on a project without an approved brief waits for the interview
    const gated = await postTask(post("/api/tasks", { type: "bugfix", agent: "claude", text: "x", repo: "d0000000-0000-4000-8000-0000000000b1" }), deps);
    expect(gated.status).toBe(409);
    expect(await gated.json()).toEqual({ error: "project_interview_required", repo: "d0000000-0000-4000-8000-0000000000b1" });
    const cs = await changesetOf(db, "t_seed_bugfix");
    expect((await postApprove(post(`/api/changesets/${cs.id}/approve`, { head_sha: "zz" }), deps, cs.id)).status).toBe(400);
    expect((await postApprove(post("/api/changesets/x/approve", {}), deps, "x")).status).toBe(404);
  });
  it("POST /api/tasks ≤ 10/мин; stop → BLOCKED stopped (не е в inbox); retry → CREATED; failure-label; broadcast", async () => {
    deps.createLimiter = new RateLimiter(10, 60_000);
    for (let i = 0; i < 10; i++) expect((await postTask(post("/api/tasks", { type: "bugfix", agent: "claude", text: `задача ${i}` }), deps)).status).toBe(201);
    expect((await postTask(post("/api/tasks", { type: "bugfix", agent: "claude", text: "11" }), deps)).status).toBe(429);
    expect((await postStop(post("/api/tasks/t_seed_docs/stop", {}), deps, "t_seed_docs")).status).toBe(200);
    expect((await postStop(post("/api/tasks/t_seed_docs/stop", {}), deps, "t_seed_docs")).status).toBe(409);
    const ib = (await (await getInbox(get("/api/inbox"), deps)).json()) as { items: { id: string }[] };
    expect(ib.items.map((t) => t.id)).not.toContain("t_seed_docs");
    expect((await postRetry(post("/api/tasks/t_seed_failed/retry", {}), deps, "t_seed_failed")).status).toBe(200);
    expect((await postRetry(post("/api/tasks/t_seed_css/retry", {}), deps, "t_seed_css")).status).toBe(409);
    const v = (await db.query<{ id: string }>("select id::text as id from public.verdicts where task_id = 't_seed_failed'")).rows[0]?.id as string;
    expect((await postFailureLabel(post(`/api/verdicts/${v}/failure-label`, { layer: "agent", label: "изтрит тест" }), deps, v)).status).toBe(200);
    // ML2 (Г): a person's label on a failure becomes a trial lesson of the project, with the verdict's provenance
    const learned = (await db.query<{ text: string; status: string; source: string; provenance: { learned_from?: string; task_id?: string } }>("select text, status, source, provenance from public.memory_items where provenance->>'learned_from' = 'human'")).rows;
    expect(learned).toEqual([expect.objectContaining({ status: "trial", source: "harness", provenance: expect.objectContaining({ learned_from: "human", task_id: "t_seed_failed" }) })]);
    expect(learned[0]?.text).toContain("as agent: изтрит тест");
    expect(sent).toContain("task:t_seed_docs");
    expect(sent.some((t) => t.endsWith(":board"))).toBe(true);
    who = U.viewer;
    expect((await postRetry(post("/api/tasks/t_seed_docs/retry", {}), deps, "t_seed_docs")).status).toBe(403);
  });
});

describe("API на паметта (D-400)", () => {
  it("без вход 401; CSRF; създаване, редакция, история, подреждане, изтриване", async () => {
    who = null;
    expect((await getMemory(get("/api/memory"), deps)).status).toBe(401);
    who = U.owner;
    expect((await postMemory(post("/api/memory", { text: "Отговаряй кратко", kind: "preference", scope: "user" }, { "x-mandat-csrf": "d".repeat(43) }), deps)).status).toBe(403);
    const c = await postMemory(post("/api/memory", { text: "Отговаряй кратко", kind: "preference", scope: "user" }), deps);
    expect(c.status).toBe(201);
    const id = ((await c.json()) as { item: { id: string } }).item.id;
    expect((await patchMemoryRoute(post(`/api/memory/${id}`, { action: "pin", pinned: true }), deps, id)).status).toBe(200);
    const h = (await (await getMemoryHistory(get(`/api/memory/${id}/history`), deps, id)).json()) as { events: { action: string }[] };
    expect(h.events.map((e) => e.action)).toEqual(["created", "pinned"]);
    expect((await postMemoryConsolidate(post("/api/memory/consolidate", {}), deps)).status).toBe(200);
    const o = (await (await getMemory(get("/api/memory"), deps)).json()) as { items: { id: string; pinned: boolean }[] };
    expect(o.items.find((m) => m.id === id)?.pinned).toBe(true);
    expect((await deleteMemoryRoute(post(`/api/memory/${id}`, {}), deps, id)).status).toBe(200);
    who = U.approver;
  });
});

// D-883: the task list's search asks the server, so it reaches tasks past the everyday list's 100 rows
describe("GET /api/tasks/list (D-883)", () => {
  const list = async (q: string, h: Record<string, string> = {}) => {
    const r = await getTaskList(new Request(`http://localhost:3000/api/tasks/list${q}`, { headers: { host: "localhost:3000", ...h } }), deps);
    return { status: r.status, body: (await r.json()) as { tasks?: { id: string; text: string; label: string; project: string | null }[]; found?: number; error?: string } };
  };
  it("not signed in → 401; a filter that is not one → 400", async () => {
    who = null;
    expect((await list("?q=x")).status).toBe(401);
    who = U.viewer;
    expect((await list("")).status).toBe(400);
    expect((await list("?q=%20%20")).status).toBe(400);
    expect((await list("?project=nope")).status).toBe(400);
    expect((await list(`?q=${"a".repeat(201)}`)).status).toBe(400);
    who = U.approver;
  });
  it("the rows whose title has every word, from the whole list, in the person's language", async () => {
    who = U.viewer;
    await db.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, state, last_result, outcome_decided, updated_at) select 't_api_old', org_id, repo_id, 'bugfix', 'claude', 'An old loaf from the summer', 'CLOSED', 'VERIFIED', true, now() - interval '60 days' from public.tasks where id = 't_seed_css'");
    const r = await list("?q=summer%20LOAF");
    expect(r.status).toBe(200);
    expect(r.body.tasks?.map((x) => x.id)).toEqual(["t_api_old"]);
    expect(r.body.found).toBe(1);
    expect((await list("?q=no-such-task-anywhere")).body).toEqual({ tasks: [], found: 0 });
    const bg = await list("?q=summer", { cookie: "lang=bg" });
    expect(bg.body.tasks?.[0]?.label).not.toBe(r.body.tasks?.[0]?.label);
    who = U.approver;
  });
  it("a project leaves only its tasks", async () => {
    const repo = (await db.query<{ id: string }>("select id::text as id from public.repos limit 1")).rows[0]?.id as string;
    const mine = await list(`?project=${repo}`);
    expect(mine.status).toBe(200);
    expect(mine.body.tasks?.length).toBeGreaterThan(3);
    expect(mine.body.tasks?.every((x) => x.project === repo)).toBe(true);
    expect((await list("?project=d0000000-0000-4000-8000-00000000ffff")).body).toEqual({ tasks: [], found: 0 });
  });
});
