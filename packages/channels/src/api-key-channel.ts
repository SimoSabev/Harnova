import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { AgentCli, MandatError, sha256Tag } from "@mandat/contract";
import type { ChannelRef, GateRoute } from "@mandat/contract";
import { ALLOWED_MODELS, adminBearer, mintTaskToken } from "@mandat/llm-proxy";
import type { TaskUsage } from "@mandat/llm-proxy";
import type { Channel } from "./channel.js";
import { profileChannel } from "./profile-channel.js";

export const API_KEY_ROUTES: readonly GateRoute[] = [
  { id: "llm-messages", method: "POST", match: { kind: "exact", path: "/v1/messages" }, upstream: "llm_proxy" },
  { id: "llm-count", method: "POST", match: { kind: "exact", path: "/v1/messages/count_tokens" }, upstream: "llm_proxy" },
  { id: "hello", method: "HEAD", match: { kind: "exact", path: "/api/hello" }, upstream: "local_ok" },
];

/** E3в: the Responses API route of an openai channel (Codex); websocket upgrades are refused by the gate and the proxy. */
export const OPENAI_KEY_ROUTES: readonly GateRoute[] = [
  { id: "llm-responses", method: "POST", match: { kind: "exact", path: "/v1/responses" }, upstream: "llm_proxy" },
  { id: "hello", method: "HEAD", match: { kind: "exact", path: "/api/hello" }, upstream: "local_ok" },
];

/** D-424: Gemini CLI's API methods (generateContent, streamGenerateContent, countTokens) under one prefix; the proxy
 * accepts only those three and the model of the token's upstream. */
export const GEMINI_KEY_ROUTES: readonly GateRoute[] = [
  { id: "llm-gemini", method: "POST", match: { kind: "prefix", path: "/v1beta/models/" }, upstream: "llm_proxy" },
  { id: "hello", method: "HEAD", match: { kind: "exact", path: "/api/hello" }, upstream: "local_ok" },
];

/** D-914: the org (online profile) a run pays for, and how to read its own keys (unsealed by the worker, memory only) */
export interface OrgKeys {
  id: string;
  keys: () => Promise<{ anthropic: string | null; openai: string | null }>;
}

/** D-811: an admin call is a local loopback request; 10 s is far above a healthy proxy */
export const ADMIN_MS = 10_000;

/** D-811: an admin call to a proxy that stopped answering ends with its cause, not a hung run at its end */
async function adminFetch(raw: typeof fetch, adminMs: number, url: URL, init: RequestInit, what: string): Promise<Response> {
  try {
    return await raw(url, { ...init, signal: AbortSignal.timeout(adminMs) });
  } catch (e) {
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) throw new MandatError("E_PROXY_DOWN", `${what}: the proxy did not answer in ${Math.round(adminMs / 1000)} s`);
    throw new MandatError("E_PROXY_DOWN", `${what}: the proxy is not reachable`);
  }
}

/**
 * D-914, D-919: the proxy in org mode holds each org's own keys in memory; the worker hands them over (admin port, admin
 * bearer) before anything of the org is asked — a run, a research question, a conversation. Returns the providers the org
 * holds (names only). The keys never come back and never reach an agent.
 */
export async function pushOrgKeys(o: { proxyAdminUrl: string; secretPath: string; org: OrgKeys; fetchImpl?: typeof fetch; adminMs?: number }): Promise<string[]> {
  const k = await o.org.keys();
  const keys = Object.fromEntries(Object.entries(k).filter((x): x is [string, string] => typeof x[1] === "string" && x[1] !== ""));
  const res = await adminFetch(o.fetchImpl ?? fetch, o.adminMs ?? ADMIN_MS, new URL("/admin/org-keys", o.proxyAdminUrl), {
    method: "POST",
    headers: { authorization: `Bearer ${adminBearer(readFileSync(o.secretPath))}`, "content-type": "application/json" },
    body: JSON.stringify({ org: o.org.id, keys }),
  }, "org keys");
  if (res.status !== 204) throw new MandatError("E_PROXY_DOWN", `org keys failed: HTTP ${res.status}`);
  return Object.keys(keys).sort();
}

