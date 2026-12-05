import type { MemoryItem, MemoryStatus, Sha256 } from "@mandat/contract";
import { renderCore } from "./core.js";
import { GOLDEN_NOW, GOLDEN_REPO, evaluate, passes } from "./eval.js";
import type { EvalResult } from "./eval.js";
import { namedInText, staleAgainstRepo } from "./temporal.js";
import type { RepoFacts } from "./temporal.js";
import { entitiesOf } from "./text.js";
import { nextStatus, utilityOf } from "./utility.js";
import type { Transition, Utility } from "./utility.js";

// ML4 (docs/prd/memory-loop.md 3.4): the night "sleep" of a project's memory — deterministic, no model, no network. It
// recomputes utility and applies the table of 3.7, generalizes ≥ 3 lessons with one cause class around one thing into a
// convention (a trial; the lessons become its children), lists memories main no longer matches, and orders the core
// again. The golden set (D-401) is its gate: a sleep whose rules break recall is refused whole. Pure: the writes are in
// store.ts (runSleep), the schedule in the worker.

export interface SleepContext { repo: string; utility: ReadonlyMap<string, Utility>; facts: RepoFacts | null; now: Date }
export interface SleepMove { id: string; from: MemoryStatus; to: MemoryStatus; why: Transition["why"] }
export interface Generalization { children: string[]; text: string; cause: string; entity: string; evidence: string[] }
export interface SleepPlan {
  moves: SleepMove[];
  generalize: Generalization[];
  stale: { id: string; why: string[] }[];
  /** the core hash before the sleep and after its plan (equal: the core did not change) */
  coreBefore: Sha256;
  coreAfter: Sha256;
}
export type SleepPlanner = (items: readonly MemoryItem[], ctx: SleepContext) => SleepPlan;

/** At least this many lessons make a convention. */
export const GENERALIZE_MIN = 3;
const CHILDREN_MAX = 10;

/** "<detector>:<class>" of a lesson's first evidence signature (the class of its cause); null without evidence. */
export function causeClass(m: MemoryItem): string | null {
  const s = m.provenance.evidence?.[0];
  if (!s) return null;
  const [det = "", cls = ""] = s.split(":");
  return det && cls ? `${det}:${cls}` : null;
}

/** The things a lesson is about: its entities and the paths it names (a path first: it is the most specific). */
function things(m: MemoryItem): string[] {
  return [...new Set([...namedInText(m.text).paths, ...m.entities, ...entitiesOf(m.text)])];
}

const PERSON = new Set(["human", "chat", "agent_session"]);
const learnable = (m: MemoryItem, repo: string) =>
  m.scope === "project" && m.repo_id === repo && m.kind === "pitfall" && (m.status === "active" || m.status === "trial") && !m.pinned && !PERSON.has(m.source) && m.superseded_by === null;

