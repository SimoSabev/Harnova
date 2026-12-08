import { randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { z } from "zod";
import { asService, UUID } from "../sql";
import type { Db } from "../sql";
import type { Social } from "./config";

// D-920: the online web's sign-in — Better Auth (MIT, D-495) with email + password, and GitHub, Google or GitLab when
// its OAuth app is set (D-1049). A profile's id is a UUID and is also its auth.users id, so the harness's RLS (auth.uid()) works as it is. On
// sign-up the profile gets its own org (private.online_provision): the org is the tenant of every table, so profiles
// never see each other's projects, tasks, keys or memory. Cookies are httpOnly, SameSite=Lax, Secure on https;
// Better Auth refuses a state-changing request from an untrusted Origin (kept on under test runners too); sign-in and
// sign-up are rate limited per address (the client's, behind Caddy, D-928, or Vercel, D-934), the count in the
// database so every copy of the web shares it (D-933).
export const ONLINE_AUTH_PATH = "/api/online-auth";
export const MIN_PASSWORD = 12;

export interface OAuthApp { clientId: string; clientSecret: string }
export interface Profile { id: string; email: string; name: string }
export interface OnlineAuthOptions {
  /** a pg Pool (search_path=better_auth) in production; the memory adapter in tests */
  database: Parameters<typeof betterAuth>[0]["database"];
  secret: string;
  baseURL: string;
  /** D-1049: GitHub, Google, GitLab — the ones whose OAuth app is set */
  social?: Partial<Record<Social, OAuthApp>>;
  /** makes the profile's auth.users row and personal org; a failure undoes nothing in Better Auth, so it is idempotent */
  provision: (p: Profile) => Promise<string>;
  /** D-928: the proxies in front of Caddy whose X-Forwarded-For hops are skipped (MANDAT_TRUSTED_PROXIES) */
  trustedProxies?: string[];
  /** D-934: where the client's address is read (default X-Forwarded-For; x-vercel-forwarded-for on Vercel) */
  ipHeaders?: string[];
  /** D-933: "database" keeps the limit in better_auth."rateLimit", shared by every copy of the web (default "memory") */
  rateLimitStorage?: "memory" | "database";
}

export function createOnlineAuth(o: OnlineAuthOptions) {
  return betterAuth({
    appName: "Harnova",
    basePath: ONLINE_AUTH_PATH,
    baseURL: o.baseURL,
    secret: o.secret,
    database: o.database,
    trustedOrigins: [o.baseURL],
    telemetry: { enabled: false },
    session: { expiresIn: 60 * 60 * 24 * 14, updateAge: 60 * 60 * 24 },
    emailAndPassword: { enabled: true, minPasswordLength: MIN_PASSWORD, maxPasswordLength: 200, autoSignIn: true },
    socialProviders: Object.fromEntries(Object.entries(o.social ?? {}).map(([k, v]) => [k, { clientId: v.clientId, clientSecret: v.clientSecret }])),
    databaseHooks: {
      user: { create: { after: async (u) => void (await o.provision({ id: u.id, email: u.email, name: u.name })) } },
    },
    rateLimit: {
      enabled: true,
      storage: o.rateLimitStorage ?? "memory",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 60, max: 5 },
        "/sign-in/social": { window: 60, max: 10 },
      },
    },
    advanced: {
      cookiePrefix: "harnova",
      useSecureCookies: o.baseURL.startsWith("https://"),
      // explicit: Better Auth skips the Origin check under a test runner by default; Harnova keeps it on everywhere
      disableOriginCheck: false,
      disableCSRFCheck: false,
      database: { generateId: () => randomUUID() },
      // D-928: the limit's address. Caddy drops a client's own X-Forwarded-For and sends the address it saw, so one
      // value is believed; behind a CDN that Caddy trusts, the chain is read from the right, skipping only those hops.
      ipAddress: { ipAddressHeaders: o.ipHeaders ?? ["x-forwarded-for"], ...(o.trustedProxies && o.trustedProxies.length > 0 ? { trustedProxies: o.trustedProxies } : {}) },
    },
  });
}

export type OnlineAuth = ReturnType<typeof createOnlineAuth>;

/** The signed-in profile's id from the request's cookies, or null (no session, an expired or made-up one). */
export async function sessionUser(auth: OnlineAuth, headers: Headers): Promise<string | null> {
  const s = await auth.api.getSession({ headers }).catch(() => null);
  const id = s?.user.id;
  return id && UUID.test(id) ? id : null;
}

/** D-924: the signed-in profile's email (the label of its code app), or null. */
export async function sessionEmail(auth: OnlineAuth, headers: Headers): Promise<string | null> {
  const s = await auth.api.getSession({ headers }).catch(() => null);
  return typeof s?.user.email === "string" && s.user.email !== "" ? s.user.email : null;
}

const ProfileIn = z.object({ id: z.string().regex(UUID), email: z.string().trim().min(3).max(320), name: z.string().max(200) });

/** Sign-up's second half in the harness database: the auth.users row and the personal org (returns its id). */
export async function provisionProfile(db: Db, p: Profile): Promise<string> {
  const v = ProfileIn.parse(p);
  const r = await asService(db, (sql) => sql.query<{ org: string }>("select private.online_provision($1::uuid, $2, $3)::text as org", [v.id, v.email, v.name]));
  const org = r.rows[0]?.org;
  if (!org) throw new Error("provision failed");
  return org;
}
