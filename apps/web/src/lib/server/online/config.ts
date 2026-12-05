import { isIP } from "node:net";
import { z } from "zod";

// D-909: the online web (hosted, many people, sign-in by Better Auth) is on only with MANDAT_ONLINE=1 and a complete
// env; names in .env.example, values never in the repo. The local owner (`pnpm local`, the desktop, D-368) always wins,
// so a stray variable never turns the desktop into a web that asks for a password.
type Env = Record<string, string | undefined>;

export interface OAuthPair { clientId: string; clientSecret: string }
export interface OnlineConfig {
  secret: string;
  baseURL: string;
  dbUrl: string;
  github: OAuthPair | null;
  /** the key-encryption key for the profiles' API keys (private.api_keys, D-313); null = keys cannot be saved */
  kek: Buffer | null;
  trustedOrigins: string[];
  /** D-917: proxies in front of Caddy (a CDN) whose X-Forwarded-For hops are skipped; empty = only one address is believed */
  trustedProxies: string[];
  /**
   * D-923: the header the sign-in limit takes the client's address from. On Vercel (VERCEL=1, a system variable)
   * x-vercel-forwarded-for, which Vercel sets itself; elsewhere X-Forwarded-For as Caddy sends it (D-917).
   */
  ipHeaders: string[];
}

/** D-917: an IP or IP/prefix; anything else (a name, a bad prefix) is dropped, so a typo trusts nothing rather than all. */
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
  const id = env.MANDAT_AUTH_GITHUB_ID;
  const gh = env.MANDAT_AUTH_GITHUB_SECRET;
  const kek = Kek.safeParse(env.MANDAT_KEK);
  return {
    secret,
    baseURL,
    dbUrl,
    github: id && gh ? { clientId: id, clientSecret: gh } : null,
    kek: kek.success ? Buffer.from(kek.data, "hex") : null,
    trustedOrigins: [baseURL],
    trustedProxies: trustedProxies(env.MANDAT_TRUSTED_PROXIES),
    ipHeaders: env.VERCEL === "1" ? ["x-vercel-forwarded-for"] : ["x-forwarded-for"],
  };
}
