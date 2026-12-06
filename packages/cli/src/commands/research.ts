import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { ACCOUNT_NOT_RESPONDING, MandatError, PROVIDERS, ResearchRequest, TraceEvent, subscriptionLimitError } from "@mandat/contract";
import type { Connection, ResearchReport, ResearchRequestInput } from "@mandat/contract";
import { ConnectionStore } from "@mandat/llm-proxy";
import { RENDER_SCRIPT, cliStreamRow, demoWorld, dockerRenderer, reportHtml, reportMarkdown, usdText } from "@mandat/research";
import type { Renderer } from "@mandat/research";
import { SEARXNG_NAME, buildProfileArgs, buildRenderArgs, buildSearxngArgs, dockerText, ensureUpstreamNetwork, imageTags, profileVolume, uiImageTag } from "@mandat/sandbox";
import type { DockerRunner } from "@mandat/sandbox";
import { hostResearchEnv, reapStaleResearch, runResearchOnce } from "@mandat/worker";
import type { Db, ResearchDeps } from "@mandat/worker";
import type { Io } from "../output.js";
import { listAccounts } from "./accounts.js";
import type { Account } from "./accounts.js";
import { repoRoot } from "../paths.js";

// E9г (D-409, D-410): research from the terminal and the worker's research loop.

/** D-780 (live test 27.11.2026): no sign of life from the CLI's stream for this long → the account is not answering.
 * With --include-partial-messages a working model streams within seconds (a whole healthy multi-step answer took ~30 s);
 * the CLI's own retries (api_retry rows) are waiting, not life. 90 s is ~3× that healthy answer and stops a hang 3.5 min
 * sooner than the 5-minute whole-call cap. */
export const PRINT_IDLE_MS = 90_000;
// D-810 (audit 30.11.2026): the whole-call cap killed a long answer that was still streaming (a research report); the idle
// check above stops a hang, so the cap is only a backstop now
export const PRINT_TOTAL_MS = 900_000;

/** the cause of a stalled call from the CLI's last retry: a 429 is the subscription's limit, a 5xx the provider, none = unknown */
function stallError(retry: { status: number | null; error: string | null } | null): MandatError {
  if (retry && (retry.status === 429 || retry.error === "rate_limit")) return new MandatError("E_SUBSCRIPTION_LIMIT", subscriptionLimitError(null));
  if (retry && ((retry.status !== null && retry.status >= 500) || retry.error === "overloaded")) return new MandatError("E_RESEARCH_MODEL", `the provider answered ${retry.status ?? 529} while the CLI retried`);
  return new MandatError("E_ACCOUNT_NOT_RESPONDING", ACCOUNT_NOT_RESPONDING);
}

/** D-810 (audit 30.11.2026): a CLI exit with no stream, in words the screen knows — Docker's own codes (125: the daemon or
 * the run failed, 126/127: the command could not run) and 137 (killed: out of memory); anything else keeps its code */
export function exitCause(code: number | null): string {
  if (code === 125 || code === 126 || code === 127) return "docker could not start the container";
  if (code === 137) return "the subscription CLI ran out of memory";
  return `the subscription CLI exited ${String(code)}`;
}

/** one `claude -p` call of a subscription profile in its own container (buildProfileArgs "print", D-410). D-780/D-781: a
 * call with no sign of life for idleMs, past totalMs or stopped by its signal is ended and its container removed by name
 * (killing the docker client alone left the container running ~7 minutes). */
