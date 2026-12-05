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
  /** D-911: MANDAT_HOME, the folder the web shares with the worker (project mirrors); null = projects cannot be added */
  home: string | null;
  trustedOrigins: string[];
}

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
    home: env.MANDAT_HOME?.startsWith("/") ? env.MANDAT_HOME : null,
    trustedOrigins: [baseURL],
  };
}
