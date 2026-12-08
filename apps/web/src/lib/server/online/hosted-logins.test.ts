import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asService } from "../sql";
import { webDb } from "../web-db.test-helper";
import { provisionProfile } from "./auth";
import { onlineKeys } from "./keys";

// D-1072: online, the subscription sign-in of Settings and /welcome goes through the database to a hosted worker — no
// computer of the person's. The web queues the login, shows the vendor's page the worker found, hands the pasted code
// to the worker through a private table (and only there), and lists the team's signed-in accounts.
const KEK = Buffer.alloc(32, 7); // test value only
const CODE = "test-paste-code-0000"; // test value only, not a real code

let db: Awaited<ReturnType<typeof webDb>>;
const A = { uid: "c5000000-0000-4000-8000-000000000001", org: "" };
const B = { uid: "c5000000-0000-4000-8000-000000000002", org: "" };
beforeAll(async () => {
  db = await webDb();
  A.org = await provisionProfile(db, { id: A.uid, email: "a@hosted.test", name: "A" });
  B.org = await provisionProfile(db, { id: B.uid, email: "b@hosted.test", name: "B" });
});
afterAll(async () => db.end());

const keysOf = (who: { uid: string; org: string } | null, hosted: ("claude")[] = ["claude"]) => onlineKeys({ db, kek: KEK, who: () => Promise.resolve(who), hosted });
const svc = <T>(text: string, params: unknown[] = []) => asService(db, async (s) => (await s.query<T>(text, params)).rows);
/** what the hosted worker does (apps/worker hosted-logins.ts), by hand */
const worker = (set: string, params: unknown[] = []) => svc(`update public.subscription_logins set ${set}, updated_at = now() where org_id = $1::uuid and state not in ('done', 'failed', 'cancelled')`, [A.org, ...params]);