export function profilePrintExec(docker: DockerRunner, o: { idleMs?: number; totalMs?: number } = {}): (profile: string, argv: string[], stdin: string, signal?: AbortSignal, onLine?: (line: string) => void) => Promise<string> {
  const idleMs = o.idleMs ?? PRINT_IDLE_MS;
  const totalMs = o.totalMs ?? PRINT_TOTAL_MS;
  let image: string | null = null;
  return async (profile, argv, stdin, signal, onLine) => {
    if (signal?.aborted) throw new MandatError("E_INTERRUPTED", "the call was stopped");
    image ??= (await imageTags(repoRoot)).sandbox;
    const name = `mandat-print-${randomBytes(8).toString("hex")}`;
    const out: Buffer[] = [];
    let pending = "";
    let retry: { status: number | null; error: string | null } | null = null;
    let stop: "idle" | "total" | "abort" | null = null;
    const end = (why: "idle" | "total" | "abort") => {
      if (stop !== null) return;
      stop = why;
      void dockerText(docker, ["rm", "-f", name], 15_000).catch(() => undefined);
    };
    let idle = setTimeout(() => end("idle"), idleMs);
    const total = setTimeout(() => end("total"), totalMs);
    const onAbort = () => end("abort");
    signal?.addEventListener("abort", onAbort, { once: true });
    const onStdout = (c: Buffer) => {
      out.push(c);
      pending += c.toString("utf8");
      let i: number;
      while ((i = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, i);
        const row = cliStreamRow(line);
        pending = pending.slice(i + 1);
        // D-808: the line goes on as it comes (the model client reads the thinking and the words from it); a failing
        // reader never ends the call
        try {
          onLine?.(line);
        } catch {
          /* the screen misses one piece */
        }
        if (row.kind === "retry") retry = { status: row.status, error: row.error };
        else if (row.kind === "progress") {
          clearTimeout(idle);
          idle = setTimeout(() => end("idle"), idleMs);
        }
      }
    };
    let r: Awaited<ReturnType<DockerRunner["run"]>>;
    try {
      // the runner's own timeout is a backstop only: the container is removed by name first
      r = await docker.run(buildProfileArgs("print", { image, volume: profileVolume("claude", profile), argv, name }), { env: {}, stdin: Readable.from([stdin]), timeoutMs: totalMs + 30_000, onStdout });
      if (r.timedOut) end("total");
    } finally {
      clearTimeout(idle);
      clearTimeout(total);
      signal?.removeEventListener("abort", onAbort);
    }
    // stderr is never read back: it may quote the prompt (AGENTS.md rule 5)
    if (stop === "abort") throw new MandatError("E_INTERRUPTED", "the call was stopped");
    if (stop === "idle") throw stallError(retry);
    if (stop === "total") throw new MandatError("E_RESEARCH_MODEL", "the subscription CLI timed out");
    const text = Buffer.concat(out).toString("utf8");
    // D-591: an exit with a stream that ended (a result or a limit) goes to the model client, which reads the limit from it
    if (r.exitCode !== 0 && !/"type":\s*"(result|rate_limit_event)"/.test(text)) throw new MandatError("E_RESEARCH_MODEL", exitCause(r.exitCode));
    return text;
  };
}

/** the browser tier when the Playwright image is built (`pnpm mandat images build --ui`), else none */
export async function browserRenderer(docker: DockerRunner, runId: string): Promise<Renderer | null> {
  const image = uiImageTag(repoRoot);
  if ((await dockerText(docker, ["image", "inspect", image], 15_000)).exitCode !== 0) return null;
  return dockerRenderer({
    args: () => buildRenderArgs({ image, script: RENDER_SCRIPT, runId: runId.replace(/[^a-z0-9_]/g, "_").slice(0, 48) }),
    run: async (args, stdin, timeoutMs) => {
      const out: Buffer[] = [];
      const r = await docker.run(args, { env: {}, stdin: Readable.from([stdin]), timeoutMs, onStdout: (c) => out.push(c) });
      return { exitCode: r.timedOut ? 124 : r.exitCode, stdout: Buffer.concat(out).toString("utf8") };
    },
  });
}

/** live test 28.11: the subscriptions research can use — the signed-in Claude ones (D-295) */
export function researchAccounts(list: readonly Account[]): string[] {
  return list.filter((a) => a.cli === "claude" && a.loggedIn).map((a) => a.agent);
}

/** D-804: the saved connections to a model on this computer that Claude Code's format reaches (research asks them via the proxy) */
export function researchLocalConnections(list: readonly Connection[]): { id: string; model: string }[] {
  return list.filter((c) => PROVIDERS[c.provider].kind === "local" && PROVIDERS[c.provider].wire === "anthropic").map((c) => ({ id: c.id, model: c.defaultModel }));
}

/** the worker's research side: the proxy on loopback when it runs, subscriptions through Docker */
export function researchDeps(o: { db: Db; io: Io; home: string; docker: DockerRunner; inferencePort: number; adminPort: number; /** D-930: the proxy's host (loopback here, its container online) */ proxyHost?: string; /** D-930: online, the org's own keys */ orgKeys?: (org: string) => Promise<readonly string[]> }): ResearchDeps {
  const proxyHost = o.proxyHost ?? "127.0.0.1";
  const secretPath = path.join(o.home, "proxy", "secret");
  return {
    db: o.db,
    log: (l) => o.io.stderr(`${l}\n`),
    envFor: async (org, req, id) => {
      // the proxy's health says which keys it holds (names only): models and, for research, Exa (D-411)
      const health = existsSync(secretPath) ? await fetch(`http://${proxyHost}:${o.adminPort}/healthz`, { signal: AbortSignal.timeout(1500) }).then(async (r) => (r.ok ? ((await r.json()) as { providers?: unknown }) : null), () => null) : null;
      const search = Array.isArray(health?.providers) ? health.providers.filter((p): p is string => typeof p === "string") : [];
      const renderer = await browserRenderer(o.docker, id).catch(() => null);
      const accounts = researchAccounts(await listAccounts({ docker: o.docker }).catch(() => []));
      const localConnections = researchLocalConnections((() => {
        try {
          return new ConnectionStore(o.home).list();
        } catch {
          return [];
        }
      })());
      return hostResearchEnv({ db: o.db, env: o.io.env, proxy: health ? { url: `http://${proxyHost}:${o.inferencePort}`, secretPath, search } : null, profileExec: profilePrintExec(o.docker), accounts, localConnections, renderer, ...(o.orgKeys ? { orgKeys: o.orgKeys } : {}) }, org, req, id);
    },
  };
}

