import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { RUNNER_RESULT_MAX_BYTES, RunnerClaimBody, RunnerFailBody, RunnerHeartbeatBody, RunnerRegisterBody, RunnerRunClaimBody, RunnerRunEventsBody, RunnerRunFailedBody, RunnerRunResultBody, RunnerTokenBody, runnerRoute, runnerRunRoute, sha256Tag } from "@mandat/contract";
import type { RunnerJwtClaims, RunnerKind, RunnerRunRoute } from "@mandat/contract";
import type { SqlClient } from "@mandat/ledger";
import { MAX_ATTEMPTS } from "./outbox.js";
import { mintRunnerJwt, verifyRunnerJwt } from "./runner-jwt.js";

export { runnerJwtSecret } from "./runner-jwt.js"; // the web reads the same key (D-1052)

// E10 hosted (v5 т. 6.1, D-701/D-702): POST /api/runner/* on the hosted worker. The database work is in the private.runner_*
// functions (supabase/migrations/20261126000700_hosted_runners.sql); here: zod at the edge, the JWT, rate limits.
// Nothing secret is logged or echoed: tokens, secrets and bodies never reach a log line.

export interface RunnerApiDeps {
  /** the hosted worker's own connection (service role / owner): it calls private.runner_* */
  db: SqlClient;
  jwtKey: Buffer;
  now?: () => number;
  /** registrations and token requests per client address and minute (default 10 and 60) */
  registerPerMinute?: number;
  tokenPerMinute?: number;
  log?: (line: string) => void;
}

const MAX_BODY = 64 * 1024;
// D-1024: a run's result (the verdict and a few files, ≤ RUNNER_RESULT_MAX_BYTES decoded) and its event batches
const MAX_RUN_BODY = 6 * 1024 * 1024;

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

/** one request, whatever carries it: a Node server (the hosted worker) or a Web Request (the web, D-1052) */
interface Exchange {
  method: string;
  url: string;
  authorization: string;
  addr: string;
  /** the body, refused with 413 above max bytes */
  body(max: number): Promise<Buffer>;
  send(status: number, type: string, body: string | Buffer): void;
}

async function readJson(x: Exchange, max: number = MAX_BODY): Promise<unknown> {
  const text = (await x.body(max)).toString("utf8");
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "bad_json");
  }
}

function parse<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false } }, v: unknown): T {
  const r = schema.safeParse(v);
  if (!r.success) throw new HttpError(400, "bad_request");
  return r.data;
}

/** a fixed window per key; the map forgets windows older than a minute */
function limiter(perMinute: number, now: () => number): (key: string) => boolean {
  const seen = new Map<string, { start: number; n: number }>();
  return (key) => {
    const t = now();
    for (const [k, v] of seen) if (t - v.start >= 60_000) seen.delete(k);
    const w = seen.get(key) ?? { start: t, n: 0 };
    w.n++;
    seen.set(key, w);
    return w.n <= perMinute;
  };
}

const pgCode = (e: unknown): string | undefined => (typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : undefined);

