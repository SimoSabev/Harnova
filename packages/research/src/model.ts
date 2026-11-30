import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";
import type { LimitWindow, ResearchRole, RoleAssignment } from "@mandat/contract";
import { MandatError, claudeLimitWindows, subscriptionLimitError } from "@mandat/contract";
import { costUsd, costUsdOpenAi } from "@mandat/llm-proxy";
import type { OpenAiRate } from "@mandat/llm-proxy";
import type { RoleRoute, RouterChannel } from "./router.js";

// E9г (D-404): one interface over every model the person connected. API keys go through llm-proxy with an mdt_ token
// (AGENTS.md rule 2: the key never leaves the proxy); a subscription is the unchanged CLI (`claude -p`, D-295) run by
// the worker in the profile's sandbox; a local model is an OpenAI-compatible endpoint (Ollama, LM Studio, vLLM, llama.cpp).

export interface ModelRequest {
  system: string;
  user: string;
  maxTokens: number;
  /** the answer must be one JSON value */
  json: boolean;
  /** how hard the model thinks (Anthropic output_config.effort); per-page roles use low */
  effort?: "low" | "medium" | "high";
  /** D-808: what the model does while it answers — its thinking so far, or its words so far (whole snapshots) */
  onLive?: (l: { kind: "thinking" | "writing"; text: string }) => void;
}
export interface ModelReply {
  text: string;
  inputTokens: number;
  outputTokens: number;
  usd: number;
}
export interface ModelClient {
  readonly channel: RouterChannel;
  complete(r: ModelRequest, signal?: AbortSignal): Promise<ModelReply>;
}

const TIMEOUT_MS = 120_000;
async function postJson(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<unknown> {
  const t = AbortSignal.timeout(TIMEOUT_MS);
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, t]) : t });
  const text = await res.text();
  // never the body of an error into a message: it may echo the prompt (AGENTS.md rule 5)
  if (!res.ok) throw new MandatError("E_RESEARCH_MODEL", `model endpoint answered ${res.status}`);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new MandatError("E_RESEARCH_MODEL", "model endpoint answered with no JSON");
  }
}
const num = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);
const obj = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {});

/** the official SDK against llm-proxy: the mdt_ token is the "key", the proxy holds the real one (AGENTS.md rule 2).
 * D-808: the SDK's timeout covers the wait for the response's headers only; a streamed answer has them at once */
export function anthropicViaProxy(baseUrl: string, token: string): Anthropic {
  return new Anthropic({ apiKey: token, baseURL: baseUrl, maxRetries: 2, timeout: TIMEOUT_MS });
}

/** D-808: how long a streamed answer may stay silent (no event at all) before it is given up — under Node fetch's own
 * 300 s body timeout, so the cause is ours and clear. A slow local model (≈40 tokens/s) sends an event per token. */
export const STREAM_IDLE_MS = 240_000;
export const STALLED = "model endpoint went silent";

