import { isIP } from "node:net";
import { z } from "zod";

// D-920: the online web (hosted, many people, sign-in by Better Auth) is on only with MANDAT_ONLINE=1 and a complete
// env; names in .env.example, values never in the repo. The local owner (`pnpm local`, the desktop, D-368) always wins,
// so a stray variable never turns the desktop into a web that asks for a password.
type Env = Record<string, string | undefined>;

export interface OAuthPair { clientId: string; clientSecret: string }

/**
 * D-1049: the ways in besides email + password. Each is on only with both halves of its OAuth app; `origin` is where its
 * sign-in page lives (the redirect is checked against it, and the CSP's form-action lists it).
 */
export const SOCIAL = {
  github: { env: "GITHUB", origin: "https://github.com" },
  google: { env: "GOOGLE", origin: "https://accounts.google.com" },
  gitlab: { env: "GITLAB", origin: "https://gitlab.com" },
} as const;
export type Social = keyof typeof SOCIAL;
export const SOCIALS = Object.keys(SOCIAL) as Social[];
export const isSocial = (v: string): v is Social => Object.hasOwn(SOCIAL, v);
export interface OnlineConfig {
  secret: string;
  baseURL: string;
  dbUrl: string;
  social: Partial<Record<Social, OAuthPair>>;
  /** the key-encryption key for the profiles' API keys (private.api_keys, D-313); null = keys cannot be saved */
  kek: Buffer | null;
  trustedOrigins: string[];
  /** D-928: proxies in front of Caddy (a CDN) whose X-Forwarded-For hops are skipped; empty = only one address is believed */
  trustedProxies: string[];
  /**
   * D-934: the header the sign-in limit takes the client's address from. On Vercel (VERCEL=1, a system variable)
   * x-vercel-forwarded-for, which Vercel sets itself; elsewhere X-Forwarded-For as Caddy sends it (D-928).
   */
  ipHeaders: string[];
}

/** D-928: an IP or IP/prefix; anything else (a name, a bad prefix) is dropped, so a typo trusts nothing rather than all. */
function proxyEntry(v: string): boolean {
  const [ip = "", prefix, ...rest] = v.split("/");
  const fam = isIP(ip);
  if (fam === 0 || rest.length > 0) return false;
  return prefix === undefined || (/^\d{1,3}$/.test(prefix) && Number(prefix) <= (fam === 4 ? 32 : 128));
}
const trustedProxies = (v: string | undefined): string[] => (v ?? "").split(/[\s,]+/).filter((x) => x !== "" && proxyEntry(x));

const httpUrl = (v: string | undefined): string | null => {
  if (!v) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname))) return null;
    return u.origin;
  } catch {
    return null;
  }
};

const Kek = z.string().regex(/^[0-9a-f]{64}$/i);

export function onlineConfig(env: Env = process.env): OnlineConfig | null {
  if (env.MANDAT_ONLINE !== "1" || env.MANDAT_LOCAL_OWNER) return null;
  const baseURL = httpUrl(env.BETTER_AUTH_URL);
  const secret = env.BETTER_AUTH_SECRET ?? "";
  const dbUrl = env.MANDAT_DB_URL ?? "";
  if (!baseURL || secret.length < 32 || !dbUrl) return null;
  const social: Partial<Record<Social, OAuthPair>> = {};
  for (const p of SOCIALS) {
    const clientId = env[`MANDAT_AUTH_${SOCIAL[p].env}_ID`];
    const clientSecret = env[`MANDAT_AUTH_${SOCIAL[p].env}_SECRET`];
    if (clientId && clientSecret) social[p] = { clientId, clientSecret };
  }
  const kek = Kek.safeParse(env.MANDAT_KEK);
  return {
    secret,
    baseURL,
    dbUrl,
    social,
    kek: kek.success ? Buffer.from(kek.data, "hex") : null,
    trustedOrigins: [baseURL],
    trustedProxies: trustedProxies(env.MANDAT_TRUSTED_PROXIES),
    ipHeaders: env.VERCEL === "1" ? ["x-vercel-forwarded-for"] : ["x-forwarded-for"],
  };
}

/**
 * D-1050: sign-in works only on the configured address (Better Auth's trusted origin and the OAuth apps' callbacks).
 * Opened from another address of the same deploy (a Vercel deployment URL), /login sends the person to the configured
 * one instead of failing with "not set up"; only `mode=signup` is carried over, never an error code.
 */
export function canonicalLogin(host: string | null, baseURL: string, search: string): string | null {
  if (!host) return null;
  const base = new URL(baseURL);
  if (host.toLowerCase() === base.host.toLowerCase()) return null;
  const signup = new URLSearchParams(search).get("mode") === "signup";
  return `${base.origin}/login${signup ? "?mode=signup" : ""}`;
}
