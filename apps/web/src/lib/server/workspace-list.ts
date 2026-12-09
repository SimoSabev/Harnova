import type { T } from "../../i18n/t";
import type { WsSub, WsTask } from "../../components/workspace";
import { ago, statusOf } from "../status";
import { agoShort } from "../side-list";
import { taskTitle } from "../task-title";
import { conversationState, mergeByTime, openConversationsToList, pastTime, sessionState, sessionSubs, sessionsOf } from "../task-list";
import { openConversationsIn } from "./conversation";
import { allTasksIn, boardIn, latestJobsIn, reposIn } from "./queries";
import { asUser } from "./sql";
import type { Db } from "./sql";

// The workspace's list (the tasks page's left column), built once. D-633: a conversation is one session — its oracle,
// units, final check, single-agent comparison and started task are its sub-sessions (D-554 folded them into one row);
// "Ask first" conversations that are not a task or a job yet are sessions too (D-583). Each session carries its project.
// D-624: the waiting count of the rail's badge and of the window title is this list's own, so all three say one number.
// D-883: that everyday list is the newest 100 rows of what the board shows (20 per column, closed ones of the last week).
// `all` is the whole list — every task and open conversation, however old — for the search and a project's page; the
// everyday one, and with it Home, the badge and the dock, is unchanged.
const EVERYDAY = 100;
export async function workspaceList(d: Db, uid: string, org: string, t: T, now: Date = new Date(), o: { all?: boolean } = {}): Promise<WsTask[]> {
  const cut = o.all ? Number.POSITIVE_INFINITY : EVERYDAY;
  // D-1090: one transaction (each costs round trips through the pooler; before: four in parallel on a pool of three);
  // the jobs only of the conversations the tasks belong to
  const [tasks, convs, projects, jobs] = await asUser(d, uid, async (sql) => {
    const tasks = o.all ? await allTasksIn(sql, org) : (await boardIn(sql, org)).columns.flatMap((col) => col.items);
    const convs = await openConversationsIn(sql, org, o.all ? 1000 : 50);
    const projects = await reposIn(sql, org);
    const jobs = await latestJobsIn(sql, org, tasks.flatMap((r) => (r.conversation_id ? [r.conversation_id] : [])));
    return [tasks, convs, projects, jobs] as const;
  });
  const names = new Map(projects.map((p) => [p.id, p.full_name]));
  const project = (id: string | null | undefined) => ({ project: id ?? null, projectName: (id && names.get(id)) || "" });
  const rows = tasks.sort((x, y) => (x.updated_at < y.updated_at ? 1 : -1));
  const sub = (x: (typeof rows)[number]): WsSub => {
    const s = statusOf(x, t.lang);
    return { id: x.id, href: `/?task=${x.id}`, text: taskTitle(x, t), tone: s.tone, label: s.label, ago: ago(x.updated_at, now, t.lang), when: agoShort(x.updated_at, now, t.lang) };
  };
  const sessions = sessionsOf(rows).slice(0, cut).map((it) => {
    if (it.kind === "task") return { ...sub(it.row), ...project(it.row.repo_id), at: it.row.updated_at };
    const newest = it.rows[0] as (typeof rows)[number];
    // D-709: the session's state is its latest job's (a sealed job waits for the person though its tasks are closed);
    // under it only what waits for the person — the attempts and earlier runs are in the job card
    const job = jobs.get(it.conversation_id) ?? null;
    const st = sessionState(job, statusOf(newest, t.lang));
    const goal = it.rows.find((r) => r.spec_goal)?.spec_goal;
    const one = it.rows.length === 1 && !newest.internal_role;
    const subs = sessionSubs(it.rows.map((r) => ({ ...sub(r), internal_role: r.internal_role ?? null })), job).map(({ internal_role: _r, ...x }) => x);
    // live test 28.11: without a job the page does not show the conversation (showChat) — the row opens its newest task
    const open = job ? { id: it.conversation_id, href: `/?chat=${it.conversation_id}` } : { id: newest.id, href: `/?task=${newest.id}` };
    return {
      ...open, conversation: it.conversation_id, text: goal ?? taskTitle(newest, t),
      tone: st.tone, label: "say" in st ? t(st.say) : st.label, ago: ago(newest.updated_at, now, t.lang), when: agoShort(newest.updated_at, now, t.lang),
      ...project(newest.repo_id), ...(one || subs.length === 0 ? {} : { subs }), ...("say" in st && st.say === "task.job.review" ? { review: true } : {}), at: newest.updated_at,
    };
  });
  const shown = new Set(sessions.map((s) => ("conversation" in s ? s.conversation : s.id)));
  // D-784: each conversation says its real state; only one being answered counts as running. D-828: one past its time
  // and a project's older interview are done, as on Home
  const convRows = openConversationsToList(convs, shown).map((v) => {
    const st = conversationState(v.purpose, v.status, { ended: pastTime(v, now), replaced: v.replaced === true });
    // D-827: a project's interview is marked, so Home counts it apart and folds a project's older ones
    return { id: v.id, href: `/?chat=${v.id}`, text: v.text || t("task.conv.untitled"), tone: st.tone, label: t(st.key), ago: ago(v.updated_at, now, t.lang), when: agoShort(v.updated_at, now, t.lang), ...project(v.repo), ...(v.purpose === "project" ? { interview: true } : {}), at: v.updated_at };
  });
  return mergeByTime(sessions, convRows).slice(0, cut).map(({ at: _at, conversation: _c, ...rest }: WsTask & { at: string; conversation?: string }) => rest);
}

/** D-883: the projects that have a task or an open conversation, whatever its age — the list's project picker */
export async function projectsWithTasks(d: Db, uid: string, org: string): Promise<Set<string>> {
  return asUser(d, uid, async (sql) => new Set((await sql.query<{ id: string }>(
    `select distinct t.repo_id::text as id from public.tasks t where t.org_id = $1::uuid
     union select distinct c.repo_id::text from public.conversations c where c.org_id = $1::uuid and c.repo_id is not null and c.job_id is null and c.task_id is null`,
    [org],
  )).rows.map((r) => r.id)));
}
