import { sha256Tag } from "@mandat/contract";
import type { Sha256 } from "@mandat/contract";
import { NOTES_HINT, TRIALS_MAX, addMemory, applyConsolidation, consolidationPlan, estimateTokens, fromAgent, fromPair, fromVerdict, learnLessons, loadMemory, memoryBlock, memoryFromNotes, recordCitations, recordOutcome, recordUsage, rememberLines, renderCore, searchMemory, trialShown, usedFromNotes, writeEpisode } from "@mandat/memory";
import type { AttemptFacts, LearnOutcome, MemoryBlock, MemoryItem, MemorySql } from "@mandat/memory";
import { repoFacts } from "./repo-facts.js";

// D-400: memory in the worker. Before a task: the person's "запомни:" lines become memories, then the frozen core and the
// slice for this task go into the contract (memory_hash) and the cost into memory_usage, which memories were shown into
// memory_exposures (ML1), with the trials a coin let in (ML2). After a task: the agent's "USED:" lines become citations
// (a use), the attempt's result goes on its exposures, and the verdict teaches memory: lessons become trials (ML2).

/** No person (a night or system task): no user-scope memory matches this id. */
const NOBODY = "00000000-0000-4000-8000-000000000000";

export interface TaskMemory {
  block: MemoryBlock;
  /** what the contract carries: the block plus how to suggest a memory */
  text: string;
  hash: Sha256;
}

/**
 * The memory part of a task's contract. Always there (ML1, П4): with no memory yet it is only the hint how to suggest
 * and cite one, otherwise a new project never starts to learn. Which memories were in the block → memory_exposures.
 */
export async function memoryForTask(db: MemorySql, t: { org: string; user: string | null; repo: string; taskId: string; attempt: number; text: string }): Promise<TaskMemory> {
  const user = t.user ?? NOBODY;
  if (t.user && t.attempt === 1) {
    for (const text of rememberLines(t.text)) {
      await addMemory(db, { org: t.org, user: t.user, note: { text, kind: "preference", scope: "user", basis: "user_said" }, source: "chat", actor: `human:${t.user}`, provenance: { task_id: t.taskId } });
    }
  }
  const items = await loadMemory(db, { org: t.org, user, repo: t.repo, statuses: ["active", "trial"] });
  const core = renderCore(items, t.repo);
  const recall = searchMemory(items, t.text, { repoId: t.repo }).map((h) => h.item);
  // ML2 (3.5): up to 3 trials that fit the task; each is shown by a fair coin seeded by (task, memory), the rest held
  const fit = searchMemory(items, t.text, { repoId: t.repo, status: "trial", limit: TRIALS_MAX }).map((h) => h.item);
  const shown = fit.filter((m) => trialShown(t.taskId, m.id));
  const held = fit.filter((m) => !trialShown(t.taskId, m.id)).map((m) => m.id);
  const block = memoryBlock(core, recall, shown) ?? { text: "", tokens: estimateTokens(""), hash: sha256Tag(""), core: [], recall: [], trials: [] };
  const text = `${block.text}${NOTES_HINT}\n`;
  const hash = sha256Tag(text);
  const coreTokens = core.tokens.user + core.tokens.project;
  // no memory shown → nothing to measure (and memory_usage keeps the cost of tasks that carried memory)
  if (block.core.length + block.recall.length + block.trials.length + held.length > 0) {
    await recordUsage(db, { org: t.org, task_id: t.taskId, attempt: t.attempt, core_tokens: coreTokens, recall_tokens: Math.max(0, block.tokens - coreTokens), core: block.core, recall: block.recall, trials: block.trials, held, hash });
  }
  return { block, text, hash };
}

