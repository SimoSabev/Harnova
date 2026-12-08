import { memoryAdapter } from "better-auth/adapters/memory";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { membership } from "../queries";
import { asService, asUser } from "../sql";
import { webDb } from "../web-db.test-helper";
import { createOnlineAuth, ONLINE_AUTH_PATH, provisionProfile, sessionEmail, sessionUser } from "./auth";

// D-920: the online web's sign-in — Better Auth, email + password. Sign-up provisions the profile's own org in the
// harness database (PGlite with every migration), so two profiles never see each other's projects or tasks.
const BASE = "http://online.test";
const SECRET = "test-secret-not-real-0123456789abcdef0123456789"; // test value only
const PASSWORD = "correct-horse-battery-staple"; // test value only

let db: Awaited<ReturnType<typeof webDb>>;
beforeAll(async () => (db = await webDb()));
afterAll(async () => db.end());

let ipSeq = 0;
function setup(o: { github?: boolean } = {}) {
  const ip = `198.51.100.${++ipSeq}`;
  const store: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [] };
  const auth = createOnlineAuth({
    database: memoryAdapter(store),
    secret: SECRET,
    baseURL: BASE,
    social: o.github ? { github: { clientId: "gh-test-id", clientSecret: "gh-test-secret" } } : {},
    provision: (p) => provisionProfile(db, p),
  });
  const call = (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    headers.set("x-forwarded-for", ip);
    if (init.json !== undefined) {
      headers.set("content-type", "application/json");
      if (!headers.has("origin")) headers.set("origin", BASE);
    }
    return auth.handler(new Request(`${BASE}${ONLINE_AUTH_PATH}${path}`, { ...init, headers, body: init.json === undefined ? init.body : JSON.stringify(init.json) }));
  };
  return { auth, store, call };
}

const cookieOf = (r: Response): string => r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

async function signUp(s: ReturnType<typeof setup>, email: string, name: string): Promise<{ cookie: string; id: string }> {
  const r = await s.call("/sign-up/email", { method: "POST", json: { email, password: PASSWORD, name } });
  expect(r.status).toBe(200);
  const body = (await r.json()) as { user: { id: string } };
  return { cookie: cookieOf(r), id: body.user.id };
}

describe("online sign-in (D-920)", () => {
  it("sign-up gives an httpOnly session and a UUID profile that owns a fresh org", async () => {
    const s = setup();
    const r = await s.call("/sign-up/email", { method: "POST", json: { email: "ana@online.test", password: PASSWORD, name: "Ана" } });
    expect(r.status).toBe(200);
    const raw = r.headers.getSetCookie().find((c) => c.startsWith("harnova.session_token="));
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Lax/i);
    const id = ((await r.json()) as { user: { id: string } }).user.id;
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await membership(db, id)).toMatchObject({ role: "owner" });
    expect(await sessionUser(s.auth, new Headers({ cookie: cookieOf(r) }))).toBe(id);
    // D-924: the code app's label is the profile's email, read from its session (the web cannot read auth.users)
    expect(await sessionEmail(s.auth, new Headers({ cookie: cookieOf(r) }))).toBe("ana@online.test");
    expect(await sessionEmail(s.auth, new Headers())).toBeNull();
  });

  it("two profiles: neither sees the other's org, project or task", async () => {
    const s = setup();
    const a = await signUp(s, "vera@online.test", "Вера");
    const b = await signUp(s, "georgi@online.test", "Георги");
    const orgA = (await membership(db, a.id))?.org_id;
    const orgB = (await membership(db, b.id))?.org_id;
    expect(orgA && orgB && orgA !== orgB).toBe(true);
    await asService(db, async (sql) => {
      await sql.query("insert into public.repos (id, org_id, provider, full_name, remote_url) values ('c9000000-0000-4000-8000-000000000001', $1, 'github', 'vera/shop', 'https://github.com/vera/shop.git')", [orgA]);
      await sql.query("insert into public.task_types (org_id, repo_id, name, risk_class) values ($1, 'c9000000-0000-4000-8000-000000000001', 'bugfix', 'low')", [orgA]);
      await sql.query("insert into public.tasks (id, org_id, repo_id, type, agent, text) values ('t_vera_1', $1, 'c9000000-0000-4000-8000-000000000001', 'bugfix', 'claude', 'x')", [orgA]);
    });
    const seen = (uid: string) => asUser(db, uid, async (sql) => ({
      orgs: (await sql.query<{ id: string }>("select id::text as id from public.orgs")).rows.map((x) => x.id),
      repos: (await sql.query("select 1 from public.repos where full_name = 'vera/shop'")).rows.length,
      tasks: (await sql.query("select 1 from public.tasks where id = 't_vera_1'")).rows.length,
    }));
    expect(await seen(b.id)).toEqual({ orgs: [orgB], repos: 0, tasks: 0 });
    expect(await seen(a.id)).toEqual({ orgs: [orgA], repos: 1, tasks: 1 });
  });

  it("a wrong password, a short password and a foreign Origin are refused", async () => {
    const s = setup();
    await signUp(s, "dora@online.test", "Дора");
    expect((await s.call("/sign-in/email", { method: "POST", json: { email: "dora@online.test", password: "wrong-password-123456" } })).status).toBe(401);
    expect((await s.call("/sign-up/email", { method: "POST", json: { email: "short@online.test", password: "short", name: "x" } })).status).toBe(400);
    const foreign = await s.call("/sign-in/email", { method: "POST", headers: { origin: "https://evil.example" }, json: { email: "dora@online.test", password: PASSWORD } });
    expect(foreign.status).toBe(403);
    const ok = await s.call("/sign-in/email", { method: "POST", json: { email: "dora@online.test", password: PASSWORD } });
    expect(ok.status).toBe(200);
  });

  it("no session cookie → no user; a made-up cookie → no user", async () => {
    const s = setup();
    expect(await sessionUser(s.auth, new Headers())).toBeNull();
    expect(await sessionUser(s.auth, new Headers({ cookie: "harnova.session_token=made-up.value" }))).toBeNull();
  });

  it("GitHub is offered only when its OAuth app is set", async () => {
    const off = await setup().call("/sign-in/social", { method: "POST", json: { provider: "github", callbackURL: "/" } });
    expect(off.status).toBeGreaterThanOrEqual(400);
    const on = await setup({ github: true }).call("/sign-in/social", { method: "POST", json: { provider: "github", callbackURL: "/" } });
    expect(on.status).toBe(200);
    expect(((await on.json()) as { url: string }).url).toContain("github.com/login/oauth/authorize");
  });
});

