import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it } from "vitest";
import { createOnlineAuth, sessionUser } from "./auth";
import { socialOnline, signInOnline, signOutOnline, signUpOnline } from "./routes";

// D-920: the sign-in page's forms → Better Auth; every answer is a 303 with the session cookie or a reason code.
const BASE = "http://online.test";
const SECRET = "test-secret-not-real-0123456789abcdef0123456789"; // test value only
const PASSWORD = "correct-horse-battery-staple"; // test value only

let seq = 0;
const PAIRS = { github: { clientId: "gh-test-id", clientSecret: "gh-test-secret" }, google: { clientId: "go-test-id", clientSecret: "go-test-secret" }, gitlab: { clientId: "gl-test-id", clientSecret: "gl-test-secret" } };
function setup(social: boolean | "all" = false) {
  const provisioned: string[] = [];
  const auth = createOnlineAuth({
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    secret: SECRET,
    baseURL: BASE,
    social: social === "all" ? PAIRS : social ? { github: PAIRS.github } : {},
    provision: (p) => {
      provisioned.push(p.id);
      return Promise.resolve("org");
    },
  });
  return { auth, provisioned };
}
const form = (path: string, fields: Record<string, string>) =>
  new Request(`${BASE}${path}`, { method: "POST", headers: { origin: BASE, "x-forwarded-for": `192.0.2.${++seq}` }, body: new URLSearchParams(fields) });
const cookieOf = (r: Response) => r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
const where = (r: Response) => { const u = new URL(r.headers.get("location") ?? "", BASE); return u.pathname + u.search; };

describe("online sign-in forms (D-920)", () => {
  it("sign-up → 303 to / with the session; the profile is provisioned once", async () => {
    const s = setup();
    const r = await signUpOnline(s.auth, form("/api/auth/signup", { name: "Ана", email: "ana@forms.test", password: PASSWORD }));
    expect(r.status).toBe(303);
    expect(where(r)).toBe("/");
    expect(cookieOf(r)).toContain("harnova.session_token=");
    expect(s.provisioned).toHaveLength(1);
    expect(await sessionUser(s.auth, new Headers({ cookie: cookieOf(r) }))).toBe(s.provisioned[0]);
  });

  it("a short password or an email that is taken → back to sign-up with a code, no cookie", async () => {
    const s = setup();
    await signUpOnline(s.auth, form("/api/auth/signup", { name: "Б", email: "b@forms.test", password: PASSWORD }));
    const short = await signUpOnline(s.auth, form("/api/auth/signup", { name: "В", email: "v@forms.test", password: "short" }));
    expect(where(short)).toBe("/login?mode=signup&e=short");
    const taken = await signUpOnline(s.auth, form("/api/auth/signup", { name: "Б", email: "b@forms.test", password: PASSWORD }));
    expect(where(taken)).toBe("/login?mode=signup&e=signup");
    expect(cookieOf(taken)).not.toContain("session_token=");
  });

  it("sign-in: the right password → /, a wrong one → /login?e=bad; sign-out clears the session", async () => {
    const s = setup();
    await signUpOnline(s.auth, form("/api/auth/signup", { name: "Г", email: "g@forms.test", password: PASSWORD }));
    const bad = await signInOnline(s.auth, form("/api/auth/login", { email: "g@forms.test", password: "wrong-password-123" }));
    expect(where(bad)).toBe("/login?e=bad");
    const ok = await signInOnline(s.auth, form("/api/auth/login", { email: "g@forms.test", password: PASSWORD }));
    expect(where(ok)).toBe("/");
    const cookie = cookieOf(ok);
    const out = await signOutOnline(s.auth, new Request(`${BASE}/api/auth/logout`, { method: "POST", headers: { origin: BASE, cookie } }));
    expect(where(out)).toBe("/login");
    expect(await sessionUser(s.auth, new Headers({ cookie }))).toBeNull();
  });

  it("GitHub: a redirect to github.com only when the OAuth app is set", async () => {
    expect(where(await socialOnline(setup().auth, form("/api/auth/social/github", {}), "github"))).toBe("/login?e=off");
    const on = await socialOnline(setup(true).auth, form("/api/auth/social/github", {}), "github");
    expect(on.headers.get("location")).toMatch(/^https:\/\/github\.com\/login\/oauth\/authorize/);
    // docs/hosting.md: the GitHub OAuth app's callback is <BETTER_AUTH_URL>/api/online-auth/callback/github
    expect(new URL(on.headers.get("location") ?? "").searchParams.get("redirect_uri")).toBe(`${BASE}/api/online-auth/callback/github`);
  });

  it("D-1049: Google and GitLab go to their own sign-in, each with its callback; an unknown or unset one does not", async () => {
    const s = setup("all");
    const google = await socialOnline(s.auth, form("/api/auth/social/google", {}), "google");
    expect(google.headers.get("location")).toMatch(/^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth/);
    expect(new URL(google.headers.get("location") ?? "").searchParams.get("redirect_uri")).toBe(`${BASE}/api/online-auth/callback/google`);
    const gitlab = await socialOnline(s.auth, form("/api/auth/social/gitlab", {}), "gitlab");
    expect(gitlab.headers.get("location")).toMatch(/^https:\/\/gitlab\.com\/oauth\/authorize/);
    expect(new URL(gitlab.headers.get("location") ?? "").searchParams.get("redirect_uri")).toBe(`${BASE}/api/online-auth/callback/gitlab`);
    expect(where(await socialOnline(setup(true).auth, form("/api/auth/social/google", {}), "google"))).toBe("/login?e=off");
    expect(where(await socialOnline(s.auth, form("/api/auth/social/evil", {}), "evil"))).toBe("/login?e=off");
  });
});
