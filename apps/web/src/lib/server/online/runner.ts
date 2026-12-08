import { readFileSync } from "node:fs";
import { runnerFetch, runnerJwtSecret } from "@mandat/worker/runner-api";
import { asService, type Db } from "../sql";
import { onlineConfig } from "./config";

// D-1052: the web answers /api/runner/* itself, so a connected computer (`mandat runner connect --url <the site>`)
// reaches Harnova online on Vercel too; the VPS still listens on nothing. Same handler as the hosted worker
// (apps/worker/src/online/runner-api.ts); every query is its own short transaction as service_role (the web's
// mandat_web may assume it, as its actions do). Nothing here logs a token, a secret or a body.

type Env = Record<string, string | undefined>;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

/** the first hop of the first header the host sets (x-vercel-forwarded-for on Vercel; X-Forwarded-For behind Caddy) */
export function clientAddr(h: Headers, names: readonly string[]): string {
  for (const n of names) {
    const v = h.get(n)?.split(",")[0]?.trim();
    if (v) return v;
  }
  return "?";
}

export function onlineRunner(env: Env, db: Db): (req: Request) => Promise<Response> {
  const cfg = onlineConfig(env);
  if (!cfg) return async () => json(404, { error: "not_found" });
  const key = runnerJwtSecret(env, (p) => readFileSync(p, "utf8"));
  if (!key) return async () => json(503, { error: "runner_off" });
  const h = runnerFetch({ db: { query: (text, params) => asService(db, (sql) => sql.query(text, params)) }, jwtKey: key, log: (line) => console.info(line) });
  return async (req) => (await h(req, clientAddr(req.headers, cfg.ipHeaders))) ?? json(404, { error: "not_found" });
}
