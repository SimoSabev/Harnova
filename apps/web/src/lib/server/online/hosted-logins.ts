import { AccountName, HostedLogin, HostedLoginCli, LoginCode, LoginState } from "@mandat/contract";
import type { HostedLoginCli as Cli, SubscriptionId } from "@mandat/contract";
import type { Account, LoginOp, LoginReply } from "../keys";

// D-1072: the subscription sign-in of Harnova online, from the web's side. There is no computer of the person's to run
// the CLI, so the web only queues: a login row for the team (public.subscription_logins), which a hosted worker with
// Docker takes and runs (apps/worker hosted-logins.ts, D-1073). The web shows the state and the vendor's page the worker
// wrote — only if it is on the vendor's own hosts — and hands a pasted code to the worker through
// private.subscription_login_codes, where it waits only until the worker writes it to the CLI's stdin. The org comes from
// the signed-in profile on every call. Never in a log: the code, the page (it carries the PKCE state).

export interface Sql {
  query<T>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
}
export interface Who { uid: string; org: string }

/** a queued login nobody took in this time → no_server (the hosted worker is off or has no Docker) */
export const NO_SERVER_AFTER_S = 120;
/** "my login" = the newest one this profile started in this time */
const RECENT = "interval '30 minutes'";
const LIVE = "('queued', 'starting', 'waiting_code', 'waiting_device', 'checking')";

interface Row { id: string; state: string; url: string | null; failure: string | null; cli: string; name: string; email: string | null; plan: string | null; account_id: string; account_state: string }

const mine = async (sql: Sql, w: Who): Promise<Row | null> =>
  (await sql.query<Row>(
    `select l.id::text as id, l.state, l.url, l.failure, a.cli, a.name, a.email, a.plan, a.id::text as account_id, a.state as account_state
       from public.subscription_logins l join public.subscription_accounts a on a.id = l.account_id
      where l.org_id = $1::uuid and l.created_by = $2::uuid and l.created_at > now() - ${RECENT}
      order by (l.state in ${LIVE}) desc, l.created_at desc limit 1`,
    [w.org, w.uid],
  )).rows[0] ?? null;

/** an unfinished first sign-in leaves no account behind (as a local login removes its new volume) */
const dropUnfinished = (sql: Sql, accountId: string) =>
  sql.query(`delete from public.subscription_accounts a where a.id = $1::uuid and a.state = 'pending' and not exists (select 1 from public.subscription_logins l where l.account_id = a.id and l.state in ${LIVE})`, [accountId]);

function stateOf(r: Row): LoginState | null {
  const h = HostedLogin.safeParse({ id: r.id, cli: r.cli, name: r.name, state: r.state, url: r.url, failure: r.failure });
  if (!h.success) return null;
  const name = h.data.name;
  switch (h.data.state) {
    case "queued":
    case "starting":
      return { state: "starting", name };
    case "waiting_code":
      return h.data.url ? { state: "waiting_code", name, url: h.data.url } : { state: "starting", name };
    case "waiting_device":
      return { state: "starting", name }; // Claude asks for a code; no device step is hosted yet
    case "checking":
      return { state: "checking", name };
    case "done":
      return { state: "done", name, email: r.email, plan: r.plan };
    case "cancelled":
      return { state: "failed", name, reason: "cancelled" };
    case "failed":
      return { state: "failed", name, reason: h.data.failure ?? "not_logged_in" };
  }
}

const reply = (s: LoginState | null): LoginReply => {
  const p = s ? LoginState.safeParse(s) : null;
  return p?.success ? { ok: true, state: p.data } : { ok: false, error: "bad_state" };
};
const off: LoginReply = { ok: false, error: "online_unavailable" };