function runnerHandler(d: RunnerApiDeps): (x: Exchange) => Promise<boolean> {
  const now = d.now ?? (() => Date.now());
  const regLimit = limiter(d.registerPerMinute ?? 10, now);
  const tokLimit = limiter(d.tokenPerMinute ?? 60, now);
  const send = (x: Exchange, status: number, body: unknown) => x.send(status, "application/json; charset=utf-8", JSON.stringify(body));
  const authed = async (x: Exchange): Promise<RunnerJwtClaims & { kinds: RunnerKind[] }> => {
    const m = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(x.authorization);
    const claims = m?.[1] ? verifyRunnerJwt(d.jwtKey, m[1], Math.floor(now() / 1000)) : null;
    if (!claims) throw new HttpError(401, "unauthorized");
    // the DB decides: a revoked (or deleted) runner is refused at once, whatever its token says
    const live = (await d.db.query<{ org_id: string; kinds: RunnerKind[] }>("select org_id::text as org_id, kinds from private.runner_seen($1::uuid)", [claims.sub])).rows[0];
    if (!live || live.org_id !== claims.org) throw new HttpError(401, "unauthorized");
    return { ...claims, kinds: live.kinds };
  };
  // D-1024: the runs of tasks; only a runner of kind task; every call names a run it holds (else 409)
  const runs = async (x: Exchange, r: RunnerRunRoute, c: RunnerJwtClaims): Promise<void> => {
    if (!c.kinds.includes("task")) throw new HttpError(403, "not_a_task_runner");
    if (r.kind === "run_claim") {
      const b = parse(RunnerRunClaimBody, await readJson(x));
      const rows = (await d.db.query<{ run_id: string; task_id: string; attempt: number; agent: string; input: { contract?: unknown; options?: unknown }; bundle_sha256: string }>(
        "select run_id::text as run_id, task_id, attempt, agent, input, bundle_sha256 from private.runner_run_claim($1::uuid, $2)", [c.sub, b.limit])).rows;
      if (rows.length > 0) d.log?.(`[runner] ${c.sub} took ${rows.map((t) => t.task_id).join(", ")}`);
      send(x, 200, { runs: rows.map((t) => ({ run_id: t.run_id, task_id: t.task_id, attempt: t.attempt, agent: t.agent, contract: t.input.contract ?? {}, options: t.input.options ?? {}, bundle_sha256: t.bundle_sha256 })) });
      return;
    }
    if (r.kind === "run_bundle") {
      const b = (await d.db.query<{ b: Buffer | Uint8Array | null }>("select private.runner_run_bundle($1::uuid, $2::uuid) as b", [c.sub, r.id])).rows[0]?.b;
      if (!b) throw new HttpError(409, "run_lost");
      x.send(200, "application/octet-stream", Buffer.from(b));
      return;
    }
    if (r.kind === "run_beat") {
      const cancel = (await d.db.query<{ cancel: boolean | null }>("select private.runner_run_beat($1::uuid, $2::uuid) as cancel", [c.sub, r.id])).rows[0]?.cancel;
      if (cancel === null || cancel === undefined) throw new HttpError(409, "run_lost");
      send(x, 200, { cancel });
      return;
    }
    if (r.kind === "run_events") {
      const b = parse(RunnerRunEventsBody, await readJson(x, MAX_RUN_BODY));
      const ok = (await d.db.query<{ ok: boolean }>("select private.runner_run_events_add($1::uuid, $2::uuid, $3::jsonb, $4) as ok", [c.sub, r.id, JSON.stringify(b.events), b.usd ?? null])).rows[0]?.ok === true;
      if (!ok) throw new HttpError(409, "run_lost");
      send(x, 200, { ok: true });
      return;
    }
    if (r.kind === "run_result") {
      const b = parse(RunnerRunResultBody, await readJson(x, MAX_RUN_BODY));
      const bytes = b.files.reduce((n, f) => n + Buffer.byteLength(f.data, "base64"), 0);
      if (bytes > RUNNER_RESULT_MAX_BYTES) throw new HttpError(413, "too_large");
      const ok = (await d.db.query<{ ok: boolean }>("select private.runner_run_finish($1::uuid, $2::uuid, true, $3::jsonb, $4::jsonb, null) as ok", [c.sub, r.id, JSON.stringify(b.output), JSON.stringify(b.files)])).rows[0]?.ok === true;
      if (!ok) throw new HttpError(409, "run_lost");
      d.log?.(`[runner] ${c.sub} finished run ${r.id}`);
      send(x, 200, { ok: true });
      return;
    }
    const error = parse(RunnerRunFailedBody, await readJson(x)).error;
    const ok = (await d.db.query<{ ok: boolean }>("select private.runner_run_finish($1::uuid, $2::uuid, false, null, null, $3) as ok", [c.sub, r.id, error])).rows[0]?.ok === true;
    if (!ok) throw new HttpError(409, "run_lost");
    send(x, 200, { ok: true });
  };
  return async (x) => {
    const url = x.url;
    if (!url.startsWith("/api/runner/")) return false;
    const route = runnerRoute(x.method, url);
    const runRoute = route ? null : runnerRunRoute(x.method, url);
    try {
      if (runRoute) {
        await runs(x, runRoute, await authed(x));
        return true;
      }
      if (!route) throw new HttpError(404, "not_found");
      const addr = x.addr;
      if (route.kind === "register") {
        if (!regLimit(addr)) throw new HttpError(429, "rate_limited");
        const b = parse(RunnerRegisterBody, await readJson(x));
        const secret = `mrs_${randomBytes(32).toString("hex")}`;
        try {
          const r = (await d.db.query<{ runner_id: string; org_id: string }>("select runner_id::text as runner_id, org_id::text as org_id from private.runner_register($1, $2::text[], $3)", [sha256Tag(b.token), b.kinds, sha256Tag(secret)])).rows[0];
          if (!r) throw new HttpError(401, "invalid_registration");
          d.log?.(`[runner] registered ${r.runner_id} for org ${r.org_id}`);
          send(x, 201, { runner_id: r.runner_id, secret, org_id: r.org_id });
        } catch (e) {
          if (pgCode(e) === "28000") throw new HttpError(401, "invalid_registration");
          throw e;
        }
        return true;
      }
      if (route.kind === "token") {
        if (!tokLimit(addr)) throw new HttpError(429, "rate_limited");
        const b = parse(RunnerTokenBody, await readJson(x));
        const live = (await d.db.query<{ org_id: string; kinds: RunnerKind[] }>("select org_id::text as org_id, kinds from private.runner_seen($1::uuid, $2)", [b.runner_id, sha256Tag(b.secret)])).rows[0];
        if (!live) throw new HttpError(401, "unauthorized");
        const { token, claims } = mintRunnerJwt(d.jwtKey, { runner: b.runner_id, org: live.org_id, kinds: live.kinds }, Math.floor(now() / 1000));
        send(x, 200, { token, expires_at: new Date(claims.exp * 1000).toISOString() });
        return true;
      }
      const c = await authed(x);
      if (route.kind === "heartbeat") {
        // D-1023: a computer of kind task says what it can run; names and status only (the schema refuses anything else)
        const b = parse(RunnerHeartbeatBody, await readJson(x));
        if (b.caps) {
          if (!c.kinds.includes("task")) throw new HttpError(403, "not_a_task_runner");
          await d.db.query("select private.runner_heartbeat($1::uuid, $2::jsonb, $3::text[])", [c.sub, JSON.stringify(b.caps), b.caps.agents.filter((a) => a.status === "ready").map((a) => a.ref)]);
        }
        send(x, 200, { runner_id: c.sub, org_id: c.org, kinds: c.kinds });
        return true;
      }
      if (route.kind === "claim") {
        const b = parse(RunnerClaimBody, await readJson(x));
        const rows = (await d.db.query<{ id: string | number; kind: string; idempotency_key: string; payload: Record<string, unknown>; attempts: number; lease_until: Date | string }>("select * from private.runner_outbox_claim($1::uuid, $2, 60)", [c.sub, b.limit])).rows;
        send(x, 200, { rows: rows.map((r) => ({ id: Number(r.id), kind: r.kind, idempotency_key: r.idempotency_key, payload: r.payload, attempts: r.attempts, lease_until: new Date(r.lease_until).toISOString() })) });
        return true;
      }
      if (route.kind === "extend") {
        const r = (await d.db.query<{ u: Date | string | null }>("select private.runner_outbox_extend($1::uuid, $2, 60) as u", [c.sub, route.id])).rows[0];
        if (!r?.u) throw new HttpError(409, "lease_lost");
        send(x, 200, { lease_until: new Date(r.u).toISOString() });
        return true;
      }
      const error = route.kind === "failed" ? parse(RunnerFailBody, await readJson(x)).error : null;
      const ok = (await d.db.query<{ ok: boolean }>("select private.runner_outbox_finish($1::uuid, $2, $3, $4, $5) as ok", [c.sub, route.id, route.kind === "done", error, MAX_ATTEMPTS])).rows[0]?.ok === true;
      if (!ok) throw new HttpError(409, "lease_lost");
      send(x, 200, { ok: true });
      return true;
    } catch (e) {
      if (e instanceof HttpError) send(x, e.status, { error: e.code });
      else {
        d.log?.(`[runner] ${route?.kind ?? runRoute?.kind ?? "?"}: internal error`);
        send(x, 500, { error: "internal" });
      }
      return true;
    }
  };
}

