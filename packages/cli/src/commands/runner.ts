import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { PROVIDERS, RunnerCaps, RunnerName, RunnerRegistrationToken } from "@mandat/contract";
import type { AgentCli, RunnerAgentCap } from "@mandat/contract";
import { ConnectionStore, FileKeyStore, loadKek } from "@mandat/llm-proxy";
import type { DockerRunner } from "@mandat/sandbox";
import { RunnerClient, RunnerHttpError, runnerTaskLoop } from "@mandat/worker";
import type { FetchLike } from "@mandat/worker";
import { listAccounts } from "./accounts.js";
import { printJson } from "../output.js";
import type { Io } from "../output.js";

// D-1026: this computer as a connected machine of an online Harnova team. `connect` trades a one-time mrr_ token (made
// in the web: Settings → Свързани компютри) for the computer's id and mrs_ secret, seals the secret in keys.sealed.json
// (the KEK as for every key), keeps the address and ids in runner.json, and runs the loop: a heartbeat with what this
// computer can run (signed-in subscriptions, local models — names and status only), then the runs the team's tasks
// send here. The subscription stays signed in here; the server never gets it (D-1021, D-295).

const SLOT = "runner:main" as const;
const CONFIG = "runner.json";
const RunnerConfig = z.object({ url: z.string().url(), runner_id: z.string().uuid(), org_id: z.string().uuid(), name: RunnerName, connected_at: z.string() }).strict();
type RunnerConfig = z.infer<typeof RunnerConfig>;

const CLI_LABEL: Partial<Record<AgentCli, string>> = { claude: "Claude Code", codex: "Codex", gemini: "Gemini CLI" };

/** https, or plain http only to this machine (a local trial of the online stack) */
export function runnerUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    const local = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
    if (u.username || u.password || u.search || u.hash) return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

const defaultName = (): string => (os.hostname().replace(/\.local$/, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 40) || "computer");

function readConfig(home: string): RunnerConfig | null {
  try {
    const p = RunnerConfig.safeParse(JSON.parse(readFileSync(path.join(home, CONFIG), "utf8")));
    return p.success ? p.data : null;
  } catch {
    return null;
  }
}

/** What this computer can run, as the heartbeat says it: subscriptions by their own status, local connections by name. */
export function localCaps(o: { home: string; accounts: { agent: string; cli: AgentCli; name: string; loggedIn: boolean }[]; apiKeys: boolean; version: string }): RunnerCaps {
  const agents: RunnerAgentCap[] = o.accounts.map((a) => ({ ref: a.agent, kind: "subscription", status: a.loggedIn ? "ready" : "signed_out", model: null, label: `${CLI_LABEL[a.cli] ?? a.cli} · ${a.name}`.slice(0, 60) }));
  for (const c of new ConnectionStore(o.home).list()) {
    const info = PROVIDERS[c.provider];
    if (!info || info.kind !== "local" || !info.agent) continue;
    // [НП] the local server's answer is not probed here; the run says it if the server is down
    agents.push({ ref: `${info.agent}+${c.id}`, kind: "local", status: "ready", model: c.defaultModel, label: `${info.label} · ${c.defaultModel}`.slice(0, 60) });
  }
  return RunnerCaps.parse({ agents: agents.slice(0, 40), api_keys: o.apiKeys, slots: 1, version: o.version });
}

export interface RunnerOpts {
  home: string;
  fetch?: FetchLike;
  docker?: DockerRunner;
  version?: string;
}

function client(o: RunnerOpts, url: string): RunnerClient {
  return new RunnerClient({ url, ...(o.fetch ? { fetch: o.fetch } : {}) });
}

/** the saved computer, logged in with its sealed secret; null when this computer is not connected */
function savedClient(io: Io, o: RunnerOpts): { cfg: RunnerConfig; c: RunnerClient } | null {
  const cfg = readConfig(o.home);
  if (!cfg) return null;
  const secret = new FileKeyStore(o.home, loadKek({ env: io.env, mandatHome: o.home })).get(SLOT);
  if (!secret) return null;
  const c = client(o, cfg.url);
  c.login(cfg.runner_id, secret);
  return { cfg, c };
}

