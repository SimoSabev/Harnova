import "server-only";
import pg from "pg";
import { db } from "../db";
import { createOnlineAuth, provisionProfile, type OnlineAuth } from "./auth";
import { onlineConfig, type OnlineConfig } from "./config";

// D-909: one Better Auth per server process, over its own small pool whose search_path is the schema better_auth
// (its four tables; no user role may read them). Provisioning (auth.users + the personal org) goes over the harness
// pool as the service role. Kept on globalThis: Next bundles Route Handlers and pages separately.
const SLOT = Symbol.for("harnova.online.side");
type Side = { auth: OnlineAuth; config: OnlineConfig };

export function onlineSide(): Side | null {
  const config = onlineConfig();
  if (!config) return null;
  const g = globalThis as { [SLOT]?: Side };
  if (g[SLOT]) return g[SLOT];
  const pool = new pg.Pool({ connectionString: config.dbUrl, max: 5, idleTimeoutMillis: 10_000, options: "-c search_path=better_auth" });
  const auth = createOnlineAuth({
    database: pool,
    secret: config.secret,
    baseURL: config.baseURL,
    github: config.github,
    trustedProxies: config.trustedProxies,
    ipHeaders: config.ipHeaders,
    rateLimitStorage: "database",
    provision: (p) => provisionProfile(db(), p),
  });
  g[SLOT] = { auth, config };
  return g[SLOT];
}

/** Which ways in the sign-in page offers. */
export function onlineMethods(): { github: boolean } {
  return { github: Boolean(onlineConfig()?.github) };
}
