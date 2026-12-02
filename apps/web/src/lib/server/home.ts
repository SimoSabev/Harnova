import { HomeLayout, parseHomeLayout } from "@mandat/contract";
import type { HomeProject } from "../home";
import type { Result } from "./actions";
import { asService, asUser } from "./sql";
import type { Db } from "./sql";

// D-827 (Simo 2.12.2026): the data of Home that is not the list's — each project with its newest interview (so its step
// follows that conversation, never offering one more), and the person's own layout of Home.

/** the org's projects (oldest first), whether the brief is approved and the newest project interview */
export async function homeProjects(db: Db, org: string): Promise<HomeProject[]> {
  const rows = (await asService(db, (sql) => sql.query<{ id: string; name: string; brief: boolean; conv: string | null; status: string | null; phase: string | null; ended: boolean | null }>(
    `select r.id::text as id, r.full_name as name, (r.brief_hash is not null and r.brief_approved_at is not null) as brief, c.id as conv, c.status, c.phase, c.ended
       from public.repos r
       left join lateral (select x.id, x.status, x.phase, x.expires_at < now() as ended from public.conversations x where x.repo_id = r.id and x.org_id = r.org_id and x.purpose = 'project' order by x.updated_at desc limit 1) c on true
      where r.org_id = $1::uuid order by r.created_at`,
    [org],
  ))).rows;
  return rows.map((r) => ({ id: r.id, name: r.name, brief: r.brief, interview: r.conv ? { id: r.conv, status: r.status ?? "idle", phase: r.phase ?? "conversation", ended: r.ended === true } : null }));
}

/** the person's layout (their own row, through RLS); without one, or one that no longer passes, the default */
export async function readHomeLayout(db: Db, uid: string, org: string): Promise<HomeLayout> {
  const row = (await asUser(db, uid, (sql) => sql.query<{ layout: unknown }>("select layout from public.home_layouts where user_id = $1::uuid and org_id = $2::uuid", [uid, org]))).rows[0];
  return parseHomeLayout(row?.layout ?? null);
}

/** any member arranges their own Home; only a layout that passes the schema is kept */
export async function saveHomeLayout(db: Db, o: { uid: string; org: string; body: unknown }): Promise<Result> {
  const l = HomeLayout.safeParse(o.body);
  if (!l.success) return { status: 400, body: { error: "bad_layout" } };
  await asService(db, (sql) => sql.query(
    "insert into public.home_layouts (user_id, org_id, layout) values ($1::uuid, $2::uuid, $3::jsonb) on conflict (user_id, org_id) do update set layout = excluded.layout, updated_at = now()",
    [o.uid, o.org, JSON.stringify(l.data)],
  ));
  return { status: 200, body: { ok: true } };
}

/** back to the default: the row goes */
export async function resetHomeLayout(db: Db, o: { uid: string; org: string }): Promise<Result> {
  await asService(db, (sql) => sql.query("delete from public.home_layouts where user_id = $1::uuid and org_id = $2::uuid", [o.uid, o.org]));
  return { status: 200, body: { ok: true } };
}
