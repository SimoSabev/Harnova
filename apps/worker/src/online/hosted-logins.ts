import type { SqlClient } from "@mandat/ledger";
import { HostedLoginCli, hostedProfileName, isSubscriptionLoginHost, parseAgentRef } from "@mandat/contract";
import type { LoginState } from "@mandat/contract";

// D-1073: the hosted worker's side of a subscription sign-in from the web (D-1072). The web queues a login in
// public.subscription_logins; a worker with Docker takes it (SKIP LOCKED), runs the unmodified CLI's own sign-in in a
// container (packages/cli LoginSessions + its Docker deps: `claude auth login --claudeai` with plain pipes, D-369) for the
// account's own profile volume (mandat-profile-claude-h<16 hex of the account id>, D-1070) and writes back only the state
// and the vendor's page. A code the person pasted waits in private.subscription_login_codes; the worker deletes it as it
// writes it to the CLI's stdin. On success the account is signed in on this worker's storage, so the team's tasks of
// <cli>@<name> come to this storage (private.hosted_account_ready). Never logged: the page, the code, the profile's files.

/** the part of packages/cli LoginSessions this loop drives (one session per login) */
export interface HostedSession {
  start(profile: string, cli: HostedLoginCli): Promise<LoginState>;
  state(): LoginState;
  submit(code: string): LoginState | null;
  cancel(): LoginState;
}

export interface HostedLoginWorker {
  db: SqlClient;
  /** private.workers.id and storage of this worker */
  worker: string;
  storage: string;
  /** the CLIs the operator turned on (MANDAT_HOSTED_SUBSCRIPTIONS) */
  clis: readonly HostedLoginCli[];
  /** the logins this worker runs now: login id → its session (the caller keeps it between ticks) */
  live: Map<string, { session: HostedSession; account: string; written: string }>;
  session: () => HostedSession;
  /** removes the profile volume of an account (the team signed out) */
  removeProfile: (cli: HostedLoginCli, profile: string) => Promise<void>;
  /** sign-ins at once on this worker (default 2) */
  max?: number;
  log?: (line: string) => void;
}

/** a login whose worker has not beaten for this long is dead (its process is gone with it) */
const STALE_S = 90;
const LIVE = "('starting', 'waiting_code', 'waiting_device', 'checking')";

export async function hostedLoginTick(w: HostedLoginWorker): Promise<void> {
  await failStale(w);
  for (const [id, l] of [...w.live]) await follow(w, id, l);
  while (w.live.size < (w.max ?? 2) && (await claim(w))) {
    // claim() added one; take the next only while there is room
  }
  await removeSignedOut(w);
}

/** logins left by a worker that died, or by an earlier run of this one, cannot finish: their CLI process is gone */
async function failStale(w: HostedLoginWorker): Promise<void> {
  const mine = [...w.live.keys()];
  await w.db.query(
    `update public.subscription_logins set state = 'failed', failure = 'timeout', updated_at = now()
      where state in ${LIVE} and ((worker <> $1 and coalesce(beat_at, created_at) < now() - make_interval(secs => $2))
                                  or (worker = $1 and not (id::text = any ($3::text[]))))`,
    [w.worker, STALE_S, mine],
  );
}

async function claim(w: HostedLoginWorker): Promise<boolean> {
  if (w.clis.length === 0) return false;
  const r = await w.db.query<{ id: string; account: string; cli: string }>(
    `with next as (
       select l.id from public.subscription_logins l join public.subscription_accounts a on a.id = l.account_id
        where l.state = 'queued' and a.cli = any ($2::text[]) and a.state <> 'removing' and (a.storage is null or a.storage = $3)
        order by l.created_at for update of l skip locked limit 1)
     update public.subscription_logins l set state = 'starting', worker = $1, beat_at = now(), updated_at = now()
       from next, public.subscription_accounts a where l.id = next.id and a.id = l.account_id
     returning l.id::text as id, a.id::text as account, a.cli`,
    [w.worker, [...w.clis], w.storage],
  );
  const row = r.rows[0];
  if (!row) return false;
  const cli = HostedLoginCli.parse(row.cli);
  const session = w.session();
  w.live.set(row.id, { session, account: row.account, written: "starting" });
  w.log?.(`[subscriptions] sign-in ${row.id} started (${cli})`);
  await session.start(hostedProfileName(row.account), cli).catch(() => undefined);
  return true;
}

