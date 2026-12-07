import { RUNNER_STALE_SECONDS, RunnerCaps, agentNeedsRunner } from "@mandat/contract";
import type { RunnerAgentCap } from "@mandat/contract";
import type { TaskAgent } from "./agents";

// D-1027: connected computers as the pages see them (client-safe; the database side is lib/server/runners.ts).

// D-1029: the name's input pattern, valid under the v flag browsers use for `pattern` (the "-" escaped); the same set as
// RunnerName in packages/contract.
export const MACHINE_NAME_PATTERN = "[A-Za-z0-9][A-Za-z0-9._\\-]{0,39}";

export interface RunnerView {
  id: string;
  name: string;
  kinds: string[];
  live: boolean;
  lastSeen: string | null;
  createdAt: string;
  agents: RunnerAgentCap[];
}
export interface RunnerRow { id: string; name: string; kinds: string[]; caps: unknown; last_seen_at: string | Date | null; created_at: string | Date }

const iso = (v: string | Date | null): string | null => (v === null ? null : new Date(v).toISOString());

export function runnerView(r: RunnerRow, now: number): RunnerView {
  const caps = RunnerCaps.safeParse(r.caps);
  const seen = iso(r.last_seen_at);
  return {
    id: r.id, name: r.name, kinds: r.kinds, createdAt: iso(r.created_at) ?? "", lastSeen: seen,
    live: r.kinds.includes("task") && seen !== null && now - Date.parse(seen) < RUNNER_STALE_SECONDS * 1000,
    agents: caps.success ? caps.data.agents : [],
  };
}

/** The picker's agents from the team's live computers: each ready agent once, labelled with the computer (`via`). */
export function runnerAgents(runners: readonly RunnerView[], via: (name: string) => string): TaskAgent[] {
  const out: TaskAgent[] = [];
  const seen = new Set<string>();
  for (const r of runners.filter((x) => x.live)) {
    for (const a of r.agents) {
      if (a.status !== "ready" || seen.has(a.ref)) continue;
      seen.add(a.ref);
      out.push({ id: a.ref, label: `${a.label} · ${via(r.name)}`, models: a.model ? [a.model] : [], defaultModel: a.model, local: a.kind === "local" });
    }
  }
  return out;
}

/** A queued task of this agent waits for a computer: null = it does not (a key, or a live computer runs it). */
export function waitingComputer(agent: string, runners: readonly RunnerView[]): { name: string | null } | null {
  if (!agentNeedsRunner(agent)) return null;
  const has = runners.filter((r) => r.agents.some((a) => a.ref === agent));
  if (has.some((r) => r.live)) return null;
  return { name: has[0]?.name ?? null };
}

