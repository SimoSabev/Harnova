import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID } from "../../../../worker/src/online/seed";
import { translator } from "../../i18n/t";
import { homeQueue } from "../home";
import { inbox, taskRow } from "./queries";
import { jcs, sha256Tag } from "@mandat/contract";
import { asService } from "./sql";
import { projectsWithTasks, workspaceList } from "./workspace-list";
import { webDb } from "./web-db.test-helper";

// D-624 (Simo 26.11.2026, "изравни ги"): the badge on the rail and the window title said 32 while the list said 9 —
// they counted every waiting task (a job's units one by one) and no conversation. They count the list's own rows now.
let db: Awaited<ReturnType<typeof webDb>>;
beforeAll(async () => {
  db = await webDb();
  await asService(db, async (sql) => {
    await sql.query("insert into public.conversations (id, org_id, repo_id, agent, budget_usd, expires_at, status, created_by) values ('c_wjob', $1::uuid, $2::uuid, 'claude', 0.5, now() + interval '1 hour', 'idle', $3::uuid), ('c_wtalk', $1::uuid, $2::uuid, 'claude', 0.5, now() + interval '1 hour', 'idle', $3::uuid)", [DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID]);
    await sql.query("insert into public.conversation_turns (conversation_id, org_id, seq, kind, data) values ('c_wtalk', $1::uuid, 0, 'human', '{\"text\":\"hi\"}'::jsonb)", [DEMO_ORG_ID]);
    await sql.query("insert into public.jobs (id, org_id, repo_id, conversation_id, spec_hash, oracle_hash, type, agent, status) values ('j_wjob', $1::uuid, $2::uuid, 'c_wjob', $3, $3, 'free', 'claude', 'running')", [DEMO_ORG_ID, DEMO_REPO_ID, `sha256:${"b".repeat(64)}`]);
    await sql.query("update public.conversations set job_id = 'j_wjob' where id = 'c_wjob'");
    for (const id of ["t_wu1", "t_wu2", "t_wu3"]) {
      await sql.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, state, job_id, job_role) values ($1, $2::uuid, $3::uuid, 'free', 'claude', 'unit', 'BLOCKED', 'j_wjob', 'unit')", [id, DEMO_ORG_ID, DEMO_REPO_ID]);
    }
  });
});
afterAll(async () => db.end());

describe("the waiting count is the list's (D-624)", () => {
  it("a job's three blocked units are one row; an idle conversation counts; the inbox counted them one by one", async () => {
    const rows = await workspaceList(db, DEMO_OWNER_ID, DEMO_ORG_ID, translator("en"));
    const waiting = homeQueue(rows).counts.waiting;
    const mine = rows.filter((r) => ["c_wjob", "c_wtalk"].includes(r.id)).map((r) => [r.id, r.tone]);
    // D-709: the session has its job's state — running, though its units' tries are blocked (the job retries them)
    expect(mine).toEqual(expect.arrayContaining([["c_wjob", "blue"], ["c_wtalk", "amber"]]));
    expect(rows.some((r) => r.id.startsWith("t_wu"))).toBe(false);
    const ib = await inbox(db, DEMO_OWNER_ID, DEMO_ORG_ID);
    expect(ib.items.filter((x) => x.id.startsWith("t_wu"))).toHaveLength(3);
    expect(waiting).toBe(rows.filter((r) => r.tone === "amber" || r.tone === "red").length);
    // D-542/D-709: a question while the rest works makes it wait for the person
    await asService(db, (sql) => sql.query("update public.jobs set question = 'u2?' where id = 'j_wjob'"));
    expect((await workspaceList(db, DEMO_OWNER_ID, DEMO_ORG_ID, translator("en"))).find((r) => r.id === "c_wjob")).toMatchObject({ tone: "amber", label: "Waiting for you" });
    await asService(db, (sql) => sql.query("update public.jobs set question = null where id = 'j_wjob'"));
  });
});

// D-874: the side bar puts a short time beside each title; the server writes it once with the list
describe("the short time of each row (D-874)", () => {
  it("every session and every sub-session carries it", async () => {
    const rows = await workspaceList(db, DEMO_OWNER_ID, DEMO_ORG_ID, translator("en"));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.when, r.id).toMatch(/^(now|\d+[mhd]|\d+\/\d+)$/);
      for (const s of r.subs ?? []) expect(s.when, s.id).toMatch(/^(now|\d+[mhd]|\d+\/\d+)$/);
    }
  });
});

