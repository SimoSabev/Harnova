import type { Connection, DetectReply, Preferences } from "@mandat/contract";
import { translate } from "../../i18n/t";
import type { Lang } from "../../i18n/t";
import { agentName, taskAgents } from "../agents";
import type { TaskAgent } from "../agents";
import { controlKeys } from "./keys";
import { currentUser } from "./auth";
import { db } from "./db";
import { requestKeys } from "./online/request-keys";
import { membership } from "./queries";
import { listRunners, runnerAgents } from "./runners";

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
  // D-921: online, the profile's own keys (online/keys.ts) stand where `mandat local` does on the desktop
  const desk = controlKeys(env);
  const ctl = desk ?? requestKeys(env);
  if (!ctl) return { local: false, agents: [], connections: [], prefs: NO_PREFS, accountName: "lichno" };
  const [status, accounts, conns] = await Promise.all([ctl.status(), ctl.accounts(), ctl.connections()]);
  const connections = conns?.connections ?? [];
  const prefs = conns?.preferences ?? NO_PREFS;
  const keyAgents = taskAgents({ accounts, keys: status.providers, connections, demo: env.MANDAT_DEMO_AGENTS === "1", preferred: prefs.defaultAgent, ...(limits ? { limits } : {}) }, lang);
  // D-1027: online, a subscription or a local model is offered only while a live connected computer of the team runs it
  // D-1075: a subscription signed in on the hosted server is already among keyAgents (online accounts); a computer that
  // advertises the same ref is not listed twice
  const have = new Set(keyAgents.map((a) => a.id));
  const agents = desk ? keyAgents : [...keyAgents, ...(await viaComputers(lang)).filter((a) => !have.has(a.id))];
  const taken = new Set(accounts.map((a) => a.name));
  const accountName = ["lichno", "moy", "main", "work"].find((n) => !taken.has(n)) ?? `acct-${taken.size + 1}`;
  return { local: true, agents, connections, prefs, accountName };
}

async function viaComputers(lang: Lang): Promise<TaskAgent[]> {
  try {
    const d = db();
    const uid = await currentUser();
    const m = uid ? await membership(d, uid) : null;
    if (!uid || !m) return [];
    return runnerAgents(await listRunners(d, { uid, org: m.org_id }), (name) => translate(lang, "machines.via", { name }));
  } catch {
    return []; // the picker still offers the keys
  }
}

/** D-785: the agent's one name on every page (the account's email, as the box shows it), read once per page */
export async function agentNamer(lang: Lang, env: Record<string, string | undefined> = process.env): Promise<(id: string) => string> {
  const v = await agentsView(lang, env).catch(() => null);
  return (id) => agentName(id, v?.agents ?? [], lang);
}

export async function detectLocal(env: Record<string, string | undefined> = process.env): Promise<DetectReply | null> {
  return (await controlKeys(env)?.detect()) ?? null; // online: no local model servers to find
}
