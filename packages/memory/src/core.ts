import { MEMORY_BUDGET, hashJcs, sha256Tag } from "@mandat/contract";
import type { MemoryItem, MemoryKind, Sha256 } from "@mandat/contract";
import { estimateTokens, similarity } from "./text.js";

// D-400: the frozen core — what is always in the context. Small, hard-capped and in a stable order, so it is the same
// text for the whole session (prefix cache) and its hash goes to the ledger.

const KIND_ORDER: readonly MemoryKind[] = ["preference", "convention", "command", "pitfall", "fact", "note", "episode"];

/** The order of the core: pinned, by kind, more used, older, id. */
export function coreOrder(a: MemoryItem, b: MemoryItem): number {
  return Number(b.pinned) - Number(a.pinned) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || b.uses - a.uses || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
}

/** ML3 (3.5): with measured utility the core is pinned → utility → the order above; unmeasured counts as 0.5 (the prior). */
const byUtility = (u: ReadonlyMap<string, number>) => (a: MemoryItem, b: MemoryItem): number =>
  Number(b.pinned) - Number(a.pinned) || (u.get(b.id) ?? 0.5) - (u.get(a.id) ?? 0.5) || coreOrder(a, b);

/**
 * ML1: the short id an agent cites a memory by (`USED: m:<id>`): the last 8 hex of its uuid (the random part; the
 * first ones are the same for many test ids). Two memories with the same short id in one block → the citation is refused.
 */
export const shortId = (id: string): string => id.replace(/-/g, "").slice(-8).toLowerCase();

export const line = (m: Pick<MemoryItem, "id" | "text">): string => `- [m:${shortId(m.id)}] ${m.text.replace(/\s+/g, " ")}\n`;

export interface Core {
  user: MemoryItem[];
  project: MemoryItem[];
  /** active core memories that did not fit the budget */
  dropped: MemoryItem[];
  tokens: { user: number; project: number };
  /** what all active core memories would take, in % of the budget (over 100 = something is dropped) */
  fill: { user: number; project: number };
  hash: Sha256;
}

function fit(items: MemoryItem[], budget: number, order: (a: MemoryItem, b: MemoryItem) => number): { kept: MemoryItem[]; dropped: MemoryItem[]; tokens: number; all: number } {
  const kept: MemoryItem[] = [];
  const dropped: MemoryItem[] = [];
  let tokens = 0;
  let all = 0;
  for (const m of [...items].sort(order)) {
    const t = estimateTokens(line(m));
    all += t;
    if (tokens + t <= budget) {
      kept.push(m);
      tokens += t;
    } else dropped.push(m);
  }
  return { kept, dropped, tokens, all };
}

/** The core for a repo (null: no project part). Only active memories; session notes are never in the core. */
export function renderCore(items: readonly MemoryItem[], repoId: string | null, budget: { user: number; project: number } = MEMORY_BUDGET, utility?: ReadonlyMap<string, number>): Core {
  const order = utility ? byUtility(utility) : coreOrder;
  // ML2: episodes are the harness's own records, never in an agent's block
  const active = items.filter((m) => m.status === "active" && m.kind !== "episode");
  const u = fit(active.filter((m) => m.scope === "user"), budget.user, order);
  const p = fit(repoId === null ? [] : active.filter((m) => m.scope === "project" && m.repo_id === repoId), budget.project, order);
  const pct = (all: number, b: number) => (b === 0 ? 0 : Math.round((all / b) * 100));
  return {
    user: u.kept, project: p.kept, dropped: [...u.dropped, ...p.dropped],
    tokens: { user: u.tokens, project: p.tokens },
    fill: { user: pct(u.all, budget.user), project: pct(p.all, budget.project) },
    hash: hashJcs({ user: u.kept.map((m) => [m.id, m.text]), project: p.kept.map((m) => [m.id, m.text]) }),
  };
}

export interface MemoryBlock {
  text: string;
  tokens: number;
  /** sha256 of the text: the contract's memory_hash and the ledger's memory_snapshot */
  hash: Sha256;
  core: string[];
  recall: string[];
  /** ML2: trials shown in this block (the coin said yes) */
  trials: string[];
  /** D-961: what the same block would cost without condensation (no dedup, no whole-block budget) */
  raw_tokens: number;
  /** D-962: the core part — always first and deterministic, so the same core gives the same prefix (prompt caching) */
  stable: { text: string; tokens: number; hash: Sha256 };
  /** D-961: what condensation left out — near duplicates of a line already in, and lines over the budget */
  dropped: { dup: string[]; budget: string[] };
}

/** ML2: at most this many trials in a block, under their own header. */
export const TRIALS_MAX = 3;
/** D-961: a line this similar (Jaccard of stems) to one already in the block is a duplicate — the consolidation threshold. */
export const DUP_LINE = 0.8;

const HEADERS = ["About the person:\n", "About this project:\n", "Relevant to this task:\n", "Unconfirmed hints (learned from earlier tasks, may be wrong):\n"] as const;
type Sections = [MemoryItem[], MemoryItem[], MemoryItem[], MemoryItem[]];
const render = (sections: Sections, from = 0, to = 4): string =>
  sections.slice(from, to).map((ms, i) => (ms.length > 0 ? HEADERS[from + i] + ms.map(line).join("") : "")).join("");

/**
 * The block an agent gets: the core, then the recall picked for its task (without what the core already has), then
 * the trials the coin let in, marked as unconfirmed (ML2, 3.5). D-961: condensed in code, never by a model — a line
 * near-identical to one already in is left out, then the block is cut to the whole-block budget from its least trusted
 * end: trials, then the recall's tail, then the project core's tail, the person's core last. D-962: the core is the
 * stable prefix.
 */
export function memoryBlock(core: Core, recall: readonly MemoryItem[], trials: readonly MemoryItem[] = [], budget: number = MEMORY_BUDGET.block): MemoryBlock | null {
  const inCore = new Set([...core.user, ...core.project].map((m) => m.id));
  const extra = recall.filter((m) => !inCore.has(m.id) && m.status === "active" && m.kind !== "episode");
  const tried = trials.filter((m) => m.status === "trial" && !inCore.has(m.id)).slice(0, TRIALS_MAX);
  const raw: Sections = [core.user, core.project, extra, tried];
  if (raw.every((ms) => ms.length === 0)) return null;
  // dedup in order: the first of two near-identical lines stays
  const kept: MemoryItem[] = [];
  const dup: string[] = [];
  const sections = raw.map((ms) =>
    ms.filter((m) => {
      if (kept.some((k) => k.id === m.id || similarity(k.text, m.text) >= DUP_LINE)) {
        dup.push(m.id);
        return false;
      }
      kept.push(m);
      return true;
    }),
  ) as Sections;
  // cut from the least trusted end until the block fits
  const cut: string[] = [];
  for (const sec of [...sections].reverse()) {
    while (sec.length > 0 && estimateTokens(render(sections)) > budget) cut.push((sec.pop() as MemoryItem).id);
  }
  if (sections.every((ms) => ms.length === 0)) return null;
  const stableText = render(sections, 0, 2);
  const text = stableText + render(sections, 2, 4);
  return {
    text, tokens: estimateTokens(text), hash: sha256Tag(text),
    core: [...sections[0], ...sections[1]].map((m) => m.id), recall: sections[2].map((m) => m.id), trials: sections[3].map((m) => m.id),
    raw_tokens: estimateTokens(render(raw)),
    stable: { text: stableText, tokens: estimateTokens(stableText), hash: sha256Tag(stableText) },
    dropped: { dup, budget: cut },
  };
}