/** Anthropic Messages or OpenAI Responses through llm-proxy; the system prompt is cached (it repeats per page). */
// D-808 (live test 29.11.2026): every Anthropic call streams. Without a stream a slow local model (llama.cpp, ≈40 tokens/s)
// sends its headers only with the whole answer: past the SDK's 120 s the call was cut, retried twice behind the first
// (one slot) and the conversation failed as "unreachable". A stream has its headers at once; a watchdog ends a stream
// with no event for idleMs; the thinking and the words go to onLive as they come.
export function proxyModel(o: { channel: RouterChannel; baseUrl: string; token: string; provider: "anthropic" | "openai"; openaiPrices?: Record<string, OpenAiRate>; client?: Anthropic; idleMs?: number }): ModelClient {
  const anthropic = o.provider === "anthropic" ? (o.client ?? anthropicViaProxy(o.baseUrl, o.token)) : null;
  const idleMs = o.idleMs ?? STREAM_IDLE_MS;
  return {
    channel: o.channel,
    async complete(r, signal) {
      if (anthropic) {
        let msg: Anthropic.Message;
        const quiet = new AbortController();
        let silent = false;
        let idle: ReturnType<typeof setTimeout> | undefined;
        const alive = () => {
          clearTimeout(idle);
          idle = setTimeout(() => {
            silent = true;
            quiet.abort();
          }, idleMs);
        };
        try {
          alive();
          const stream = anthropic.messages.stream(
            {
              model: o.channel.model,
              max_tokens: r.maxTokens,
              system: [{ type: "text", text: r.system, cache_control: { type: "ephemeral" } }],
              messages: [{ role: "user", content: r.user }],
              output_config: { effort: r.effort ?? "medium" },
            },
            // D-810: the SDK's timeout (headers only) must not cut a model still loading or queued behind another call
            // (a local server with one slot): the silence watchdog decides, with its own cause, and is never retried
            { signal: signal ? AbortSignal.any([signal, quiet.signal]) : quiet.signal, timeout: idleMs + 60_000 },
          );
          stream.on("streamEvent", alive);
          const live = r.onLive;
          if (live) {
            stream.on("thinking", (_delta, snapshot) => live({ kind: "thinking", text: snapshot }));
            stream.on("text", (_delta, snapshot) => live({ kind: "writing", text: snapshot }));
          }
          msg = await stream.finalMessage();
        } catch (e) {
          if (silent) throw new MandatError("E_RESEARCH_MODEL", STALLED);
          if (signal?.aborted) throw new MandatError("E_INTERRUPTED", "the call was stopped");
          // the SDK's message may quote the endpoint's body; keep only the status (AGENTS.md rule 5)
          throw new MandatError("E_RESEARCH_MODEL", e instanceof Anthropic.APIError && e.status !== undefined ? `model endpoint answered ${String(e.status)}` : "model endpoint unreachable");
        } finally {
          clearTimeout(idle);
        }
        if (msg.stop_reason === "refusal") throw new MandatError("E_RESEARCH_MODEL", "the model declined");
        const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
        // D-810: all of max_tokens went to thinking (a local model that thinks by default) — its own cause, not garble
        if (msg.stop_reason === "max_tokens" && text.trim() === "") throw new MandatError("E_RESEARCH_MODEL", "the model thought until its token limit");
        const u = msg.usage;
        const usage = { input_tokens: u.input_tokens, output_tokens: u.output_tokens, cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0, cache_read_input_tokens: u.cache_read_input_tokens ?? 0 };
        return { text, inputTokens: usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens, outputTokens: usage.output_tokens, usd: costUsd(o.channel.model, usage) ?? 0 };
      }
      const j = obj(await postJson(`${o.baseUrl}/v1/responses`, { authorization: `Bearer ${o.token}` }, { model: o.channel.model, instructions: r.system, input: r.user, max_output_tokens: r.maxTokens, ...(r.json ? { text: { format: { type: "json_object" } } } : {}) }, signal));
      const text = (Array.isArray(j.output) ? j.output : [])
        .flatMap((it) => (Array.isArray(obj(it).content) ? (obj(it).content as unknown[]) : []))
        .map((c) => (obj(c).type === "output_text" ? String(obj(c).text ?? "") : ""))
        .join("");
      const u = obj(j.usage);
      const usage = { input_tokens: num(u.input_tokens), cached_tokens: num(obj(u.input_tokens_details).cached_tokens), output_tokens: num(u.output_tokens), reasoning_tokens: num(obj(u.output_tokens_details).reasoning_tokens) };
      const rate = o.openaiPrices?.[o.channel.model];
      return { text, inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, usd: rate ? costUsdOpenAi(rate, usage) : 0 };
    },
  };
}

/** an OpenAI-compatible chat endpoint on the person's machine or network; no key, no cost */
export function localModel(o: { channel: RouterChannel; baseUrl: string }): ModelClient {
  return {
    channel: o.channel,
    async complete(r, signal) {
      const j = obj(
        await postJson(
          `${o.baseUrl.replace(/\/+$/, "")}/chat/completions`,
          {},
          { model: o.channel.model, max_tokens: r.maxTokens, temperature: 0.2, messages: [{ role: "system", content: r.system }, { role: "user", content: r.user }], ...(r.json ? { response_format: { type: "json_object" } } : {}) },
          signal,
        ),
      );
      const first = obj(Array.isArray(j.choices) ? j.choices[0] : undefined);
      const u = obj(j.usage);
      return { text: String(obj(first.message).content ?? ""), inputTokens: num(u.prompt_tokens), outputTokens: num(u.completion_tokens), usd: 0 };
    },
  };
}

/** argv of one model call through the unchanged Claude Code CLI: no tools, no MCP, no session on disk; the prompt on stdin.
 * Flags: `claude --help` of 2.1.198 (26.10.2026, D-404). D-591: stream-json (with --verbose, which it needs) carries the
 * subscription's rate_limit_event, which the plain json result does not (checked live with 2.1.302, 24.11.2026). */
