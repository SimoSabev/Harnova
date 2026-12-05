import type { MemoryItem, MemoryStatus } from "@mandat/contract";
import { namedInText } from "./temporal.js";

// ML3 (docs/prd/memory-loop.md 3.6–3.7): how useful a memory is, measured from the outcome of the tasks it was in front
// of, and what that does to it. The same shape as a channel's Q (packages/learn/src/stats.ts channelQuality): a weighted
// share with a half-life, here as the mean of Beta(1 + helped, 1 + harmed). Pure functions; the writes are in store.ts.

const DAY = 86_400_000;
/** An exposure this old weighs half [О]. */
export const HALF_LIFE_DAYS = 60;
/** "helped" when the agent cited the memory weighs this much; uncited, UNCITED [О] */
export const CITED = 2;
export const UNCITED = 0.5;

const SHOWN = new Set(["core", "recall", "trial"]);

/**
 * What one exposure did, decided once when the attempt's verdict is known (the worker stores it on the exposure):
 * helped — the task reached VERIFIED in no more attempts than the median of its type; harmed — the memory was cited and
 * the attempt FAILED on a check that names the same thing (a path or a script the memory names). A trial the coin held
 * back was not in front of the agent: no effect.
 */
export function effectOf(m: Pick<MemoryItem, "text">, e: { slot: string; cited: boolean; result: "VERIFIED" | "FAILED" | "UNKNOWN"; attempt: number; median: number | null; failing: readonly string[] }): { helped: number; harmed: boolean } {
  if (!SHOWN.has(e.slot)) return { helped: 0, harmed: false };
  if (e.result === "VERIFIED") return { helped: e.attempt <= (e.median ?? 1) ? (e.cited ? CITED : UNCITED) : 0, harmed: false };
  if (e.result !== "FAILED" || !e.cited) return { helped: 0, harmed: false };
  const named = namedInText(m.text);
  const things = [...named.paths, ...named.scripts].filter((s) => s.length >= 3);
  return { helped: 0, harmed: things.some((t) => e.failing.some((f) => f.includes(t))) };
}

/** One stored exposure with its effect (held: the coin kept the trial out — the comparison, not an exposure). */
export interface ExposureFact { item_id: string; at: string; helped: number; harmed: boolean; held?: boolean }

export interface Utility {
  /** the mean of Beta(1 + Σ helped weight, 1 + Σ harmed), every term decayed by its age */
  utility: number;
  /** exposures that helped / harmed (counts, for the thresholds of 3.7) */
  helped: number;
  harmed: number;
  shown: number;
  last_shown: string | null;
}

export function utilityOf(facts: readonly ExposureFact[], now: Date): Utility {
  let a = 1;
  let b = 1;
  let helped = 0;
  let harmed = 0;
  let shown = 0;
  let last: number | null = null;
  for (const f of facts) {
    if (f.held) continue;
    const at = Date.parse(f.at);
    if (!Number.isFinite(at)) continue;
    const w = 0.5 ** (Math.max(0, now.getTime() - at) / DAY / HALF_LIFE_DAYS);
    shown++;
    last = last === null ? at : Math.max(last, at);
    if (f.helped > 0) {
      helped++;
      a += f.helped * w;
    }
    if (f.harmed) {
      harmed++;
      b += w;
    }
  }
  return { utility: a / (a + b), helped, harmed, shown, last_shown: last === null ? null : new Date(last).toISOString() };
}

export type Transition = { to: MemoryStatus; why: "helped" | "harmed" | "unhelpful" | "unseen" | "unused" };

/** Sources whose words are a person's: never archived or made invalid by the harness (it only suggests, D-400). */
const PERSON = new Set(["human", "chat", "agent_session"]);
const days = (now: Date, iso: string | null) => (iso ? (now.getTime() - Date.parse(iso)) / DAY : Infinity);

/** The table of 3.7 for one memory: where its measured use takes it, or null (it stays). */
export function nextStatus(m: MemoryItem, u: Utility, now: Date): Transition | null {
  if (m.pinned || m.kind === "episode") return null;
  if (m.status === "trial") {
    if (u.harmed >= 2) return PERSON.has(m.source) ? null : { to: "invalid", why: "harmed" };
    if (u.helped >= 3 && u.utility >= 0.6 && u.harmed === 0) return { to: "active", why: "helped" };
    if (PERSON.has(m.source)) return null;
    if (u.shown >= 10 && u.helped === 0) return { to: "archived", why: "unhelpful" };
    if (days(now, u.last_shown ?? m.created_at) > 30) return { to: "archived", why: "unseen" };
    return null;
  }
  if (m.status === "active") {
    if (u.harmed >= 2 && u.utility < 0.4) return { to: "trial", why: "harmed" };
    if (!PERSON.has(m.source) && days(now, m.last_used_at ?? m.created_at) > 90) return { to: "archived", why: "unused" };
    return null;
  }
  return null;
}
