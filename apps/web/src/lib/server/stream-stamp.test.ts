import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_ORG_ID, DEMO_OWNER_ID, DEMO_REPO_ID } from "../../../../worker/src/online/seed";
import { streamConversation, streamTask } from "./api";
import type { ApiDeps } from "./api";
import { taskStamp } from "./chat-feed";
import { conversationStamp } from "./conversation";
import { RateLimiter } from "./guard";
import { asService } from "./sql";
import type { Db, Sql } from "./sql";
import { U, webDb } from "./web-db.test-helper";

// D-1090: a live stream (the task chat every 700 ms, a conversation every 400 ms) reads one cheap stamp per tick and the
// full feed only when the stamp changed. The stamp must change with everything the stream's frame watches, or a change
// would never reach the page.
let db: Awaited<ReturnType<typeof webDb>>;
const H = `sha256:${"d".repeat(64)}`;
beforeAll(async () => {
  db = await webDb();
  await asService(db, async (sql) => {
    await sql.query("insert into public.agent_sessions (id, org_id, task_id, agent, model, role, state, step, touching) values ('s_stamp', $1, 't_seed_docs', 'claude', 'm', 'lead', 'running', 'x', '{}')", [DEMO_ORG_ID]);
    await sql.query("insert into public.session_lines (org_id, session_id, seq, kind, text) values ($1, 's_stamp', 0, 'text', 'hi')", [DEMO_ORG_ID]);
    await sql.query("insert into public.conversations (id, org_id, repo_id, agent, budget_usd, expires_at, status, created_by) values ('c_stamp', $1::uuid, $2::uuid, 'claude', 0.5, now() + interval '1 hour', 'running', $3::uuid)", [DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID]);
    await sql.query("insert into public.conversation_turns (conversation_id, org_id, seq, kind, data) values ('c_stamp', $1::uuid, 0, 'human', '{\"text\":\"hi\"}'::jsonb)", [DEMO_ORG_ID]);
  });
});
afterAll(async () => db.end());

function counting(d: Db): { db: Db; texts: string[] } {
  const texts: string[] = [];
  const wrap = (s: Sql): Sql => ({ query: async <T,>(text: string, params?: unknown[]) => (texts.push(text), s.query<T>(text, params)) });
  return { texts, db: { ...wrap(d), connect: async () => { const c = await d.connect(); return { ...wrap(c), release: () => c.release() }; } } };
}
const get = (p: string) => new Request(`http://localhost:3000${p}`, { headers: { host: "localhost:3000" } });
const deps = (d: Db): ApiDeps => ({ db: d, user: () => Promise.resolve(U.owner), secondFactor: () => Promise.resolve(null), createLimiter: new RateLimiter(10, 60_000) });
const svc = (q: string, p: unknown[] = []) => asService(db, (sql) => sql.query(q, p));

describe("an idle stream reads only its stamp (D-1090)", () => {
  it("the task chat: the full task row is read once at the start and once at the first tick", async () => {
    const c = counting(db);
    const r = await streamTask(get("/api/tasks/t_seed_docs/stream"), deps(c.db), "t_seed_docs", { intervalMs: 15, maxMs: 400 });
    await r.text();
    const ticks = c.texts.filter((t) => t.includes("public.board_column(")).length;
    expect(ticks).toBeLessThanOrEqual(2);
    expect(c.texts.filter((t) => t.includes("json_build_array")).length).toBeGreaterThan(5);
  });

  it("the task chat still sends a new line", async () => {
    const r = await streamTask(get("/api/tasks/t_seed_docs/stream"), deps(db), "t_seed_docs", { intervalMs: 15, maxMs: 600 });
    const reading = r.text();
    await new Promise((ok) => setTimeout(ok, 120));
    await svc("insert into public.session_lines (org_id, session_id, seq, kind, text) values ($1, 's_stamp', 1, 'text', 'later')", [DEMO_ORG_ID]);
    const body = await reading;
    expect(body).toContain("later");
  });

  it("a conversation being answered: its turns are read once at the start and once at the first tick", async () => {
    const c = counting(db);
    const r = await streamConversation(get("/api/conversations/c_stamp/stream"), deps(c.db), "c_stamp", { intervalMs: 15, maxMs: 400 });
    await r.text();
    expect(c.texts.filter((t) => t.includes("from public.conversation_turns where conversation_id = $1 and seq > $2")).length).toBeLessThanOrEqual(2);
  });

  it("a conversation still sends a new turn", async () => {
    const r = await streamConversation(get("/api/conversations/c_stamp/stream"), deps(db), "c_stamp", { intervalMs: 15, maxMs: 600 });
    const reading = r.text();
    await new Promise((ok) => setTimeout(ok, 120));
    await svc("insert into public.conversation_turns (conversation_id, org_id, seq, kind, data) values ('c_stamp', $1::uuid, 1, 'human', '{\"text\":\"an answer\"}'::jsonb)", [DEMO_ORG_ID]);
    expect(await reading).toContain("an answer");
  });
});

