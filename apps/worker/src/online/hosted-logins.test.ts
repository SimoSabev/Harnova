import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { LoginState } from "@mandat/contract";
import { hostedProfileName } from "@mandat/contract";
import { hostedLoginTick } from "./hosted-logins.js";
import type { HostedLoginWorker, HostedSession } from "./hosted-logins.js";
import { pgliteDb } from "./pglite-db.test-helper.js";

// D-1073: the hosted worker's side of a subscription sign-in from the web. It takes a queued login, runs the unmodified
// CLI's sign-in (here a fake session with the same states as packages/cli LoginSessions), writes the vendor's page and the
// state for the web, hands the pasted code to the CLI and deletes it, and on success marks the account signed in on its
// own storage. It removes the profile volume of an account the team signed out of. Nothing of the login is read.
const ORG = "c6000000-0000-4000-8000-00000000000a";
const UID = "c6000000-0000-4000-8000-000000000001";
const URL = "https://claude.ai/oauth/authorize?code=true&state=test";
const CODE = "test-paste-code-0000"; // a test value only

class FakeSession implements HostedSession {
  s: LoginState = { state: "idle" };
  started: { profile: string; cli: string } | null = null;
  codes: string[] = [];
  cancelled = false;
  async start(profile: string, cli: "claude"): Promise<LoginState> {
    this.started = { profile, cli };
    this.s = { state: "starting", name: profile };
    return this.s;
  }
  state(): LoginState {
    return this.s;
  }
  submit(code: string): LoginState | null {
    if (this.s.state !== "waiting_code") return null;
    this.codes.push(code);
    this.s = { state: "checking", name: this.s.name };
    return this.s;
  }
  cancel(): LoginState {
    this.cancelled = true;
    if (this.s.state !== "idle") this.s = { state: "failed", name: this.s.name, reason: "cancelled" };
    return this.s;
  }
}

let db: Awaited<ReturnType<typeof pgliteDb>>;
let sessions: FakeSession[] = [];
let removed: string[] = [];
const w = (o: Partial<HostedLoginWorker> = {}): HostedLoginWorker => ({
  db, worker: "w_test-1", storage: "vps-1", clis: ["claude"], live: new Map(),
  session: () => {
    const s = new FakeSession();
    sessions.push(s);
    return s;
  },
  removeProfile: async (_cli, profile) => {
    removed.push(profile);
  },
  ...o,
});
const q = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows;
const queue = async (name: string): Promise<{ account: string; login: string }> => {
  const [a] = await q<{ id: string }>("insert into public.subscription_accounts (org_id, cli, name, created_by) values ($1, 'claude', $2, $3) on conflict (org_id, cli, name) do update set name = excluded.name returning id::text as id", [ORG, name, UID]);
  const [l] = await q<{ id: string }>("insert into public.subscription_logins (org_id, account_id, created_by) values ($1, $2, $3) returning id::text as id", [ORG, a!.id, UID]);
  return { account: a!.id, login: l!.id };
};
const login = async (id: string) => (await q<{ state: string; url: string | null; failure: string | null; worker: string | null }>("select state, url, failure, worker from public.subscription_logins where id = $1", [id]))[0];
const accountRow = async (id: string) => (await q<{ state: string; email: string | null; plan: string | null; storage: string | null }>("select state, email, plan, storage from public.subscription_accounts where id = $1", [id]))[0];

beforeAll(async () => {
  db = await pgliteDb();
  await db.query("insert into auth.users (id, email) values ($1, 'a@hosted.test')", [UID]);
  await db.query("insert into public.orgs (id, name) values ($1, 'a')", [ORG]);
});
afterAll(async () => db.end());
beforeEach(async () => {
  sessions = [];
  removed = [];
  await db.query("delete from public.subscription_accounts");
});

