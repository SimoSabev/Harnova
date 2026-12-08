import "server-only";
import pg from "pg";
import { pgConnection } from "@mandat/worker/db-tls";
import { db } from "../db";
import { createOnlineAuth, provisionProfile, type OnlineAuth } from "./auth";
import { SOCIALS, onlineConfig, type OnlineConfig, type Social } from "./config";

// D-920: one Better Auth per server process, over its own small pool whose search_path starts with better_auth
// (its four tables; no user role may read them). Provisioning (auth.users + the personal org) goes over the harness
// pool as the service role. Kept on globalThis: Next bundles Route Handlers and pages separately.
const SLOT = Symbol.for("harnova.online.side");
type Side = { auth: OnlineAuth; config: OnlineConfig };

export function onlineSide(): Side | null {
  const config = onlineConfig();
  if (!config) return null;
  const g = globalThis as { [SLOT]?: Side };
  if (g[SLOT]) return g[SLOT];
  // D-934: search_path=better_auth comes from mandat_web's own role setting (a pooler may drop connection options); on
  // Vercel each copy keeps a smaller pool, since many copies share the database's connections; D-1048: a Supabase address
  // is checked against Supabase's roots
  const pool = new pg.Pool({ ...pgConnection(config.dbUrl), max: process.env.VERCEL === "1" ? 2 : 5, idleTimeoutMillis: 10_000 });
  const auth = createOnlineAuth({
    database: pool,
    secret: config.secret,
    baseURL: config.baseURL,
    social: config.social,
    trustedProxies: config.trustedProxies,
    ipHeaders: config.ipHeaders,
    rateLimitStorage: "database",
    provision: (p) => provisionProfile(db(), p),
  });
  g[SLOT] = { auth, config };
  return g[SLOT];
}

/** Which ways in the sign-in page offers. */
export function onlineMethods(): { social: Social[] } {
  const c = onlineConfig();
  return { social: c ? SOCIALS.filter((p) => c.social[p]) : [] };
}