// D-627: a task its subscription's limit holds (D-607) is in work, with the reset time; the worker runs it again by itself
describe("a task waiting for its subscription's limit (D-627)", () => {
  it("is not waiting for the person; the row carries the reset time from the ledger", async () => {
    const resets = "2026-11-26T09:00:00.000Z";
    await asService(db, async (sql) => {
      await sql.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, state, wait_reason) values ('t_wlimit', $1::uuid, $2::uuid, 'free', 'claude', 'limit', 'HELD', 'channel_limit')", [DEMO_ORG_ID, DEMO_REPO_ID]);
      const text = jcs({ channel: "claude", retry_after_s: null, resets_at: resets });
      await sql.query("select private.ledger_append($1::uuid, 'channel_limit', 't_wlimit', $2, $3)", [DEMO_ORG_ID, text, sha256Tag(text)]);
    });
    const row = await asService(db, (sql) => taskRow(sql, DEMO_ORG_ID, "t_wlimit"));
    expect(row?.limit_resets_at).toBe(resets);
    const rows = await workspaceList(db, DEMO_OWNER_ID, DEMO_ORG_ID, translator("en"));
    expect(rows.find((r) => r.id === "t_wlimit")?.tone).toBe("blue");
    expect((await inbox(db, DEMO_OWNER_ID, DEMO_ORG_ID)).items.some((x) => x.id === "t_wlimit")).toBe(false);
  });
});

// D-633: the list by project — a conversation is one session and its tasks (units, the single-agent comparison) are its
// sub-sessions; every session carries its project's name
describe("sessions and sub-sessions (D-633)", () => {
  it("a job's units and its comparison task belong to its conversation, with the project; under it only what waits (D-709)", async () => {
    await asService(db, (sql) => sql.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, state, kind) values ('t_cmp_wjob', $1::uuid, $2::uuid, 'free', 'claude', 'compare', 'CLOSED', 'compare')", [DEMO_ORG_ID, DEMO_REPO_ID]));
    const rows = await workspaceList(db, DEMO_OWNER_ID, DEMO_ORG_ID, translator("en"));
    const job = rows.find((r) => r.id === "c_wjob");
    // D-709: the tries and the comparison are in the job card, not under the session
    expect(job?.subs).toBeUndefined();
    expect(job?.project).toBe(DEMO_REPO_ID);
    expect(job?.projectName).not.toBe("");
    expect(rows.some((r) => r.id === "t_cmp_wjob")).toBe(false);
  });
});

// Live test 28.11.2026: a conversation that started one task (phase "work", no job) linked to /?chat=…, which the
// page does not show (showChat), so the row opened the start page. Its row opens the task and is marked when open.
describe("a conversation that started one task", () => {
  it("its row is the task: /?task=…, once, with the conversation's project", async () => {
    await asService(db, async (sql) => {
      await sql.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, state) values ('t_wone', $1::uuid, $2::uuid, 'free', 'claude', 'one', 'HELD')", [DEMO_ORG_ID, DEMO_REPO_ID]);
      await sql.query("insert into public.conversations (id, org_id, repo_id, agent, budget_usd, expires_at, status, phase, task_id, created_by) values ('c_wone', $1::uuid, $2::uuid, 'claude', 0.5, now() + interval '1 hour', 'idle', 'work', 't_wone', $3::uuid)", [DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID]);
    });
    const rows = await workspaceList(db, DEMO_OWNER_ID, DEMO_ORG_ID, translator("en"));
    const mine = rows.filter((r) => r.id === "t_wone" || r.id === "c_wone");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: "t_wone", href: "/?task=t_wone", project: DEMO_REPO_ID });
    // a session with a job still opens its conversation (the job card is there)
    expect(rows.find((r) => r.id === "c_wjob")?.href).toBe("/?chat=c_wjob");
  });
});