describe("the task stamp changes with everything the task chat watches (D-1090)", () => {
  const stamp = () => taskStamp(db, U.owner, DEMO_ORG_ID, "t_seed_docs");
  const changes: [string, () => Promise<unknown>][] = [
    ["a new line", () => svc("insert into public.session_lines (org_id, session_id, seq, kind, text) values ($1, 's_stamp', 50, 'text', 'x')", [DEMO_ORG_ID])],
    ["the state", () => svc("update public.tasks set state = 'VERIFY_1' where id = 't_seed_docs'")],
    ["the result", () => svc("update public.tasks set last_result = 'UNKNOWN' where id = 't_seed_docs'")],
    ["the wait reason", () => svc("update public.tasks set wait_reason = 'tool_approval' where id = 't_seed_docs'")],
    ["steerable", () => svc("update public.tasks set steerable = not coalesce(steerable, false) where id = 't_seed_docs'")],
    ["the cost", () => svc("update public.tasks set usd = usd + 0.01 where id = 't_seed_docs'")],
    ["the context", () => svc("update public.agent_sessions set context_pct = 42 where id = 's_stamp'")],
    ["a touched file", () => svc("update public.agent_sessions set touching = '{src/a.ts}' where id = 's_stamp'")],
    ["a subagent's touched file", () => svc("insert into public.agent_sessions (id, org_id, task_id, agent, model, role, state, step, touching, parent_id) values ('s_stamp_sub', $1, 't_seed_docs', 'claude', 'm', 'subagent', 'running', 'x', '{src/b.ts}', 's_stamp')", [DEMO_ORG_ID])],
    ["a steer", () => svc("insert into public.task_activities (org_id, task_id, kind, text) values ($1, 't_seed_docs', 'steer', 'go left')", [DEMO_ORG_ID])],
    ["a note", () => svc("insert into public.task_activities (org_id, task_id, kind, text) values ($1, 't_seed_docs', 'needs_you', 'look')", [DEMO_ORG_ID])],
    ["a new lead session (a retry)", () => svc("insert into public.agent_sessions (id, org_id, task_id, agent, model, role, state, step, touching, started_at) values ('s_stamp2', $1, 't_seed_docs', 'claude', 'm', 'lead', 'running', 'x', '{}', now() + interval '1 minute')", [DEMO_ORG_ID])],
  ];
  for (const [what, change] of changes) {
    it(what, async () => {
      const before = await stamp();
      expect(before).not.toBeNull();
      await change();
      expect(await stamp()).not.toBe(before);
    });
  }
  it("a change waiting for approval, then approved", async () => {
    const cs = (await db.query<{ id: string; task: string }>("select x.id::text as id, x.task_id as task from public.changesets x join public.tasks t on t.id = x.task_id and t.attempt = x.attempt where x.task_id like 't_seed_%' and not x.requires_second_factor order by x.created_at limit 1")).rows[0];
    expect(cs).toBeDefined();
    if (!cs) return;
    const s = () => taskStamp(db, U.owner, DEMO_ORG_ID, cs.task);
    const a = await s();
    await svc("update public.changesets set approval_needed = not approval_needed where id = $1::uuid", [cs.id]);
    const b = await s();
    expect(b).not.toBe(a);
    await svc("insert into public.approvals (org_id, changeset_id, user_id, decision, method) values ($1, $2::uuid, $3::uuid, 'approved', 'tap')", [DEMO_ORG_ID, cs.id, DEMO_OWNER_ID]);
    expect(await s()).not.toBe(b);
  });
  it("is null for a task that is not there or not the person's", async () => {
    expect(await taskStamp(db, U.owner, DEMO_ORG_ID, "t_nope")).toBeNull();
  });
});

