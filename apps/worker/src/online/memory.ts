import { sha256Tag } from "@mandat/contract";
import type { ReflectorInput, Sha256 } from "@mandat/contract";
import { NOTES_HINT, REFLECTOR_SCENARIO, TRIALS_MAX, addMemory, applyConsolidation, applyReflection, applyUtility, consolidationPlan, estimateTokens, fromAgent, fromPair, fromVerdict, latestAblation, learnLessons, loadMemory, medianAttempts, memoryBlock, memoryFromNotes, namedInText, parseReflection, recordCitations, recordOutcome, recordUsage, reflectionCandidates, reflectorEnabled, reflectorInput, rememberLines, renderCore, searchMemory, staleAgainstRepo, trialShown, usedFromNotes, utilityOfItems, writeEpisode } from "@mandat/memory";
import type { AttemptFacts, LearnOutcome, MemoryBlock, MemoryItem, MemorySql, UtilityChange } from "@mandat/memory";
import { enqueueOutbox } from "./pg-outbox.js";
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
export async function memoryForTask(db: MemorySql, t: { org: string; user: string | null; repo: string; taskId: string; attempt: number; text: string; /** Mandat's mirror: memories naming what main lacks stay out (ML3) */ remote?: string }): Promise<TaskMemory> {
  const user = t.user ?? NOBODY;
  if (t.user && t.attempt === 1) {
    for (const text of rememberLines(t.text)) {
      await addMemory(db, { org: t.org, user: t.user, note: { text, kind: "preference", scope: "user", basis: "user_said" }, source: "chat", actor: `human:${t.user}`, provenance: { task_id: t.taskId } });
    }
  }
  const all = await loadMemory(db, { org: t.org, user, repo: t.repo, statuses: ["active", "trial"] });
  // ML3 (AC-3.4): a project memory naming a file or a script main no longer has is out of the block (the menu shows why)
  const names = all.some((m) => m.scope === "project" && (namedInText(m.text).paths.length > 0 || namedInText(m.text).scripts.length > 0));
  const facts = names && t.remote ? await repoFacts(t.remote).catch(() => null) : null;
  const stale = new Set(facts ? staleAgainstRepo(all, facts).map((s) => s.id) : []);
  const items = all.filter((m) => !stale.has(m.id));
  // ML3 (3.5): the core is ordered by measured utility
  const util = await utilityOfItems(db, { org: t.org, ids: items.filter((m) => m.status === "active").map((m) => m.id), now: new Date() });
  const core = renderCore(items, t.repo, undefined, new Map([...util].map(([id, u]) => [id, u.utility])));
  const recall = searchMemory(items, t.text, { repoId: t.repo }).map((h) => h.item);
  // ML2 (3.5): up to 3 trials that fit the task; each is shown by a fair coin seeded by (task, memory), the rest held
  const fit = searchMemory(items, t.text, { repoId: t.repo, status: "trial", limit: TRIALS_MAX }).map((h) => h.item);
  const shown = fit.filter((m) => trialShown(t.taskId, m.id));
  const held = fit.filter((m) => !trialShown(t.taskId, m.id)).map((m) => m.id);
  const empty = { text: "", tokens: estimateTokens(""), hash: sha256Tag("") };
  const block: MemoryBlock = memoryBlock(core, recall, shown) ?? { ...empty, core: [], recall: [], trials: [], raw_tokens: 0, stable: empty, dropped: { dup: [], budget: [] } };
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

/** ML5: the model call of the reflector (through the org's LLM proxy); it gets only the input built by reflectorInput. */
export type Reflect = (input: ReflectorInput) => Promise<unknown>;

export type ReflectionRun =
  | { ran: false; reason: "no_model" | "gate_closed" }
  | { ran: true; refused: "schema" | "unknown_id" | "unknown_evidence" | "model_error" | null; learned: MemoryItem[]; supported: string[]; downvoted: string[]; screened: LearnOutcome[] };

/**
 * ML5 (3.2 Д): after the templates, a model reflector may add lessons — only for an org whose recorded bench report of
 * the reflector shows it better (AC-5.4), from the harness's own data only (AC-5.1), as deltas code checks (AC-5.2)
 * and then screens like any lesson into trials (AC-5.3). Off without a model function. Never throws into the task.
 */
export async function reflectAfterVerdict(db: MemorySql, t: {
  org: string; user: string | null; repo: string; remote: string; taskType: string; verdict: VerdictFacts; verdictHash: string;
  notes: string | null; diff: { files: number; added: number; removed: number }; reflect?: Reflect;
}): Promise<ReflectionRun> {
  if (!t.reflect) return { ran: false, reason: "no_model" };
  if (!reflectorEnabled(await latestAblation(db, { org: t.org, scenario: REFLECTOR_SCENARIO }))) return { ran: false, reason: "gate_closed" };
  const v = t.verdict;
  const facts: AttemptFacts = { task_id: v.task_id, attempt: v.attempt, task_type: t.taskType, result: v.result, evidence: v.evidence, verdict_hash: t.verdictHash, usd: v.usage.usd };
  const user = t.user ?? NOBODY;
  const memories = (await loadMemory(db, { org: t.org, user, repo: t.repo, statuses: ["active", "trial"] })).filter((m) => m.scope === "project");
  const input = reflectorInput({ facts, agentLines: t.notes ? memoryFromNotes(t.notes) : [], diff: t.diff, memories });
  const none = { learned: [], supported: [], downvoted: [], screened: [] };
  let raw: unknown;
  try {
    raw = await t.reflect(input);
  } catch {
    return { ran: true, refused: "model_error", ...none };
  }
  const p = parseReflection(raw, input);
  if (!p.ok) return { ran: true, refused: p.reason, ...none };
  const reflection = reflectionCandidates(p.deltas, input);
  const facts0 = reflection.candidates.length > 0 ? await repoFacts(t.remote, v.base_sha).catch(() => null) : null;
  const r = await applyReflection(db, { org: t.org, user, repo: t.repo, facts, base: v.base_sha, repoFacts: facts0, createdBy: t.user, reflection });
  return { ran: true, refused: null, learned: r.learned, supported: r.supported, downvoted: r.downvoted, screened: r.refused };
}

/**
 * How the attempt ended goes on every memory that was in front of it (ML1), with what each exposure did (ML3): the
 * median attempts of the task type decide "helped", the attempt's failing signatures decide "harmed".
 */
export async function memoryOutcome(db: MemorySql, t: { org: string; repo: string; taskType: string; taskId: string; attempt: number; result: "VERIFIED" | "FAILED" | "UNKNOWN"; evidence: VerdictFacts["evidence"] }): Promise<void> {
  const median = t.result === "VERIFIED" ? await medianAttempts(db, { org: t.org, repo: t.repo, type: t.taskType }) : null;
  const failing = t.evidence.filter((e) => (e.status === "fail" || e.status === "unknown") && e.signature).map((e) => e.signature as string);
  await recordOutcome(db, { org: t.org, task_id: t.taskId, attempt: t.attempt, result: t.result, median, failing });
}

const clip = (s: string, n: number) => ([...s].length > n ? `${[...s].slice(0, n - 1).join("")}…` : s);

/**
 * ML3 (3.7): after the verdict the measured use moves the project's memories. The one move that makes a notice is an
 * active memory leaving the core for harm (4.2: "Спомен X навреди в 2 задачи и излезе от ядрото"); the rest is quiet.
 */
export async function utilityAfterVerdict(db: MemorySql, t: { org: string; user: string | null; repo: string; taskId: string; attempt: number }): Promise<UtilityChange[]> {
  const moves = await applyUtility(db, { org: t.org, user: t.user ?? NOBODY, repo: t.repo, now: new Date() });
  for (const m of moves.filter((x) => x.from === "active" && x.why === "harmed")) {
    const title = clip(`Спомен навреди в задачи и излезе от ядрото: ${m.text.replace(/\s+/g, " ")}`, 80);
    await enqueueOutbox(db, { org_id: t.org, kind: "web_push", idempotency_key: `push:memory:${m.id}:${t.taskId}:${t.attempt}`, payload: { item_id: m.id, kind: "memory_demoted", title } });
  }
  return moves;
}