/** ≤ 2 research runs at a time on this worker (each org is also capped at 2, research.ts) */
export async function researchLoop(d: ResearchDeps, o: { once: boolean; pollMs: number; signal?: AbortSignal; slots?: number }): Promise<void> {
  await reapStaleResearch(d.db).catch(() => []);
  const loop = async () => {
    for (;;) {
      const id = await runResearchOnce(d).catch(() => null);
      if (o.once || o.signal?.aborted) return;
      if (!id) await new Promise((r) => setTimeout(r, o.pollMs));
      if (o.signal?.aborted) return;
    }
  };
  await Promise.all(Array.from({ length: o.slots ?? 2 }, loop));
}

const MARK: Record<TraceEvent["kind"], string> = { run_started: "▶", plan: "◆", model_call: "·", query: "?", results: "≡", fetch: "↓", read: "✎", reflect: "↻", claim: "✓", section: "¶", budget: "$", note: "!", run_finished: "■" };
/** one line of the live trace in the terminal */
export function traceLine(e: TraceEvent): string {
  const lane = (e.lane ?? "").padEnd(3);
  const body = (() => {
    switch (e.kind) {
      case "run_started": return `${e.depth} · ${e.goal} · ${e.routing.map((r) => `${r.role}=${r.model}`).join(" ")}`;
      case "plan": return `${e.strategy} — ${e.lanes.map((l) => `${l.id} ${l.title}`).join(" | ")}`;
      case "model_call": return `${e.role} ${e.model} ${e.purpose} ${e.input_tokens}+${e.output_tokens} tok ${usdText(e.usd)}${e.ok ? "" : " FAILED"}`;
      case "query": return `${e.provider}: ${e.query}`;
      case "results": return `${e.provider}: ${e.hits} hits (${e.new_hits} new)`;
      case "fetch": return `${e.tier} ${e.status} ${e.domain}`;
      case "read": return `${e.quotes} quotes${e.rejected ? ` (${e.rejected} rejected)` : ""} ${e.note}`;
      case "reflect": return `${e.done ? "done" : "more"}: ${e.reason}`;
      case "claim": return `${e.verdict}: ${e.text}`;
      case "section": return e.title;
      case "budget": return `${usdText(e.spent_usd)} / ${usdText(e.cap_usd)} · ${e.pages} pages · ${e.queries} queries`;
      case "note": return e.text;
      case "run_finished": return `${e.status}${e.partial ? ` (${e.partial})` : ""} · ${e.stats.pages_read} pages · ${e.stats.claims} claims · ${usdText(e.stats.usd)}`;
    }
  })();
  return `${e.at.slice(11, 19)} ${lane} ${MARK[e.kind]} ${body}`.slice(0, 220);
}

function writeReport(io: Io, r: ResearchReport, out: string | undefined, format: "html" | "md" | "json"): void {
  const text = format === "html" ? reportHtml(r) : format === "md" ? reportMarkdown(r) : JSON.stringify(r, null, 2);
  if (out) {
    writeFileSync(out, text);
    io.stdout(`${out}\n`);
  } else io.stdout(`${text}\n`);
}

/** `mandat research demo`: the recorded world, no key, no network — the trace and a report */
export async function researchDemo(io: Io, o: { out?: string; format: "html" | "md" | "json"; question?: string }): Promise<number> {
  const w = demoWorld({ delayMs: 40, emit: (e) => io.stderr(`${traceLine(e)}\n`), ...(o.question ? { req: { question: o.question } } : {}) });
  writeReport(io, await w.run(), o.out, o.format);
  return 0;
}

