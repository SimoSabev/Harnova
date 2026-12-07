import { z } from "zod";
import { RunnerName } from "@mandat/contract";
import { runnerView } from "../runners";
import type { RunnerRow, RunnerView } from "../runners";
import type { Result } from "./actions";
import { UUID, asUser } from "./sql";
import type { Db } from "./sql";

export { runnerAgents, runnerView, waitingComputer } from "../runners";
export type { RunnerView } from "../runners";

// D-1027: Settings → Connected computers and what the rest of the web needs of them. A connected computer is a runner of
// kind task (D-1022): it advertises the subscriptions and local models it can run (names and status only, RunnerCaps).
// Reads are as the signed-in user (RLS: the team's runners); the token and the revocation go through the team-owner
// checked functions of the migration (settings.manage), so a viewer gets 403 from the database itself.

export async function listRunners(db: Db, o: { uid: string; org: string }, now: number = Date.now()): Promise<RunnerView[]> {
  const rows = await asUser(db, o.uid, async (sql) => (await sql.query<RunnerRow>(
    "select id::text as id, name, kinds, caps, last_seen_at, created_at from public.runners where org_id = $1::uuid and revoked_at is null order by lower(name)", [o.org])).rows);
  return rows.map((r) => runnerView(r, now));
}

const pgCode = (e: unknown): string | undefined => (typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : undefined);
const err = (status: number, error: string): Result => ({ status, body: { error } });

const TokenBody = z.object({ name: RunnerName }).strict();

/** One-time token (60 min); shown once by the page, only its hash is stored */
export async function createRunnerToken(db: Db, o: { uid: string; org: string; body: unknown }): Promise<Result> {
  const b = TokenBody.safeParse(o.body);
  if (!b.success) return err(400, "bad_name");
  try {
    const token = await asUser(db, o.uid, async (sql) => (await sql.query<{ t: string }>("select public.runner_registration_create($1::uuid, $2, 60) as t", [o.org, b.data.name])).rows[0]?.t);
    if (!token) return err(500, "no_token");
    return { status: 201, body: { token, name: b.data.name, expires_in_minutes: 60 } };
  } catch (e) {
    if (pgCode(e) === "42501") return err(403, "not_allowed");
    throw e;
  }
}

export async function revokeRunner(db: Db, o: { uid: string; org: string; id: string }): Promise<Result> {
  if (!UUID.test(o.id)) return err(400, "bad_id");
  try {
    await asUser(db, o.uid, (sql) => sql.query("select public.runner_revoke($1::uuid)", [o.id]));
    return { status: 200, body: { ok: true } };
  } catch (e) {
    if (pgCode(e) === "42501") return err(403, "not_allowed");
    throw e;
  }
}
