import { agentNeedsRunner } from "@mandat/contract";
import type { SystemHealth, SystemStatus } from "@mandat/contract";
import { waitingComputer } from "./runners";
import type { RunnerView } from "./runners";
import type { Key } from "../i18n/t";

// D-944: what the bar above every online page says — nothing when all is well, else one sentence and a link.
export type BarLine = { key: Key; vars?: Record<string, string | number> } | null;

export function barLine(h: { status: SystemStatus; health: SystemHealth } | null): BarLine {
  if (!h || h.health === "ok") return null;
  if (h.health === "no_worker") return { key: "system.bar.no_worker" };
  const why: string[] = [];
  if (h.status.stranded_org > 0) why.push(`stranded:${h.status.stranded_org}`);
  if (h.status.proxy_bad > 0) why.push("proxy");
  return { key: "system.bar.degraded", vars: { why: why.join(",") } };
}

/** D-944: a task still in the queue says "waiting for a worker" when no worker is online, never a silent spinner. */
export const waitsForWorker = (state: string, h: { health: SystemHealth } | null): boolean => state === "CREATED" && h?.health === "no_worker";

/** D-1027: the line a queued task shows — the computer it waits for (a subscription or a local model), else a worker. */
export function taskWait(state: string, agent: string, h: { health: SystemHealth; runners?: readonly RunnerView[]; /** D-1075: the team's subscriptions signed in on the hosted server */ hosted?: readonly string[] } | null): BarLine {
  if (state !== "CREATED" || !h) return null;
  if (h.hosted?.includes(agent)) return h.health === "no_worker" ? { key: "system.wait_worker" } : null;
  const pc = waitingComputer(agent, h.runners ?? []);
  if (pc) return pc.name ? { key: "system.wait_computer", vars: { name: pc.name } } : { key: "system.wait_any_computer" };
  if (agentNeedsRunner(agent)) return null;
  return h.health === "no_worker" ? { key: "system.wait_worker" } : null;
}