const NO_STORE = { "cache-control": "no-store" };

/** The hosted worker's Node server. Returns true when it answered the request (an /api/runner/* path), false to let the next handler try. */
export function runnerApi(d: RunnerApiDeps): (req: IncomingMessage, res: ServerResponse) => Promise<boolean> {
  const h = runnerHandler(d);
  return (req, res) =>
    h({
      method: req.method ?? "",
      url: req.url ?? "",
      authorization: String(req.headers.authorization ?? ""),
      addr: req.socket.remoteAddress ?? "?",
      body: async (max) => {
        const chunks: Buffer[] = [];
        let n = 0;
        for await (const c of req) {
          n += (c as Buffer).length;
          if (n > max) throw new HttpError(413, "too_large");
          chunks.push(c as Buffer);
        }
        return Buffer.concat(chunks);
      },
      send: (status, type, body) => {
        res.writeHead(status, { "content-type": type, ...NO_STORE });
        res.end(body);
      },
    });
}

/** D-1052: the same protocol for a Web Request (the web's route on Vercel); addr is the client's address as the host
 *  reports it. null when the path is not /api/runner/*. */
export function runnerFetch(d: RunnerApiDeps): (req: Request, addr: string) => Promise<Response | null> {
  const h = runnerHandler(d);
  return async (req, addr) => {
    const u = new URL(req.url);
    let out: Response | null = null;
    const answered = await h({
      method: req.method,
      url: u.pathname + u.search,
      authorization: req.headers.get("authorization") ?? "",
      addr,
      body: async (max) => {
        if (Number(req.headers.get("content-length") ?? 0) > max) throw new HttpError(413, "too_large");
        const chunks: Uint8Array[] = [];
        let n = 0;
        if (req.body) for await (const c of req.body) {
          n += c.length;
          if (n > max) throw new HttpError(413, "too_large");
          chunks.push(c);
        }
        return Buffer.concat(chunks);
      },
      send: (status, type, body) => {
        out = new Response(typeof body === "string" ? body : new Uint8Array(body), { status, headers: { "content-type": type, ...NO_STORE } });
      },
    });
    return answered ? out : null;
  };
}