export function hostedLogins(sql: Sql, hosted: readonly Cli[]) {
  const enabled = (cli: SubscriptionId | undefined): cli is Cli => {
    const c = HostedLoginCli.safeParse(cli ?? "claude");
    return c.success && hosted.includes(c.data);
  };

  const state = async (w: Who): Promise<LoginReply> => {
    let r = await mine(sql, w);
    if (r && r.state === "queued") {
      const late = await sql.query<{ id: string }>(
        `update public.subscription_logins set state = 'failed', failure = 'no_server', updated_at = now()
          where id = $1::uuid and state = 'queued' and created_at < now() - make_interval(secs => $2) returning id::text as id`,
        [r.id, NO_SERVER_AFTER_S],
      );
      if (late.rows.length > 0) {
        await dropUnfinished(sql, r.account_id);
        r = { ...r, state: "failed", failure: "no_server" };
      }
    }
    return r ? reply(stateOf(r)) : { ok: true, state: { state: "idle" } };
  };

  const start = async (w: Who, rawName: string, cli: SubscriptionId | undefined): Promise<LoginReply> => {
    if (!enabled(cli)) return off;
    const c: Cli = HostedLoginCli.parse(cli ?? "claude");
    const name = AccountName.safeParse(rawName);
    if (!name.success) return { ok: false, error: "bad_name" };
    await sql.query(
      "insert into public.subscription_accounts (org_id, cli, name, created_by) values ($1::uuid, $2, $3, $4::uuid) on conflict (org_id, cli, name) do nothing",
      [w.org, c, name.data, w.uid],
    );
    const acc = (await sql.query<{ id: string; state: string }>("select id::text as id, state from public.subscription_accounts where org_id = $1::uuid and cli = $2 and name = $3", [w.org, c, name.data])).rows[0];
    if (!acc || acc.state === "removing") return reply({ state: "failed", name: name.data, reason: "busy" });
    const ins = await sql.query<{ id: string }>(
      `insert into public.subscription_logins (org_id, account_id, created_by) select $1::uuid, $2::uuid, $3::uuid
        where not exists (select 1 from public.subscription_logins where account_id = $2::uuid and state in ${LIVE}) returning id::text as id`,
      [w.org, acc.id, w.uid],
    ).catch(() => ({ rows: [] }));
    if (ins.rows.length === 0) return reply({ state: "failed", name: name.data, reason: "busy" });
    return reply({ state: "starting", name: name.data });
  };

  const code = async (w: Who, raw: string): Promise<LoginReply> => {
    const c = LoginCode.safeParse(raw);
    if (!c.success) return { ok: false, error: "bad_code" };
    const r = await mine(sql, w);
    if (!r || r.state !== "waiting_code") return { ok: false, error: "no_login" };
    await sql.query("insert into private.subscription_login_codes (login_id, code) values ($1::uuid, $2) on conflict (login_id) do update set code = excluded.code, created_at = now()", [r.id, c.data]);
    await sql.query("update public.subscription_logins set state = 'checking', updated_at = now() where id = $1::uuid and state = 'waiting_code'", [r.id]);
    return reply({ state: "checking", name: r.name });
  };

  const cancel = async (w: Who): Promise<LoginReply> => {
    const r = await mine(sql, w);
    if (!r) return { ok: true, state: { state: "idle" } };
    const done = await sql.query<{ id: string }>(`update public.subscription_logins set state = 'cancelled', failure = 'cancelled', updated_at = now() where id = $1::uuid and state in ${LIVE} returning id::text as id`, [r.id]);
    if (done.rows.length > 0) {
      await sql.query("delete from private.subscription_login_codes where login_id = $1::uuid", [r.id]);
      // a worker that already started it stops it and removes a new volume; one that never did leaves nothing
      if (r.state === "queued") await dropUnfinished(sql, r.account_id);
      return reply({ state: "failed", name: r.name, reason: "cancelled" });
    }
    return reply(stateOf(r));
  };

  return {
    enabled,
    async login(w: Who, op: LoginOp): Promise<LoginReply> {
      if (hosted.length === 0) return off;
      if (op.kind === "state") return state(w);
      if (op.kind === "start") return start(w, op.name, op.cli);
      if (op.kind === "code") return code(w, op.code);
      return cancel(w);
    },
    /** the team's signed-in accounts (a pending one is a login in progress, not an account yet) */
    async accounts(w: Who): Promise<Account[]> {
      const r = await sql.query<{ cli: string; name: string; email: string | null; plan: string | null }>(
        "select cli, name, email, plan from public.subscription_accounts where org_id = $1::uuid and state = 'signed_in' order by name",
        [w.org],
      );
      return r.rows.flatMap((a) => {
        const cli = HostedLoginCli.safeParse(a.cli);
        const name = AccountName.safeParse(a.name);
        return cli.success && name.success ? [{ name: name.data, agent: `${cli.data}@${name.data}`, loggedIn: true, email: a.email, plan: a.plan, cli: cli.data }] : [];
      });
    },
    /** a login on a worker's volume: that worker removes the volume, then the row (D-1073); a never signed-in one goes now */
    async logout(w: Who, rawName: string, cli: SubscriptionId | undefined): Promise<boolean> {
      const c = HostedLoginCli.safeParse(cli ?? "claude");
      const name = AccountName.safeParse(rawName);
      if (!c.success || !name.success) return false;
      const gone = await sql.query<{ id: string }>("delete from public.subscription_accounts where org_id = $1::uuid and cli = $2 and name = $3 and storage is null returning id::text as id", [w.org, c.data, name.data]);
      if (gone.rows.length > 0) return true;
      const marked = await sql.query<{ id: string }>("update public.subscription_accounts set state = 'removing' where org_id = $1::uuid and cli = $2 and name = $3 returning id::text as id", [w.org, c.data, name.data]);
      return marked.rows.length > 0;
    },
  };
}