describe("hosted subscription sign-in from the web (D-1072)", () => {
  it("not turned on (MANDAT_HOSTED_SUBSCRIPTIONS) → the sign-in is not offered, as before", async () => {
    const k = keysOf(A, []);
    expect(await k.login({ kind: "start", name: "lichno", cli: "claude" })).toEqual({ ok: false, error: "online_unavailable" });
    expect(await svc("select id from public.subscription_logins")).toEqual([]);
  });

  it("ChatGPT never signs in on the server, even if someone turns it on", async () => {
    expect(await keysOf(A).login({ kind: "start", name: "chat", cli: "codex" })).toEqual({ ok: false, error: "online_unavailable" });
  });

  it("start queues a login for the team; the state follows what the worker writes", async () => {
    const k = keysOf(A);
    expect(await k.login({ kind: "state" })).toEqual({ ok: true, state: { state: "idle" } });
    expect(await k.login({ kind: "start", name: "lichno", cli: "claude" })).toEqual({ ok: true, state: { state: "starting", name: "lichno" } });
    const [row] = await svc<{ state: string; cli: string; name: string }>("select l.state, a.cli, a.name from public.subscription_logins l join public.subscription_accounts a on a.id = l.account_id where l.org_id = $1::uuid", [A.org]);
    expect(row).toEqual({ state: "queued", cli: "claude", name: "lichno" });
    // a second start while one is live: busy
    expect(await k.login({ kind: "start", name: "lichno", cli: "claude" })).toEqual({ ok: true, state: { state: "failed", name: "lichno", reason: "busy" } });
    await worker("state = 'waiting_code', url = $2", ["https://claude.ai/oauth/authorize?code=true&state=x"]);
    expect(await k.login({ kind: "state" })).toEqual({ ok: true, state: { state: "waiting_code", name: "lichno", url: "https://claude.ai/oauth/authorize?code=true&state=x" } });
  });

  it("a page outside the vendor's hosts is never shown", async () => {
    await worker("url = $2", ["https://evil.example/login"]);
    expect((await keysOf(A).login({ kind: "state" })).ok).toBe(false);
    await worker("url = $2", ["https://claude.ai/oauth/authorize?code=true&state=x"]);
  });

  it("the pasted code waits privately for the worker; the login shows checking", async () => {
    const k = keysOf(A);
    expect(await k.login({ kind: "code", code: "bad code" })).toEqual({ ok: false, error: "bad_code" });
    expect(await k.login({ kind: "code", code: CODE })).toEqual({ ok: true, state: { state: "checking", name: "lichno" } });
    expect(await svc<{ code: string }>("select code from private.subscription_login_codes")).toEqual([{ code: CODE }]);
    // another team cannot send a code to this login
    expect(await keysOf(B).login({ kind: "code", code: CODE })).toEqual({ ok: false, error: "no_login" });
  });

  it("done → the account is signed in and listed for the team (never for another team)", async () => {
    await svc("delete from private.subscription_login_codes");
    await svc("update public.subscription_accounts set state = 'signed_in', email = 'a@hosted.test', plan = 'Max', storage = 'vps-1', signed_in_at = now() where org_id = $1::uuid", [A.org]);
    await worker("state = 'done'");
    const k = keysOf(A);
    expect(await k.login({ kind: "state" })).toEqual({ ok: true, state: { state: "done", name: "lichno", email: "a@hosted.test", plan: "Max" } });
    expect(await k.accounts()).toEqual([{ name: "lichno", agent: "claude@lichno", loggedIn: true, email: "a@hosted.test", plan: "Max", cli: "claude" }]);
    expect(await keysOf(B).accounts()).toEqual([]);
    expect(await keysOf(B).login({ kind: "state" })).toEqual({ ok: true, state: { state: "idle" } });
  });

  it("cancel stops a live login", async () => {
    const k = keysOf(A);
    await k.login({ kind: "start", name: "work", cli: "claude" });
    expect(await k.login({ kind: "cancel" })).toEqual({ ok: true, state: { state: "failed", name: "work", reason: "cancelled" } });
    // nobody had started it: no empty account is left
    expect(await svc("select name from public.subscription_accounts where name = 'work'")).toEqual([]);
  });

  it("cancel after the worker showed the page: the page goes, and a first sign-in leaves no account", async () => {
    const k = keysOf(A);
    await k.login({ kind: "start", name: "work2", cli: "claude" });
    await worker("state = 'waiting_code', url = $2", ["https://claude.ai/oauth/authorize?code=true&state=y"]);
    expect(await k.login({ kind: "cancel" })).toEqual({ ok: true, state: { state: "failed", name: "work2", reason: "cancelled" } });
    expect(await svc("select url from public.subscription_logins where url like '%state=y'")).toEqual([]);
    expect(await svc("select name from public.subscription_accounts where name = 'work2'")).toEqual([]);
  });

  it("no hosted worker takes it in time → no_server, and the empty account goes", async () => {
    const k = keysOf(A);
    await k.login({ kind: "start", name: "late", cli: "claude" });
    await svc("update public.subscription_logins set created_at = now() - interval '5 minutes' where state = 'queued'");
    expect(await k.login({ kind: "state" })).toEqual({ ok: true, state: { state: "failed", name: "late", reason: "no_server" } });
    expect(await svc("select name from public.subscription_accounts where name = 'late'")).toEqual([]);
  });

  it("logout: an account with a login on a worker is marked for removal there; a never signed-in one goes at once", async () => {
    const k = keysOf(A);
    expect(await k.logout("lichno", "claude")).toBe(true);
    expect(await svc<{ state: string }>("select state from public.subscription_accounts where name = 'lichno'")).toEqual([{ state: "removing" }]);
    expect(await k.accounts()).toEqual([]);
    await svc("insert into public.subscription_accounts (org_id, cli, name) values ($1::uuid, 'claude', 'spare')", [A.org]);
    expect(await k.logout("spare", "claude")).toBe(true);
    expect(await svc("select name from public.subscription_accounts where name = 'spare'")).toEqual([]);
    expect(await keysOf(B).logout("lichno", "claude")).toBe(false);
  });

  it("not signed in → nothing", async () => {
    expect(await keysOf(null).login({ kind: "start", name: "x", cli: "claude" })).toEqual({ ok: false, error: "online_unavailable" });
    expect(await keysOf(null).accounts()).toEqual([]);
  });
});