/** `mandat research ask`: queue in the local database, follow the trace, write the report */
export async function researchAsk(io: Io, o: { db: Pick<Db, "query">; org: string; request: ResearchRequestInput; out?: string; format: "html" | "md" | "json"; pollMs?: number; timeoutMs?: number }): Promise<number> {
  const req = ResearchRequest.safeParse(o.request);
  if (!req.success) throw new MandatError("E_USAGE", "invalid research request");
  const id = `q_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await o.db.query("insert into public.research_questions (id, org_id, question, request, depth, goal, requested_by) values ($1, $2::uuid, $3, $4::jsonb, $5, $6, 'human')", [id, o.org, req.data.question, JSON.stringify(req.data), req.data.depth, req.data.goal]);
  io.stderr(`${id} queued; the worker runs it (pnpm local or mandat worker)\n`);
  let seq = -1;
  const end = Date.now() + (o.timeoutMs ?? 60 * 60_000);
  for (;;) {
    const ev = await o.db.query<{ seq: number; at: string; lane: string | null; kind: string; data: Record<string, unknown> }>("select seq, to_char(at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') as at, lane, kind, data from public.research_events where question_id = $1 and seq > $2 order by seq", [id, seq]);
    for (const r of ev.rows) {
      seq = r.seq;
      const e = TraceEvent.safeParse({ ...r.data, seq: r.seq, at: r.at, lane: r.lane, kind: r.kind });
      if (e.success) io.stderr(`${traceLine(e.data)}\n`);
    }
    const q = (await o.db.query<{ status: string; report: unknown; error: string | null }>("select status, report, error from public.research_questions where id = $1", [id])).rows[0];
    if (q && ["done", "partial", "stopped"].includes(q.status) && q.report) {
      writeReport(io, q.report as ResearchReport, o.out, o.format);
      return q.status === "done" ? 0 : 1;
    }
    if (q?.status === "failed") {
      io.stderr(`failed: ${q.error ?? "?"}\n`);
      return 3;
    }
    if (Date.now() > end) return 3;
    await new Promise((r) => setTimeout(r, o.pollMs ?? 700));
  }
}

/** `mandat research engine start|stop|status`: Mandat's own metasearch (SearXNG on 127.0.0.1, D-407) */
export async function researchEngine(io: Io, docker: DockerRunner, action: "start" | "stop" | "status", o: { port?: number; health?: (url: string) => Promise<boolean>; /** live test 28.11: the harness home; the settings are mounted from a copy there */ home?: string } = {}): Promise<number> {
  const port = o.port ?? 8888;
  const health = o.health ?? (async (url: string) => fetch(url, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false));
  const state = (await dockerText(docker, ["inspect", "-f", "{{.State.Running}}", SEARXNG_NAME])).stdout.trim();
  if (action === "stop") {
    if (state !== "") await dockerText(docker, ["rm", "-f", SEARXNG_NAME], 60_000);
    io.stdout("stopped\n");
    return 0;
  }
  if (action === "status") {
    const ok = state === "true" && (await health(`http://127.0.0.1:${port}/healthz`));
    io.stdout(state === "" ? "not running\n" : ok ? `running, healthz ok (127.0.0.1:${port})\n` : "running, not healthy yet\n");
    return state === "true" ? 0 : 1;
  }
  if (state === "true") {
    io.stdout(`already running (127.0.0.1:${port})\n`);
    return 0;
  }
  if (state !== "") await dockerText(docker, ["rm", "-f", SEARXNG_NAME], 60_000);
  await ensureUpstreamNetwork(docker);
  // live test 28.11: Docker Desktop shares /Users but not /Applications, where the installed app keeps the settings
  const bundled = path.join(repoRoot, "docker", "searxng", "settings.yml");
  const settings = o.home ? path.join(o.home, "searxng", "settings.yml") : bundled;
  if (o.home) {
    mkdirSync(path.dirname(settings), { recursive: true });
    copyFileSync(bundled, settings);
  }
  const r = await docker.run(buildSearxngArgs({ settings, port }), { env: { SEARXNG_SECRET: randomBytes(24).toString("hex") }, stdin: "closed", timeoutMs: 300_000 });
  if (r.exitCode !== 0) {
    io.stderr("cannot start SearXNG (is Docker running? the first start pulls the image)\n");
    return 3;
  }
  for (let i = 0; i < 60; i++) {
    if (await health(`http://127.0.0.1:${port}/healthz`)) {
      io.stdout(`started, healthz ok (127.0.0.1:${port}); the worker uses it for research\n`);
      return 0;
    }
    await new Promise((x) => setTimeout(x, 1000));
  }
  io.stderr("SearXNG started but did not answer within 60 s\n");
  return 3;
}