// D-928: behind Caddy (and maybe a CDN) the sign-in limit counts each real client, never the proxy's one address, and a
// client cannot pick its own address by writing X-Forwarded-For: only the hops of a configured proxy are skipped.
describe("the sign-in limit behind a proxy (D-928)", () => {
  const CDN = "203.0.113.7";
  let n = 0;
  const behind = () => {
    const store: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [] };
    const auth = createOnlineAuth({ database: memoryAdapter(store), secret: SECRET, baseURL: BASE, provision: (p) => provisionProfile(db, p), trustedProxies: [CDN] });
    const signIn = (xff: string) => auth.handler(new Request(`${BASE}${ONLINE_AUTH_PATH}/sign-in/email`, { method: "POST", headers: { origin: BASE, "content-type": "application/json", "x-forwarded-for": xff }, body: JSON.stringify({ email: `nobody${++n}@online.test`, password: "wrong-password-123456" }) }));
    return { signIn };
  };
  const tenTimes = async (f: () => Promise<Response>) => {
    for (let i = 0; i < 10; i++) expect((await f()).status).toBe(401);
  };

  it("two clients through the same proxy have their own limits", async () => {
    const s = behind();
    await tenTimes(() => s.signIn(`192.0.2.10, ${CDN}`));
    expect((await s.signIn(`192.0.2.10, ${CDN}`)).status).toBe(429);
    expect((await s.signIn(`192.0.2.11, ${CDN}`)).status).toBe(401);
  });

  it("a client that writes its own X-Forwarded-For is still counted by the address the proxy saw", async () => {
    const s = behind();
    let fake = 0;
    await tenTimes(() => s.signIn(`10.9.9.${++fake}, 192.0.2.20, ${CDN}`));
    expect((await s.signIn(`10.9.9.${++fake}, 192.0.2.20, ${CDN}`)).status).toBe(429);
  });

  it("without a configured proxy a forwarded chain is not believed: only Caddy's single address counts", async () => {
    const s = setup();
    // setup() sends one address per profile, as Caddy does after dropping the client's own header
    await tenTimes(() => s.call("/sign-in/email", { method: "POST", json: { email: "x@online.test", password: "wrong-password-123456" } }));
    expect((await s.call("/sign-in/email", { method: "POST", json: { email: "x@online.test", password: "wrong-password-123456" } })).status).toBe(429);
  });
});


// D-933, D-934: on Vercel many copies of the web run at once. The limit is kept in the database (better_auth."rateLimit"),
// so the copies count the same attempts; the address is the one Vercel writes (x-vercel-forwarded-for).
describe("the sign-in limit across copies of the web (D-933, D-934)", () => {
  it("two copies over the same database: 5 + 5 failed attempts from one address, the 11th is refused by either", async () => {
    const store: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [], rateLimit: [] };
    const copy = () => createOnlineAuth({ database: memoryAdapter(store), secret: SECRET, baseURL: BASE, provision: (p) => provisionProfile(db, p), rateLimitStorage: "database", ipHeaders: ["x-vercel-forwarded-for"] });
    const [a, b] = [copy(), copy()];
    let n = 0;
    const signIn = (auth: ReturnType<typeof copy>, ip: string, spoof = "10.0.0.1") => auth.handler(new Request(`${BASE}${ONLINE_AUTH_PATH}/sign-in/email`, { method: "POST", headers: { origin: BASE, "content-type": "application/json", "x-vercel-forwarded-for": ip, "x-forwarded-for": spoof }, body: JSON.stringify({ email: `copy${++n}@online.test`, password: "wrong-password-123456" }) }));
    for (let i = 0; i < 5; i++) {
      expect((await signIn(a, "192.0.2.30", `10.0.0.${i}`)).status).toBe(401);
      expect((await signIn(b, "192.0.2.30", `10.0.1.${i}`)).status).toBe(401);
    }
    expect((await signIn(a, "192.0.2.30")).status).toBe(429);
    expect((await signIn(b, "192.0.2.30")).status).toBe(429);
    expect((await signIn(b, "192.0.2.31")).status).toBe(401);
    expect(store.rateLimit?.length).toBeGreaterThan(0);
  });
});