describe("the conversation stamp changes with everything the conversation stream watches (D-1090)", () => {
  const stamp = () => conversationStamp(db, U.owner, DEMO_ORG_ID, "c_stamp");
  beforeAll(async () => {
    await svc("insert into public.tasks (id, org_id, repo_id, type, agent, text, state) values ('t_stamp_unit', $1::uuid, $2::uuid, 'bugfix', 'claude', 'unit', 'RUNNING'), ('t_stamp_final', $1::uuid, $2::uuid, 'bugfix', 'claude', 'final', 'RUNNING')", [DEMO_ORG_ID, DEMO_REPO_ID]);
  });
  const changes: [string, () => Promise<unknown>][] = [
    ["a new turn", () => svc("insert into public.conversation_turns (conversation_id, org_id, seq, kind, data) values ('c_stamp', $1::uuid, 9, 'human', '{\"text\":\"x\"}'::jsonb)", [DEMO_ORG_ID])],
    ["the status", () => svc("update public.conversations set status = 'idle' where id = 'c_stamp'")],
    ["the cost", () => svc("update public.conversations set usd = usd + 0.01 where id = 'c_stamp'")],
    ["the phase", () => svc("update public.conversations set phase = 'work' where id = 'c_stamp'")],
    ["the live words", () => svc("update public.conversations set live = '{\"kind\":\"text\",\"text\":\"thinking\"}'::jsonb where id = 'c_stamp'")],
    ["the spec", () => svc("update public.conversations set spec_hash = $1 where id = 'c_stamp'", [H])],
    ["an oracle", () => svc("insert into public.oracles (id, org_id, repo_id, conversation_id, spec_hash) values ('o_stamp', $1, $2, 'c_stamp', $3)", [DEMO_ORG_ID, DEMO_REPO_ID, H])],
    ["the oracle's status", () => svc("update public.oracles set status = 'failed' where id = 'o_stamp'")],
    ["a job", () => svc("insert into public.jobs (id, org_id, repo_id, conversation_id, spec_hash, oracle_hash, type, agent, status) values ('j_stamp', $1::uuid, $2::uuid, 'c_stamp', $3, $3, 'free', 'claude', 'planning')", [DEMO_ORG_ID, DEMO_REPO_ID, H])],
    ["the job's status", () => svc("update public.jobs set status = 'running' where id = 'j_stamp'")],
    ["a question", () => svc("update public.jobs set question = 'which?' where id = 'j_stamp'")],
    ["a unit", () => svc("insert into public.job_units (job_id, unit_id, org_id, ord, title, criteria, task_id) values ('j_stamp', 'u1', $1::uuid, 0, 'x', '[\"AC-1\"]'::jsonb, 't_stamp_unit')", [DEMO_ORG_ID])],
    ["a unit's status", () => svc("update public.job_units set status = 'running' where job_id = 'j_stamp'")],
    ["a unit's copy (its task's state)", () => svc("update public.tasks set state = 'VERIFY_1' where id = 't_stamp_unit'")],
    ["a unit's copy (its task's attempt)", () => svc("update public.tasks set attempt = 2 where id = 't_stamp_unit'")],
    ["the final check", () => svc("update public.jobs set final_task_id = 't_stamp_final' where id = 'j_stamp'")],
    ["the final check's gates", async () => {
      const v = (await asService(db, (sql) => sql.query<{ id: string }>("insert into public.verdicts (org_id, task_id, run_id, attempt, mode, agent, result, reasons, base_sha, verdict_hash) values ($1, 't_stamp_final', 'r_01J0000000000000000000000B', 1, 'full', 'claude', 'UNKNOWN', '[]', $2, 'sha256:00') returning id::text as id", [DEMO_ORG_ID, "a".repeat(40)]))).rows[0]!.id;
      await svc("insert into public.evidence (org_id, verdict_id, detector, phase, status, summary, data, source) values ($1, $2::uuid, 'D1.base_tests', 1, 'pass', 'ok', '{}'::jsonb, 'x')", [DEMO_ORG_ID, v]);
    }],
    ["a gate's status", () => svc("update public.evidence set status = 'fail' where detector = 'D1.base_tests' and verdict_id in (select id from public.verdicts where task_id = 't_stamp_final')")],
    ["the pilot", () => svc("update public.jobs set pilot_state = 'running' where id = 'j_stamp'")],
    ["the single-agent comparison", () => svc("insert into public.tasks (id, org_id, repo_id, type, agent, text, state, kind) values ('t_cmp_stamp', $1::uuid, $2::uuid, 'bugfix', 'claude', 'cmp', 'RUNNING', 'compare')", [DEMO_ORG_ID, DEMO_REPO_ID])],
    ["the comparison's state", () => svc("update public.tasks set state = 'VERIFY_1' where id = 't_cmp_stamp'")],
    ["the merge", () => svc("update public.jobs set merged_sha = $1 where id = 'j_stamp'", ["b".repeat(40)])],
  ];
  for (const [what, change] of changes) {
    it(what, async () => {
      const before = await stamp();
      expect(before).not.toBeNull();
      await change();
      expect(await stamp()).not.toBe(before);
    });
  }
  it("is null for a conversation that is not there", async () => {
    expect(await conversationStamp(db, U.owner, DEMO_ORG_ID, "c_nope")).toBeNull();
  });
});
