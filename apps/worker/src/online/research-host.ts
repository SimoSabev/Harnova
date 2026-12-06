import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { connectionLabel, depthBudget } from "@mandat/contract";
import type { ResearchRequest } from "@mandat/contract";
import { mintTaskToken } from "@mandat/llm-proxy";
import type { SqlClient } from "@mandat/ledger";
import { Fetcher, anthropicViaProxy, anthropicWebSearch, arxiv, cliModel, crossref, exa, exaExtractor, fakeModel, github, localModel, proxyModel, searxng, stackexchange, wikipedia } from "@mandat/research";
import type { CliExec, ModelClient, Renderer, RouterChannel, SearchProvider } from "@mandat/research";
import { loadChannels } from "./channels.js";
import { knownLimit } from "./limit-windows.js";
import type { ResearchEnv } from "./research.js";

// E9г (D-409): the research environment on this computer. Models: every enabled channel of the org — an API key through
// llm-proxy with a run-scoped mdt_ token (budget = the run's cap; the key never leaves the proxy, AGENTS.md rule 2), a
// subscription profile through the unchanged CLI in its sandbox (D-295), a local OpenAI-compatible server. Search: our
// own (SearXNG when running, Wikipedia, arXiv, Crossref, GitHub, Stack Exchange) plus Anthropic web search when an
// Anthropic key is connected. Pages: the fetch ladder with the browser tier when the image is there.

export interface HostResearchOptions {
  db: SqlClient;
  env: Record<string, string | undefined>;
  /** the proxy's inference port on loopback and its secret (null = no proxy: API-key channels are left out) */
  proxy: { url: string; secretPath: string; search?: readonly string[] } | null;
  /** a subscription profile's CLI call in its sandbox (null = not available on this host) */
  profileExec: ((profile: string, argv: string[], stdin: string, signal?: AbortSignal, onLine?: (line: string) => void) => Promise<string>) | null;
  /** live test 28.11: the signed-in subscriptions of this computer (agent refs, e.g. claude@work) — each is a model too */
  accounts?: readonly string[];
  /** D-804: the saved connections to a model on this computer (Claude Code's format) — each a research model via the proxy */
  localConnections?: readonly { id: string; model: string }[];
  renderer?: Renderer | null;
  now?: () => number;
  /** D-930: the online server — the org's own keys go to the proxy first (the providers it holds come back); tokens name the org */
  orgKeys?: (org: string) => Promise<readonly string[]>;
}

export const DEFAULT_SEARXNG = "http://127.0.0.1:8888";
export const DEFAULT_LOCAL_MODEL = "http://127.0.0.1:11434/v1";
/** the model a signed-in subscription answers research with */
export const SUBSCRIPTION_MODEL = "claude-sonnet-5-5";

/** an mdt_ token of a run (research, a conversation): its id, a budget, an expiry; the key stays in the proxy (rule 2) */
export function runToken(secret: Buffer, o: { id: string; n: number; expiresAt: number; usd: number; provider: "anthropic" | "openai"; upstream?: string; org?: string }): string {
  return mintTaskToken(secret, { t: o.id, r: `${o.id}_${o.n}`, a: 1, e: o.expiresAt, b: o.usd, n: randomBytes(8).toString("hex"), ...(o.provider === "openai" ? { p: "openai" as const } : {}), ...(o.upstream !== undefined ? { u: o.upstream } : {}), ...(o.org !== undefined ? { o: o.org } : {}) });
}

async function reachable(url: string): Promise<boolean> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return r.status < 500;
  } catch {
    return false;
  }
}

