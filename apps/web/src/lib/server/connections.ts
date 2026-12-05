import type { Connection, DetectReply, Preferences } from "@mandat/contract";
import type { Lang } from "../../i18n/t";
import { agentName, taskAgents } from "../agents";
import type { TaskAgent } from "../agents";
import { controlKeys } from "./keys";
import { requestKeys } from "./online/request-keys";

// D-393: what the task box, /welcome and Settings → Models need from `mandat local`, in one round of calls.
export interface AgentsView {
  /** false = no `mandat local` (hosted): nothing to connect from here */
  local: boolean;
  agents: TaskAgent[];
  connections: Connection[];
  prefs: Preferences;
  accountName: string;
}

const NO_PREFS: Preferences = { defaultAgent: null, defaultModel: null, onboarded: false, taskMode: "ask_first" };

export async function agentsView(lang: Lang, env: Record<string, string | undefined> = process.env, limits?: Record<string, string>): Promise<AgentsView> {
  // D-910: online, the profile's own keys (online/keys.ts) stand where `mandat local` does on the desktop
  const ctl = controlKeys(env) ?? requestKeys(env);
  if (!ctl) return { local: false, agents: [], connections: [], prefs: NO_PREFS, accountName: "lichno" };
  const [status, accounts, conns] = await Promise.all([ctl.status(), ctl.accounts(), ctl.connections()]);
  const connections = conns?.connections ?? [];
  const prefs = conns?.preferences ?? NO_PREFS;
  const agents = taskAgents({ accounts, keys: status.providers, connections, demo: env.MANDAT_DEMO_AGENTS === "1", preferred: prefs.defaultAgent, ...(limits ? { limits } : {}) }, lang);
  const taken = new Set(accounts.map((a) => a.name));
  const accountName = ["lichno", "moy", "main", "work"].find((n) => !taken.has(n)) ?? `acct-${taken.size + 1}`;
  return { local: true, agents, connections, prefs, accountName };
}

/** D-785: the agent's one name on every page (the account's email, as the box shows it), read once per page */
export async function agentNamer(lang: Lang, env: Record<string, string | undefined> = process.env): Promise<(id: string) => string> {
  const v = await agentsView(lang, env).catch(() => null);
  return (id) => agentName(id, v?.agents ?? [], lang);
}

export async function detectLocal(env: Record<string, string | undefined> = process.env): Promise<DetectReply | null> {
  return (await controlKeys(env)?.detect()) ?? null; // online: no local model servers to find
}