// D-780 (live test 27.11.2026): --include-partial-messages streams the answer as it is written (stream_event rows), so a
// silent stream means the account does not answer, not a long answer (2.1.302 has the flag: its binary, read 28.11.2026)
export function cliArgv(model: string, system: string): string[] {
  return ["claude", "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--model", model, "--system-prompt", system];
}

/** the JSON objects of a stream-json answer, one per line; lines that are not JSON are skipped */
function streamRows(out: string): Record<string, unknown>[] {
  return out.split("\n").flatMap((l) => {
    const t = l.trim();
    if (!t.startsWith("{")) return [];
    try {
      return [obj(JSON.parse(t))];
    } catch {
      return [];
    }
  });
}
/** D-780: one stdout line of the CLI's stream — a sign of life, the CLI's own retry of a failed API call (it waits; the
 * model has not answered), or nothing to read. Only the status and a short error token leave, never a message. */
export type CliStreamRow = { kind: "progress" } | { kind: "retry"; status: number | null; error: string | null } | { kind: "none" };
export function cliStreamRow(line: string): CliStreamRow {
  const t = line.trim();
  if (!t.startsWith("{")) return { kind: "none" };
  let o: Record<string, unknown>;
  try {
    o = obj(JSON.parse(t));
  } catch {
    return { kind: "none" };
  }
  if (o.type !== "system" || o.subtype !== "api_retry") return { kind: "progress" };
  const status = typeof o.error_status === "number" && Number.isInteger(o.error_status) ? o.error_status : null;
  const error = typeof o.error === "string" && /^[a-z_]{1,40}$/.test(o.error) ? o.error : null;
  return { kind: "retry", status, error };
}
/** the worker runs argv in the profile's sandbox and returns stdout; D-808: onLine gets each stdout line as it comes */
export type CliExec = (argv: string[], stdin: string, signal?: AbortSignal, onLine?: (line: string) => void) => Promise<string>;

/** D-808: one stream row of the CLI as a piece of the answer — a thinking or a text delta; anything else is null */
export function cliDelta(line: string): { kind: "thinking" | "writing"; text: string } | null {
  const t = line.trim();
  if (!t.startsWith("{")) return null;
  let o: Record<string, unknown>;
  try {
    o = obj(JSON.parse(t));
  } catch {
    return null;
  }
  const e = obj(o.event);
  if (o.type !== "stream_event" || e.type !== "content_block_delta") return null;
  const d = obj(e.delta);
  if (d.type === "thinking_delta" && typeof d.thinking === "string") return { kind: "thinking", text: d.thinking };
  if (d.type === "text_delta" && typeof d.text === "string") return { kind: "writing", text: d.text };
  return null;
}
/** D-647: onWindows gets the subscription's windows (5 h, week, …) as the stream last reported them, never the answer */
export function cliModel(o: { channel: RouterChannel; exec: CliExec; onWindows?: (w: LimitWindow[]) => void }): ModelClient {
  return {
    channel: o.channel,
    async complete(r, signal) {
      const live = r.onLive;
      const so = { thinking: "", writing: "" };
      const onLine = live
        ? (line: string) => {
            const d = cliDelta(line);
            if (!d) return;
            so[d.kind] += d.text;
            live({ kind: d.kind, text: so[d.kind] });
          }
        : undefined;
      const out = await o.exec(cliArgv(o.channel.model, r.system), r.user, signal, onLine);
      const rows = streamRows(out);
      const windows = rows.map((x) => claudeLimitWindows(x)).findLast((w) => w !== null);
      if (windows) o.onWindows?.(windows);
      // D-591: the subscription says it is spent only in its own stream (D-567); the reset goes up, the answer's words never
      const limit = rows.find((x) => x.type === "rate_limit_event" && obj(x.rate_limit_info).status === "rejected");
      if (limit) {
        const at = obj(limit.rate_limit_info).resetsAt;
        throw new MandatError("E_SUBSCRIPTION_LIMIT", subscriptionLimitError(typeof at === "number" && Number.isFinite(at) && at > 0 ? new Date(at * 1000).toISOString() : null));
      }
      const j = rows.findLast((x) => x.type === "result") ?? rows.at(-1);
      if (!j) throw new MandatError("E_RESEARCH_MODEL", "the CLI answered with no JSON");
      if (j.is_error === true) throw new MandatError("E_RESEARCH_MODEL", `the CLI reported an error (${String(j.subtype ?? "error")})`);
      const u = obj(j.usage);
      // a subscription is not billed per call; total_cost_usd is the API price equivalent, shown but not spent
      return { text: String(j.result ?? ""), inputTokens: num(u.input_tokens) + num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens), outputTokens: num(u.output_tokens), usd: 0 };
    },
  };
}