export function apiKeyChannel(o: {
  label: string;
  model: string;
  provider?: "anthropic" | "openai" | "gemini";
  /** D-392: the saved connection (proxy upstream) the tokens of this channel are for */
  upstream?: string;
  kind?: "api_key" | "local";
  proxyAdminUrl: string;
  secretPath: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** D-811: how long an admin call (revoke, usage) waits for the proxy */
  adminMs?: number;
  /** D-914: the org mode of the proxy — the org's own keys go to the proxy, the token names the org */
  org?: OrgKeys;
}): Channel {
  const raw = o.fetchImpl ?? fetch;
  const adminMs = o.adminMs ?? ADMIN_MS;
  const f = (url: URL, init: RequestInit, what: string): Promise<Response> => adminFetch(raw, adminMs, url, init, what);
  const secret = (): Buffer => readFileSync(o.secretPath);
  const auth = (): Record<string, string> => ({ authorization: `Bearer ${adminBearer(secret())}` });
  const provider = o.provider ?? "anthropic";
  return {
    label: o.label,
    kind: o.kind ?? "api_key",
    provider,
    model: o.model,
    async issueTaskCredential(r) {
      // D-914: the proxy holds the org's keys in memory; the agent still gets only its mdt_ token
      if (o.org) await pushOrgKeys({ proxyAdminUrl: o.proxyAdminUrl, secretPath: o.secretPath, org: o.org, fetchImpl: raw, adminMs });
      const now = (o.now ?? (() => new Date()))();
      const e = Math.floor(now.getTime() / 1000) + r.ttlMin * 60;
      const token = mintTaskToken(secret(), { t: r.taskId, r: r.runId, a: 1, e, b: r.budgetUsd, n: randomBytes(8).toString("hex"), ...(provider !== "anthropic" ? { p: provider } : {}), ...(o.upstream !== undefined ? { u: o.upstream } : {}), ...(o.org ? { o: o.org.id } : {}) });
      return { token, tokenHash: sha256Tag(token), expiresAt: new Date(e * 1000).toISOString() };
    },
    async revokeTaskCredential(runId) {
      const res = await f(new URL("/admin/revoke", o.proxyAdminUrl), {
        method: "POST",
        headers: { ...auth(), "content-type": "application/json" },
        body: JSON.stringify({ run_id: runId }),
      }, "revoke");
      if (res.status !== 204) throw new MandatError("E_PROXY_DOWN", `revoke failed: HTTP ${res.status}`);
    },
    async usage(runId) {
      const res = await f(new URL(`/admin/usage?run_id=${encodeURIComponent(runId)}`, o.proxyAdminUrl), { headers: auth() }, "usage");
      if (res.status !== 200) throw new MandatError("E_PROXY_DOWN", `usage failed: HTTP ${res.status}`);
      return (await res.json()) as TaskUsage;
    },
    sandboxEnv(c) {
      if (provider === "gemini") return { GEMINI_API_KEY: c.token, GOOGLE_GEMINI_BASE_URL: "http://egress-gate" };
      return provider === "openai" ? { OPENAI_API_KEY: c.token } : { ANTHROPIC_BASE_URL: "http://egress-gate", ANTHROPIC_API_KEY: c.token };
    },
    gateRoutes() {
      return (provider === "openai" ? OPENAI_KEY_ROUTES : provider === "gemini" ? GEMINI_KEY_ROUTES : API_KEY_ROUTES).map((r) => ({ ...r, match: { ...r.match } }));
    },
  };
}

/** E0: api_key; D-295/D-392: profiles and saved connections; D-422: local-<label>. Anything else → E_CHANNEL_UNSUPPORTED. */
export function channelFor(ref: ChannelRef, opts: { proxyAdminUrl: string; secretPath: string; provider?: "anthropic" | "openai" | "gemini"; fetchImpl?: typeof fetch; org?: OrgKeys }): Channel {
  const { provider, org, ...o } = opts;
  // D-295: claude-profile-<name> → the subscription login in the profile volume of that name; D-392: codex-profile-<name>
  // D-425: gemini-profile-<name> → a Google login (oauth-personal) in the profile volume of that name
  // D-464: <cli>-profile-<name> for every CLI of the subscription registry
  const prof = ref.kind === "cli_profile" ? /^([a-z]+)-profile-([a-z0-9][a-z0-9-]{0,31})$/.exec(ref.label) : null;
  const cli = AgentCli.safeParse(prof?.[1]);
  if (prof?.[2] && cli.success) return profileChannel({ label: ref.label, model: ref.model, profileName: prof[2], cli: cli.data, provider: cli.data === "codex" ? "openai" : cli.data === "gemini" ? "gemini" : "anthropic" });
  // D-392: a saved connection — its tokens name the proxy upstream; the wire is the agent's (Claude Code / Codex)
  const conn = ref.kind !== "cli_profile" ? /^conn-([a-z0-9][a-z0-9-]{0,31})$/.exec(ref.label) : null;
  if (conn?.[1]) return apiKeyChannel({ label: ref.label, model: ref.model, kind: ref.kind === "local" ? "local" : "api_key", provider: provider ?? "anthropic", upstream: conn[1], ...o });
  // D-422: a local server named in the proxy's env (MANDAT_UPSTREAM_LOCAL_<label>) — the upstream id is the label itself
  const local = ref.kind === "local" ? /^local-[a-z0-9][a-z0-9-]{0,25}$/.exec(ref.label) : null;
  if (local) return apiKeyChannel({ label: ref.label, model: ref.model, kind: "local", provider: provider ?? "anthropic", upstream: ref.label, ...o });
  if (ref.kind !== "api_key") throw new MandatError("E_CHANNEL_UNSUPPORTED", `channel kind ${ref.kind} is not supported in E0`);
  // E3в: anthropic-key-* with the E0 model; openai-key-* (Codex, Responses API; model and price from Simo [НП])
  // D-914: only the provider-key channels pay with the org's own key; saved connections and local servers are not online
  if (/^anthropic-key-(main|demo)$/.test(ref.label) && ALLOWED_MODELS.includes(ref.model)) return apiKeyChannel({ label: ref.label, model: ref.model, ...o, ...(org ? { org } : {}) });
  if (/^openai-key-(main|demo)$/.test(ref.label)) return apiKeyChannel({ label: ref.label, model: ref.model, provider: "openai", ...o, ...(org ? { org } : {}) });
  throw new MandatError("E_CHANNEL_UNSUPPORTED", `unsupported channel ${ref.label}/${ref.model}`);
}