function generalizations(items: readonly MemoryItem[], repo: string): Generalization[] {
  const byCause = new Map<string, MemoryItem[]>();
  for (const m of items) {
    const c = learnable(m, repo) ? causeClass(m) : null;
    if (c) byCause.set(c, [...(byCause.get(c) ?? []), m]);
  }
  const out: Generalization[] = [];
  for (const [cause, group] of [...byCause].sort((a, b) => a[0].localeCompare(b[0]))) {
    let left = [...group].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    for (;;) {
      const count = new Map<string, number>();
      for (const m of left) for (const t of things(m)) count.set(t, (count.get(t) ?? 0) + 1);
      // the most shared thing; a path beats a word, then more lessons, then the name
      const best = [...count].filter(([, k]) => k >= GENERALIZE_MIN)
        .sort((a, b) => Number(/[/.]/.test(b[0])) - Number(/[/.]/.test(a[0])) || b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      if (!best) break;
      const [entity] = best;
      const kids = left.filter((m) => things(m).includes(entity)).slice(0, CHILDREN_MAX);
      const example = [...kids].sort((a, b) => a.text.length - b.text.length || a.id.localeCompare(b.id))[0]?.text ?? "";
      const text = `Convention: here ${kids.length} lessons failed on ${cause} around ${entity}. For example: ${example}`.replace(/\s+/g, " ").slice(0, 500);
      const evidence = [...new Set(kids.flatMap((m) => m.provenance.evidence ?? []))].slice(0, 3);
      out.push({ children: kids.map((m) => m.id), text, cause, entity, evidence });
      left = left.filter((m) => !kids.includes(m));
    }
  }
  return out;
}

const coreHash = (items: readonly MemoryItem[], ctx: SleepContext, stale: ReadonlySet<string>): Sha256 =>
  renderCore(items.filter((m) => !stale.has(m.id)), ctx.repo, undefined, new Map([...ctx.utility].map(([id, u]) => [id, u.utility]))).hash;

/** What tonight's sleep would do to a project's memory (active and trial memories of the person and the project). */
export function sleepPlan(items: readonly MemoryItem[], ctx: SleepContext): SleepPlan {
  const moves: SleepMove[] = [];
  for (const m of items) {
    const t = nextStatus(m, ctx.utility.get(m.id) ?? utilityOf([], ctx.now), ctx.now);
    if (t) moves.push({ id: m.id, from: m.status, to: t.to, why: t.why });
  }
  const moved = new Set(moves.filter((x) => x.to !== "active").map((x) => x.id));
  const generalize = generalizations(items.filter((m) => !moved.has(m.id)), ctx.repo);
  const stale = ctx.facts ? staleAgainstRepo(items, ctx.facts) : [];
  const staleIds = new Set(stale.map((s) => s.id));
  const before = coreHash(items, ctx, staleIds);
  const draft: SleepPlan = { moves, generalize, stale, coreBefore: before, coreAfter: before };
  return { ...draft, coreAfter: coreHash(applySleepPlan(items, draft, ctx.repo), ctx, staleIds) };
}

/** The id a convention gets in a plan before the store gives it a real one. */
const draftId = (i: number) => `ffffffff-ffff-4fff-8fff-${String(i + 1).padStart(12, "0")}`;

/** The memories as they would be after the plan (for the new core and the golden gate); nothing is written. */
export function applySleepPlan(items: readonly MemoryItem[], plan: SleepPlan, repo: string): MemoryItem[] {
  const to = new Map(plan.moves.map((x) => [x.id, x.to]));
  const parent = new Map<string, string>();
  plan.generalize.forEach((g, i) => g.children.forEach((c) => parent.set(c, draftId(i))));
  const out = items.map((m): MemoryItem => {
    const p = parent.get(m.id);
    if (p) return { ...m, status: "archived", superseded_by: p };
    const s = to.get(m.id);
    return s ? { ...m, status: s, ...(s === "invalid" ? { invalid_at: m.invalid_at ?? new Date(0).toISOString() } : {}) } : m;
  });
  const born = plan.generalize.map((g, i): MemoryItem => ({
    id: draftId(i), scope: "project", kind: "convention", text: g.text, status: "trial", source: "consolidation", basis: null, repo_id: repo,
    entities: entitiesOf(g.text), pinned: false, uses: 0, last_used_at: null, created_at: new Date(0).toISOString(), invalid_at: null, superseded_by: null,
    provenance: { evidence: g.evidence },
  }));
  return [...out, ...born];
}

/**
 * The gate (3.4 т. 6): the sleep's rules applied to the golden memories must keep D-401's thresholds; otherwise the
 * whole sleep is refused and memory stays as it was.
 */
export function goldenGate(planner: SleepPlanner): { ok: boolean; result: EvalResult } {
  const result = evaluate((items) => applySleepPlan(items, planner(items, { repo: GOLDEN_REPO, utility: new Map(), facts: null, now: GOLDEN_NOW }), GOLDEN_REPO));
  return { ok: passes(result), result };
}