/** The agent's "USED: m:<id>" lines → cited memories of this attempt's block get a use; others are refused (ML1). */
export async function citeFromNotes(db: MemorySql, t: { org: string; taskId: string; attempt: number; notes: string }): Promise<{ cited: number; refused: number }> {
  const ids = usedFromNotes(t.notes);
  if (ids.length === 0) return { cited: 0, refused: 0 };
  return recordCitations(db, { org: t.org, task_id: t.taskId, attempt: t.attempt, cited: ids });
}

/**
 * After a task: the person's and the project's active memory is tidied (duplicates merged, contradicted facts made
 * invalid — deterministic, nothing deleted). Long-unused memories are only counted: the menu suggests them.
 */
export async function tidyAfterTask(db: MemorySql, t: { org: string; user: string | null; repo: string }): Promise<{ merged: number; superseded: number; stale: number }> {
  const items = await loadMemory(db, { org: t.org, user: t.user ?? NOBODY, repo: t.repo, statuses: ["active"] });
  const plan = consolidationPlan(items, new Date());
  const done = await applyConsolidation(db, { org: t.org, plan });
  return { ...done, stale: plan.stale.length };
}

/** What the daemon knows about a finished attempt's verdict (its own data; the full Verdict fits this shape). */
export interface VerdictFacts {
  task_id: string;
  attempt: number;
  result: "VERIFIED" | "FAILED" | "UNKNOWN";
  base_sha: string;
  usage: { usd: number };
  evidence: readonly { detector: string; status: string; signature?: string | undefined }[];
}

/**
 * ML2 (3.2): after the verdict, the attempt teaches memory. Sources in the order of trust — the verdict's own failing
 * checks (А), the fail→pass pair of the task with Mandat's retry note (Б), the agent's "MEMORY:" lines (В) — become
 * trials through learnLessons (cap, scanner, anchor at the base commit, duplicates → support, day cap). The harness also
 * writes the attempt's episode. Never throws into the task: the caller catches.
 */
export async function learnFromVerdict(db: MemorySql, t: {
  org: string; user: string | null; repo: string; remote: string; taskType: string; verdict: VerdictFacts; verdictHash: string;
  /** the agent's notes.txt (already CANARY-checked and redacted on disk) */
  notes: string | null;
  /** Mandat's own note for this attempt (night or self retry), never the agent's words */
  note: string | null;
  /** the failing signatures of the previous attempt, when there was one */
  previous?: readonly string[];
}): Promise<{ learned: MemoryItem[]; supported: string[]; refused: LearnOutcome[]; episode: MemoryItem | null }> {
  const v = t.verdict;
  const facts: AttemptFacts = { task_id: v.task_id, attempt: v.attempt, task_type: t.taskType, result: v.result, evidence: v.evidence, verdict_hash: t.verdictHash, usd: v.usage.usd };
  const agent = fromAgent(t.notes ? memoryFromNotes(t.notes) : [], facts);
  const candidates = [...fromVerdict(facts), ...fromPair(t.previous ? { signatures: t.previous } : null, facts, t.note), ...agent.ok];
  const user = t.user ?? NOBODY;
  const facts0 = candidates.length > 0 ? await repoFacts(t.remote, v.base_sha).catch(() => null) : null;
  const r = candidates.length > 0
    ? await learnLessons(db, { org: t.org, user, repo: t.repo, facts, base: v.base_sha, candidates, repoFacts: facts0, createdBy: t.user })
    : { learned: [], supported: [], refused: [] };
  const episode = await writeEpisode(db, { org: t.org, user, repo: t.repo, facts, createdBy: t.user });
  return { learned: r.learned, supported: r.supported, refused: [...agent.refused, ...r.refused], episode };
}

/** How the attempt ended goes on every memory that was in front of it (ML1; what ML3 measures helped / harmed by). */
export async function memoryOutcome(db: MemorySql, t: { org: string; taskId: string; attempt: number; result: "VERIFIED" | "FAILED" | "UNKNOWN" }): Promise<void> {
  await recordOutcome(db, { org: t.org, task_id: t.taskId, attempt: t.attempt, result: t.result });
}