export async function hostResearchEnv(o: HostResearchOptions, org: string, req: ResearchRequest, questionId: string): Promise<ResearchEnv> {
  const now = o.now ?? Date.now;
  const states = await loadChannels(o.db, org);
  const cap = { ...depthBudget(req.depth), ...(req.budget_usd !== null ? { usd: req.budget_usd } : {}) };
  const secret = o.proxy ? readFileSync(o.proxy.secretPath) : null;
  // D-930: online, the org's keys are in the proxy before the first question, and every token names the org
  const own = o.proxy && o.orgKeys ? await o.orgKeys(org) : null;
  const token = (provider: "anthropic" | "openai", n: number) => runToken(secret as Buffer, { id: questionId, n, expiresAt: Math.floor(now() / 1000) + (cap.minutes + 5) * 60, usd: cap.usd, provider, ...(own ? { org } : {}) });
  const channels: RouterChannel[] = [];
  const clients = new Map<string, ModelClient>();
  // live test 28.11: the proxy's health names the keys it holds; a key channel it cannot serve fails every call in 5 ms
  const held = o.proxy?.search;
  const keyHeld = (provider: string) => (own !== null ? own.includes(provider) : held === undefined || held.includes(provider));
  states.forEach((c, i) => {
    const ch: RouterChannel = { id: c.id, label: c.label, kind: c.kind, model: c.model, enabled: c.enabled, health: c.health, quality: c.quality, cost: c.cost };
    if (c.kind === "api_key") {
      if (!o.proxy || !keyHeld(c.provider)) return;
      clients.set(c.id, proxyModel({ channel: ch, baseUrl: o.proxy.url, token: token(c.provider, i), provider: c.provider }));
    } else if (c.kind === "cli_profile") {
      const profile = /^claude-profile-([a-z0-9][a-z0-9-]{0,31})$/.exec(c.label)?.[1];
      if (!profile || !o.profileExec) return;
      const run = o.profileExec;
      const exec: CliExec = (argv, stdin, signal) => run(profile, argv, stdin, signal);
      clients.set(c.id, cliModel({ channel: ch, exec }));
    } else {
      clients.set(c.id, localModel({ channel: ch, baseUrl: o.env.MANDAT_LOCAL_MODEL_URL ?? DEFAULT_LOCAL_MODEL }));
    }
    channels.push(ch);
  });
  // live test 28.11: a signed-in Claude subscription is a model of research (D-295: its unchanged CLI in its container),
  // unless it is already a channel or out of its limit (D-780)
  for (const agent of o.accounts ?? []) {
    const name = /^claude@([a-z0-9][a-z0-9-]{0,31})$/.exec(agent)?.[1];
    const label = `claude-profile-${name}`;
    if (!name || !o.profileExec || channels.some((c) => c.label === label)) continue;
    if ((await knownLimit(o.db, { org, agent, now: now() })) !== null) continue;
    const ch: RouterChannel = { id: `account:${agent}`, label, kind: "cli_profile", model: SUBSCRIPTION_MODEL, enabled: true, health: "ok", quality: 0.85, cost: 0.05 };
    const run = o.profileExec;
    clients.set(ch.id, cliModel({ channel: ch, exec: (argv, stdin, signal) => run(name, argv, stdin, signal) }));
    channels.push(ch);
  }
  // D-804: a saved local connection (llama.cpp, Ollama, LM Studio) answers through the proxy with its own upstream ($0)
  if (o.proxy && secret) {
    for (const [i, c] of (o.localConnections ?? []).entries()) {
      const label = connectionLabel(c.id);
      if (channels.some((x) => x.label === label)) continue;
      const ch: RouterChannel = { id: `conn:${c.id}`, label, kind: "local", model: c.model, enabled: true, health: "ok", quality: 0.6, cost: 0 };
      const tok = runToken(secret, { id: questionId, n: states.length + 3 + i, expiresAt: Math.floor(now() / 1000) + (cap.minutes + 5) * 60, usd: cap.usd, provider: "anthropic", upstream: c.id });
      clients.set(ch.id, proxyModel({ channel: ch, baseUrl: o.proxy.url, token: tok, provider: "anthropic" }));
      channels.push(ch);
    }
  }
  const providers: SearchProvider[] = [wikipedia(), arxiv(), github(), stackexchange()];
  if (o.env.MANDAT_RESEARCH_MAILTO) providers.push(crossref({ mailto: o.env.MANDAT_RESEARCH_MAILTO }));
  const sx = o.env.MANDAT_SEARXNG_URL ?? DEFAULT_SEARXNG;
  if (await reachable(`${sx}/healthz`)) providers.unshift(searxng({ baseUrl: sx }));
  const anthropicKey = states.find((c) => c.kind === "api_key" && c.provider === "anthropic" && c.enabled && c.health === "ok" && keyHeld("anthropic"));
  if (anthropicKey && o.proxy) providers.push(anthropicWebSearch({ client: anthropicViaProxy(o.proxy.url, token("anthropic", states.length + 1)), model: "claude-haiku-5-5" }));
  // D-411: Exa when the proxy holds its key — a search provider and the last step of the fetch ladder
  const exaOn = o.proxy?.search?.includes("exa") === true;
  const exaToken = exaOn ? token("anthropic", states.length + 2) : "";
  if (exaOn && o.proxy) providers.push(exa({ baseUrl: `${o.proxy.url}/research/exa`, token: exaToken }));
  return {
    channels,
    clientOf: (c) => clients.get(c.id) ?? fakeModel(c, () => "{}"),
    providers,
    fetcher: new Fetcher({ respectRobots: req.respect_robots, renderer: o.renderer ?? null, extractors: exaOn && o.proxy ? [exaExtractor({ baseUrl: `${o.proxy.url}/research/exa`, token: exaToken })] : [] }),
  };
}