async function loop(io: Io, o: RunnerOpts & { apiKeys?: boolean; signal?: AbortSignal }, saved: { cfg: RunnerConfig; c: RunnerClient }): Promise<number> {
  const stop = new AbortController();
  o.signal?.addEventListener("abort", () => stop.abort(), { once: true });
  process.once("SIGINT", () => stop.abort());
  process.once("SIGTERM", () => stop.abort());
  const caps = async () => localCaps({ home: o.home, accounts: o.docker ? await listAccounts({ docker: o.docker }) : [], apiKeys: o.apiKeys === true, version: o.version ?? "0" });
  io.stderr(`mandat runner: ${saved.cfg.name} → ${saved.cfg.url} · waiting for tasks (Ctrl+C stops)\n`);
  try {
    await runnerTaskLoop({ client: saved.c, home: o.home, caps, ...(o.docker ? { docker: o.docker } : {}), signal: stop.signal, log: (l) => io.stderr(`${l}\n`) });
    return 0;
  } catch (e) {
    if (e instanceof RunnerHttpError && e.status === 401) {
      io.stderr("mandat runner: this computer was disconnected in the web (revoked); connect again with a new token\n");
      return 1;
    }
    throw e;
  }
}

export async function runnerConnect(io: Io, o: RunnerOpts & { url: string; token: string; name?: string; run: boolean; apiKeys?: boolean; signal?: AbortSignal }): Promise<number> {
  const url = runnerUrl(o.url);
  if (!url) {
    io.stderr("mandat runner connect: --url must be https:// (http:// only to 127.0.0.1 / localhost)\n");
    return 2;
  }
  if (!RunnerRegistrationToken.safeParse(o.token).success) {
    io.stderr("mandat runner connect: --token must be the one-time mrr_… token from Settings → Свързани компютри\n");
    return 2;
  }
  const name = o.name ?? defaultName();
  if (!RunnerName.safeParse(name).success) {
    io.stderr("mandat runner connect: --name: letters, digits, . _ - (up to 40)\n");
    return 2;
  }
  const c = client(o, url);
  let reg;
  try {
    reg = await c.register({ token: o.token, name, kinds: ["task"] });
  } catch (e) {
    io.stderr(`mandat runner connect: ${e instanceof RunnerHttpError ? (e.status === 401 ? "the token is unknown, used or expired" : `the server answered ${e.status}`) : "the server did not answer"}\n`);
    return 1;
  }
  mkdirSync(o.home, { recursive: true });
  new FileKeyStore(o.home, loadKek({ env: io.env, mandatHome: o.home })).put(SLOT, reg.secret);
  const cfg: RunnerConfig = { url, runner_id: reg.runner_id, org_id: reg.org_id, name, connected_at: new Date().toISOString() };
  writeFileSync(path.join(o.home, CONFIG), JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
  io.stdout(`connected: ${name} → ${url}\n`);
  if (!o.run) return 0;
  c.login(reg.runner_id, reg.secret);
  return loop(io, o, { cfg, c });
}

/** `runner start`: the loop of an already connected computer */
export async function runnerStart(io: Io, o: RunnerOpts & { apiKeys?: boolean; signal?: AbortSignal }): Promise<number> {
  const saved = savedClient(io, o);
  if (!saved) {
    io.stderr("mandat runner: not connected — run `mandat runner connect --url … --token mrr_…` first\n");
    return 1;
  }
  return loop(io, o, saved);
}

export async function runnerStatus(io: Io, o: RunnerOpts & { json: boolean }): Promise<number> {
  const saved = savedClient(io, o);
  if (!saved) {
    if (o.json) printJson(io, { connected: false });
    else io.stdout("not connected\n");
    return 1;
  }
  const base = { connected: true, name: saved.cfg.name, url: saved.cfg.url, runner_id: saved.cfg.runner_id, connected_at: saved.cfg.connected_at };
  try {
    const hb = await saved.c.heartbeat();
    if (o.json) printJson(io, { ...base, live: true, kinds: hb.kinds });
    else io.stdout(`${saved.cfg.name} → ${saved.cfg.url} · online · ${hb.kinds.join(", ")}\n`);
    return 0;
  } catch (e) {
    const error = e instanceof RunnerHttpError ? e.code : "unreachable";
    if (o.json) printJson(io, { ...base, live: false, error });
    else io.stdout(`${saved.cfg.name} → ${saved.cfg.url} · not reachable (${error})\n`);
    return 1;
  }
}

/** Forgets the secret and the address here; revoking it for the team is in the web (Settings → Свързани компютри). */
export async function runnerDisconnect(io: Io, o: { home: string }): Promise<number> {
  const f = path.join(o.home, CONFIG);
  if (existsSync(f)) rmSync(f);
  try {
    new FileKeyStore(o.home, loadKek({ env: io.env, mandatHome: o.home })).delete(SLOT);
  } catch {
    // no KEK, nothing sealed
  }
  io.stdout("disconnected here; revoke it in the web to end its access for the team\n");
  return 0;
}