export interface CallRecord {
  role: ResearchRole;
  channel: RouterChannel;
  purpose: string;
  reply: ModelReply | null;
  ms: number;
  /** D-811: why the call failed (failCause), when it did */
  error?: string;
}
/** D-811: why a call failed, in words safe to show and store — our own MandatError's words (a model's body never goes
 * into one, AGENTS.md rule 5); any other error (an SDK's, a library's) may quote a body, so only "an unexpected error" */
export function failCause(e: unknown): string {
  if (!(e instanceof MandatError)) return "an unexpected error";
  const c = e.details?.cause;
  return (typeof c === "string" ? c : e.message).slice(0, 200);
}
/** the models of a run: a role's primary channel, then its fallbacks on an error; every attempt is reported */
export class RoleModels {
  private readonly byRole: Map<ResearchRole, ModelClient[]>;
  constructor(
    routes: readonly RoleRoute[],
    clientOf: (c: RouterChannel) => ModelClient,
    private readonly onCall: (c: CallRecord) => void,
    private readonly now: () => number = Date.now,
  ) {
    const cache = new Map<string, ModelClient>();
    const get = (c: RouterChannel) => cache.get(c.id) ?? (cache.set(c.id, clientOf(c)), cache.get(c.id) as ModelClient);
    this.byRole = new Map(routes.map((r) => [r.role, r.channels.map(get)]));
  }
  assignments(): RoleAssignment[] {
    return [...this.byRole.entries()].flatMap(([role, cs]) => (cs[0] ? [{ role, channel: cs[0].channel.label, channel_kind: cs[0].channel.kind, model: cs[0].channel.model }] : []));
  }
  async text(role: ResearchRole, purpose: string, r: ModelRequest, signal?: AbortSignal): Promise<ModelReply> {
    const clients = this.byRole.get(role) ?? [];
    const why: string[] = [];
    for (const c of clients) {
      const t0 = this.now();
      try {
        const reply = await c.complete(r, signal);
        this.onCall({ role, channel: c.channel, purpose, reply, ms: this.now() - t0 });
        return reply;
      } catch (e) {
        const error = failCause(e);
        this.onCall({ role, channel: c.channel, purpose, reply: null, ms: this.now() - t0, error });
        if (signal?.aborted) throw e;
        why.push(`${c.channel.label.slice(0, 60)}: ${error}`);
      }
    }
    const cause = why.join("; ").slice(0, 400) || "no model is set for this role";
    throw new MandatError("E_RESEARCH_MODELS_DOWN", `no model answered for ${role} (${cause})`, { cause });
  }
  /** a JSON answer checked by `schema`; one repair round on the same model with the parse error, then the next model */
  async json<T>(role: ResearchRole, purpose: string, schema: z.ZodType<T>, r: Omit<ModelRequest, "json">, signal?: AbortSignal): Promise<T> {
    let last = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const user = attempt === 0 ? r.user : `${r.user}\n\nYour previous answer was not valid (${last}). Answer again with JSON only.`;
      const reply = await this.text(role, purpose, { ...r, user, json: true }, signal);
      const parsed = parseJsonLoose(reply.text);
      const ok = parsed === undefined ? null : schema.safeParse(parsed);
      if (ok?.success) return ok.data;
      last = ok ? ok.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : "not JSON";
    }
    throw new MandatError("E_RESEARCH_MODEL_JSON", `${role} gave no valid JSON for ${purpose}`);
  }
}

/** the first JSON object or array in a reply, with or without a ``` fence */
export function parseJsonLoose(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(t) as unknown;
  } catch {
    const start = t.search(/[[{]/);
    if (start < 0) return undefined;
    const open = t[start];
    const close = open === "{" ? "}" : "]";
    const end = t.lastIndexOf(close);
    if (end <= start) return undefined;
    try {
      return JSON.parse(t.slice(start, end + 1)) as unknown;
    } catch {
      return undefined;
    }
  }
}

/** a scripted model for tests and the offline demo: `answer(role/purpose, request)` → text */
export function fakeModel(channel: RouterChannel, answer: (r: ModelRequest) => string | Promise<string>, usdPerCall = 0): ModelClient {
  return {
    channel,
    async complete(r) {
      const text = await answer(r);
      return { text, inputTokens: Math.ceil((r.system.length + r.user.length) / 4), outputTokens: Math.ceil(text.length / 4), usd: usdPerCall };
    },
  };
}