describe("hosted subscription sign-in on the worker (D-1073)", () => {
  it("takes a queued login and runs the CLI's sign-in for the account's own profile (named from its id)", async () => {
    const { account, login: id } = await queue("lichno");
    const me = w();
    await hostedLoginTick(me);
    expect(sessions[0]?.started).toEqual({ profile: hostedProfileName(account), cli: "claude" });
    expect(await login(id)).toMatchObject({ state: "starting", worker: "w_test-1" });
  });

  it("writes the vendor's page, takes the pasted code once, and on success signs the account in on its storage", async () => {
    const { account, login: id } = await queue("lichno");
    const me = w();
    await hostedLoginTick(me);
    const s = sessions[0]!;
    s.s = { state: "waiting_code", name: hostedProfileName(account), url: URL };
    await hostedLoginTick(me);
    expect(await login(id)).toMatchObject({ state: "waiting_code", url: URL });
    // the web: the code into the private table, the login to checking
    await db.query("insert into private.subscription_login_codes (login_id, code) values ($1, $2)", [id, CODE]);
    await db.query("update public.subscription_logins set state = 'checking' where id = $1", [id]);
    await hostedLoginTick(me);
    expect(s.codes).toEqual([CODE]);
    expect(await q("select code from private.subscription_login_codes")).toEqual([]);
    expect((await login(id))?.state).toBe("checking");
    s.s = { state: "done", name: hostedProfileName(account), email: "a@hosted.test", plan: "Max" };
    await hostedLoginTick(me);
    expect(await login(id)).toMatchObject({ state: "done", url: null });
    expect(await accountRow(account)).toEqual({ state: "signed_in", email: "a@hosted.test", plan: "Max", storage: "vps-1" });
    expect(me.live.size).toBe(0);
  });

  it("a failed first sign-in: the reason goes to the web; the account stays pending (never listed, no volume)", async () => {
    const { account, login: id } = await queue("lichno");
    const me = w();
    await hostedLoginTick(me);
    sessions[0]!.s = { state: "failed", name: hostedProfileName(account), reason: "invalid_code" };
    await hostedLoginTick(me);
    expect(await login(id)).toMatchObject({ state: "failed", failure: "invalid_code" });
    expect((await accountRow(account))?.state).toBe("pending");
  });

  it("a failed sign-in again of a signed-in account keeps the account", async () => {
    const { account, login: id } = await queue("lichno");
    await db.query("update public.subscription_accounts set state = 'signed_in', storage = 'vps-1' where id = $1", [account]);
    const me = w();
    await hostedLoginTick(me);
    sessions[0]!.s = { state: "failed", name: hostedProfileName(account), reason: "timeout" };
    await hostedLoginTick(me);
    expect(await login(id)).toMatchObject({ state: "failed", failure: "timeout" });
    expect((await accountRow(account))?.state).toBe("signed_in");
  });

  it("the web cancels → the CLI is stopped", async () => {
    const { login: id } = await queue("lichno");
    const me = w();
    await hostedLoginTick(me);
    await db.query("update public.subscription_logins set state = 'cancelled', failure = 'cancelled', url = 'https://claude.ai/oauth/authorize?code=true&state=z' where id = $1", [id]);
    await hostedLoginTick(me);
    expect(sessions[0]?.cancelled).toBe(true);
    expect(me.live.size).toBe(0);
    // the page carries the PKCE state of a stopped flow: it is not kept
    expect(await login(id)).toMatchObject({ state: "cancelled", url: null });
  });

  it("a sign-in again of an account on another storage is left to the worker there", async () => {
    const { account } = await queue("lichno");
    await db.query("update public.subscription_accounts set state = 'signed_in', storage = 'vps-2' where id = $1", [account]);
    await hostedLoginTick(w());
    expect(sessions).toEqual([]);
  });

  it("a CLI this worker was not told to host is not taken", async () => {
    await queue("lichno");
    await hostedLoginTick(w({ clis: [] }));
    expect(sessions).toEqual([]);
  });

  it("at most `max` sign-ins at once; the next waits in the queue", async () => {
    await queue("a1");
    await queue("a2");
    const { login: third } = await queue("a3");
    const me = w({ max: 2 });
    await hostedLoginTick(me);
    await hostedLoginTick(me);
    await hostedLoginTick(me);
    expect(sessions.length).toBe(2);
    expect((await login(third))?.state).toBe("queued");
  });

  it("a login a dead worker left behind fails as timeout", async () => {
    const { login: id } = await queue("lichno");
    await db.query("update public.subscription_logins set state = 'waiting_code', worker = 'w_gone-1', beat_at = now() - interval '5 minutes' where id = $1", [id]);
    await hostedLoginTick(w());
    expect(await login(id)).toMatchObject({ state: "failed", failure: "timeout" });
  });

  it("a pending account left from a sign-in that never finished goes after a day", async () => {
    const { account, login: id } = await queue("old");
    await db.query("update public.subscription_logins set state = 'failed', failure = 'timeout' where id = $1", [id]);
    await db.query("update public.subscription_accounts set created_at = now() - interval '2 days' where id = $1", [account]);
    await queue("fresh");
    await hostedLoginTick(w({ max: 0 }));
    expect((await q<{ name: string }>("select name from public.subscription_accounts")).map((r) => r.name)).toEqual(["fresh"]);
  });

  it("an account the team signed out of: this worker removes its volume, then the row", async () => {
    const { account } = await queue("lichno");
    await db.query("update public.subscription_logins set state = 'done'");
    await db.query("update public.subscription_accounts set state = 'removing', storage = 'vps-1' where id = $1", [account]);
    const other = await queue("elsewhere");
    await db.query("update public.subscription_logins set state = 'done' where id = $1", [other.login]);
    await db.query("update public.subscription_accounts set state = 'removing', storage = 'vps-2' where id = $1", [other.account]);
    await hostedLoginTick(w());
    expect(removed).toEqual([hostedProfileName(account)]);
    expect((await q<{ name: string }>("select name from public.subscription_accounts")).map((r) => r.name)).toEqual(["elsewhere"]);
  });
});
