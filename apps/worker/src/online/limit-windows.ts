import { limitResetsAt, newestWindows, spentUntil } from "@mandat/contract";
import type { LimitWindow } from "@mandat/contract";
import { appendLedgerOnline } from "@mandat/ledger";
import type { SqlClient } from "@mandat/ledger";

// D-647: a conversation on a subscription reports its windows (5 h, week, …) like a task does. The ledger row is in the
// conversation's org, with no task; only the agent, the time and the numbers — never a word of the conversation.
export async function recordChatWindows(db: SqlClient, o: { conversation: string; agent: string; windows: LimitWindow[]; at: string }): Promise<void> {
  const org = (await db.query<{ org: string }>("select org_id::text as org from public.conversations where id = $1", [o.conversation])).rows[0]?.org;
  if (!org) return;
  await appendLedgerOnline(db, { org_id: org, kind: "limit_windows", task_id: null, payload: { agent: o.agent, at: o.at, windows: o.windows.slice(0, 8) } });
}

/** D-780 (live test 27.11.2026): the latest future reset this account is known to be out of its limit until — its last
 * reported windows (D-647), a conversation that stopped on its limit (D-591) or a task its limit holds (D-607) — or null */
export async function knownLimit(db: SqlClient, o: { org: string; agent: string; now: number }): Promise<string | null> {
  const recent = "to_char((now() - interval '8 days') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS')";
  const snaps = (await db.query<{ payload: unknown }>(`select payload from public.ledger where org_id = $1::uuid and kind = 'limit_windows' and payload ->> 'agent' = $2 and ts > ${recent} order by seq desc limit 20`, [o.org, o.agent])).rows;
  const windows = newestWindows(snaps.map((r) => r.payload))[o.agent]?.windows ?? [];
  const convs = (await db.query<{ error: string | null }>("select error from public.conversations where org_id = $1::uuid and agent = $2 and status = 'limit' and updated_at > now() - interval '8 days'", [o.org, o.agent])).rows;
  const held = (await db.query<{ resets_at: string | null }>(`select g.payload ->> 'resets_at' as resets_at from public.ledger g join public.tasks t on t.id = g.task_id where g.org_id = $1::uuid and g.kind = 'channel_limit' and t.agent = $2 and g.ts > ${recent}`, [o.org, o.agent])).rows;
  let out = spentUntil(windows, o.now);
  for (const at of [...convs.map((r) => limitResetsAt(r.error)), ...held.map((r) => r.resets_at)]) {
    if (at && Date.parse(at) > o.now && (out === null || at > out)) out = at;
  }
  return out;
}