// D-828 (2.12.2026): the list and its badge counted conversations that can no longer go on — an idle one past its
// expires_at (the worker writes "expired" only on the next message) and a project's older interviews (Home follows only
// the newest; the old Home made one per click). They are done now, so the list, the badge and Home say one number.
describe("a conversation past its time or replaced by a newer interview (D-828)", () => {
  it("is done, not waiting; the project's newest interview still waits", async () => {
    await asService(db, async (sql) => {
      await sql.query(
        `insert into public.conversations (id, org_id, repo_id, agent, budget_usd, expires_at, status, purpose, created_by, updated_at) values
           ('c_wpast', $1::uuid, $2::uuid, 'claude', 0.5, now() - interval '1 minute', 'idle', 'task', $3::uuid, now() - interval '2 hours'),
           ('c_wint1', $1::uuid, $2::uuid, 'claude', 0.5, now() + interval '1 hour', 'idle', 'project', $3::uuid, now() - interval '3 hours'),
           ('c_wint2', $1::uuid, $2::uuid, 'claude', 0.5, now() + interval '1 hour', 'failed', 'project', $3::uuid, now() - interval '2 hours'),
           ('c_wint3', $1::uuid, $2::uuid, 'claude', 0.5, now() + interval '1 hour', 'idle', 'project', $3::uuid, now() - interval '1 hour')`,
        [DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID],
      );
    });
    const rows = await workspaceList(db, DEMO_OWNER_ID, DEMO_ORG_ID, translator("en"));
    const of = (id: string) => rows.find((r) => r.id === id);
    expect(of("c_wpast")).toMatchObject({ tone: "gray", label: "Conversation, ended" });
    expect(of("c_wint1")).toMatchObject({ tone: "gray", interview: true });
    expect(of("c_wint2")).toMatchObject({ tone: "gray", interview: true });
    expect(of("c_wint3")).toMatchObject({ tone: "amber", label: "Project interview", interview: true });
    const q = homeQueue(rows);
    expect(q.waiting.map((r) => r.id)).not.toEqual(expect.arrayContaining(["c_wpast"]));
    expect(q.waiting.filter((r) => r.id.startsWith("c_wint")).map((r) => r.id)).toEqual(["c_wint3"]);
    expect(q.same.c_wint3).toBeUndefined();
    // D-624: the badge is the list's own count
    expect(q.counts.waiting).toBe(rows.filter((r) => r.tone === "amber" || r.tone === "red").length);
  });
});

// D-881 (Simo 3.12.2026: "how will I navigate with over 500 tasks?"): the list of every page stays the newest 100 rows
// (20 per board column, closed ones of the last week) — Home, the badge and the dock count it (D-624). The search and a
// project's page ask for the whole list: every task, however old.
describe("the whole list for the search (D-881)", () => {
  it("the everyday list is cut; the whole one has every task, the old closed ones too", async () => {
    await asService(db, async (sql) => {
      await sql.query("insert into public.repos (id, org_id, provider, full_name, remote_url, default_branch) values ('d0000000-0000-4000-8000-0000000000b9', $1::uuid, 'local', 'local/bakery', 'file:///tmp/bakery.git', 'main')", [DEMO_ORG_ID]);
      await sql.query(`insert into public.tasks (id, org_id, repo_id, type, agent, text, state, last_result, outcome_decided, updated_at)
        select 't_wall_' || lpad(i::text, 3, '0'), $1::uuid, 'd0000000-0000-4000-8000-0000000000b9'::uuid, 'bugfix', 'claude', 'Bake loaf ' || i, 'CLOSED', 'VERIFIED', true, now() - make_interval(mins => i) from generate_series(1, 130) i`, [DEMO_ORG_ID]);
      await sql.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, state, last_result, outcome_decided, updated_at) values ('t_wall_old', $1::uuid, $2::uuid, 'bugfix', 'claude', 'The loaf of last month', 'CLOSED', 'VERIFIED', true, now() - interval '30 days')", [DEMO_ORG_ID, DEMO_REPO_ID]);
    });
    const en = translator("en");
    const everyday = await workspaceList(db, DEMO_OWNER_ID, DEMO_ORG_ID, en);
    expect(everyday.length).toBeLessThanOrEqual(100);
    expect(everyday.filter((r) => r.id.startsWith("t_wall_")).length).toBeLessThanOrEqual(20);
    expect(everyday.some((r) => r.id === "t_wall_old")).toBe(false);
    const whole = await workspaceList(db, DEMO_OWNER_ID, DEMO_ORG_ID, en, new Date(), { all: true });
    expect(whole.filter((r) => r.id.startsWith("t_wall_")).length).toBe(131);
    expect(whole.find((r) => r.id === "t_wall_old")).toMatchObject({ tone: "gray", projectName: "mandat-demo/shop" });
    // newest first, as the everyday list; and it holds everything the everyday one does
    expect(whole.findIndex((r) => r.id === "t_wall_001")).toBeLessThan(whole.findIndex((r) => r.id === "t_wall_130"));
    const ids = new Set(whole.map((r) => r.id));
    expect(everyday.filter((r) => !ids.has(r.id))).toEqual([]);
    // the everyday list did not change by asking for the whole one
    expect((await workspaceList(db, DEMO_OWNER_ID, DEMO_ORG_ID, en)).map((r) => r.id)).toEqual(everyday.map((r) => r.id));
  });
  it("the projects that have a task, whatever its age", async () => {
    const ids = await projectsWithTasks(db, DEMO_OWNER_ID, DEMO_ORG_ID);
    expect([...ids].sort()).toEqual(["d0000000-0000-4000-8000-0000000000b1", "d0000000-0000-4000-8000-0000000000b9"]);
  });
});