async function follow(w: HostedLoginWorker, id: string, l: { session: HostedSession; account: string; written: string }): Promise<void> {
  const row = (await w.db.query<{ state: string; cli: string }>("select l.state, a.cli from public.subscription_logins l join public.subscription_accounts a on a.id = l.account_id where l.id = $1::uuid", [id])).rows[0];
  // cancelled on the web, or the account removed with it: stop the CLI (a new volume is removed by the session)
  if (!row || row.state === "cancelled" || row.state === "failed") {
    l.session.cancel();
    w.live.delete(id);
    if (row) {
      await w.db.query("delete from private.subscription_login_codes where login_id = $1::uuid", [id]);
      await w.db.query("update public.subscription_logins set url = null where id = $1::uuid", [id]);
    }
    return;
  }
  let s = l.session.state();
  if (s.state === "waiting_code") {
    const code = (await w.db.query<{ code: string }>("delete from private.subscription_login_codes where login_id = $1::uuid returning code", [id])).rows[0]?.code;
    if (code !== undefined) s = l.session.submit(code) ?? s;
  }
  const cli = HostedLoginCli.parse(row.cli);
  switch (s.state) {
    case "idle":
    case "starting":
    case "checking":
      await beat(w, id, s.state === "checking" ? "checking" : null);
      return;
    case "waiting_code": {
      const url = isSubscriptionLoginHost(cli, s.url) ? s.url : null;
      if (!url) {
        l.session.cancel();
        await finish(w, id, "failed", "no_url");
        w.live.delete(id);
        return;
      }
      // the web may already have moved it to checking with a code this tick did not see yet
      await w.db.query(
        "update public.subscription_logins set state = case when state = 'checking' then state else 'waiting_code' end, url = $2, beat_at = now(), updated_at = now() where id = $1::uuid",
        [id, url],
      );
      return;
    }
    case "waiting_device":
      // no hosted CLI signs in with a device code yet (Claude asks for a pasted code)
      l.session.cancel();
      await finish(w, id, "failed", "start_failed");
      w.live.delete(id);
      return;
    case "done":
      await w.db.query(
        "update public.subscription_accounts set state = 'signed_in', email = $2, plan = $3, storage = $4, signed_in_at = now() where id = $1::uuid and state <> 'removing'",
        [l.account, s.email, s.plan, w.storage],
      );
      await finish(w, id, "done", null);
      w.live.delete(id);
      w.log?.(`[subscriptions] sign-in ${id} done`);
      return;
    case "failed":
      await finish(w, id, "failed", s.reason);
      w.live.delete(id);
      w.log?.(`[subscriptions] sign-in ${id} failed: ${s.reason}`);
      return;
  }
}

const beat = (w: HostedLoginWorker, id: string, state: "checking" | null) =>
  w.db.query(`update public.subscription_logins set beat_at = now()${state ? ", state = 'checking', url = null" : ""} where id = $1::uuid and state in ${LIVE}`, [id]);

async function finish(w: HostedLoginWorker, id: string, state: "done" | "failed", failure: string | null): Promise<void> {
  await w.db.query("delete from private.subscription_login_codes where login_id = $1::uuid", [id]);
  // the page carries the PKCE state of a finished flow: it is not kept
  await w.db.query("update public.subscription_logins set state = $2, failure = $3, url = null, beat_at = now(), updated_at = now() where id = $1::uuid", [id, state, failure]);
}

async function removeSignedOut(w: HostedLoginWorker): Promise<void> {
  const r = await w.db.query<{ id: string; cli: string }>(
    `select a.id::text as id, a.cli from public.subscription_accounts a
      where a.state = 'removing' and a.storage = $1
        and not exists (select 1 from public.subscription_logins l where l.account_id = a.id and l.state in ${LIVE})`,
    [w.storage],
  );
  for (const a of r.rows) {
    const cli = HostedLoginCli.safeParse(a.cli);
    if (!cli.success) continue;
    try {
      await w.removeProfile(cli.data, hostedProfileName(a.id));
      await w.db.query("delete from public.subscription_accounts where id = $1::uuid and state = 'removing'", [a.id]);
      w.log?.(`[subscriptions] account ${a.id} removed`);
    } catch {
      w.log?.(`[subscriptions] account ${a.id}: the profile could not be removed yet`);
    }
  }
  // a first sign-in that never finished left a pending row (its volume was removed with it): gone after a day
  await w.db.query(
    `delete from public.subscription_accounts a where a.state = 'pending' and a.created_at < now() - interval '1 day'
       and not exists (select 1 from public.subscription_logins l where l.account_id = a.id and l.state in ('queued', 'starting', 'waiting_code', 'waiting_device', 'checking'))`,
  );
}

/** the loop beside the task slots (packages/cli worker.ts); every error is logged and the next tick tries again */
export async function hostedLoginsLoop(w: Omit<HostedLoginWorker, "live">, o: { once: boolean; pollMs: number; signal?: AbortSignal }): Promise<void> {
  const state: HostedLoginWorker = { ...w, live: new Map() };
  for (;;) {
    if (o.signal?.aborted) break;
    await hostedLoginTick(state).catch((e: unknown) => w.log?.(`[subscriptions] tick failed: ${e instanceof Error ? e.message.slice(0, 200) : "error"}`));
    if (o.once || o.signal?.aborted) break;
    await new Promise((r) => setTimeout(r, o.pollMs));
  }
  for (const l of state.live.values()) l.session.cancel();
}

/**
 * D-1074: the profile a task of <cli>@<name> runs on here — the team's signed-in account of that name on this worker's
 * storage (its volume is named from the account's id), or null (a connected computer runs it, or nobody yet).
 */
export async function hostedAccountFor(db: SqlClient, o: { org: string; agent: string; storage: string | null }): Promise<string | null> {
  const r = parseAgentRef(o.agent);
  if (r === null || !("via" in r) || r.via.kind !== "account" || !HostedLoginCli.safeParse(r.cli).success) return null;
  const row = (await db.query<{ id: string }>(
    "select id::text as id from public.subscription_accounts where org_id = $1::uuid and cli = $2 and name = $3 and state = 'signed_in' and ($4::text is null or storage = $4)",
    [o.org, r.cli, r.via.name, o.storage],
  )).rows[0];
  return row ? hostedProfileName(row.id) : null;
}
