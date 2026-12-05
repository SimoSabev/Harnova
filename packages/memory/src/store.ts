import { MemoryAblation, MemoryItem } from "@mandat/contract";
import type { MemoryNote, MemoryPatch, MemoryProvenance, MemorySource, MemoryStatus } from "@mandat/contract";
import type { RepoFacts } from "./temporal.js";
import type { AttemptFacts, Candidate, LearnRefusal } from "./learn.js";
import { DAY_CAP, anchorOf, capped, episodeText } from "./learn.js";
import type { ConsolidationPlan } from "./consolidate.js";
import { conflictsWith } from "./consolidate.js";
import { initialStatus, scanMemory } from "./policy.js";
import type { ScanReason } from "./policy.js";
import { entitiesOf, normalizeKey } from "./text.js";
import type { ExposureFact, Transition, Utility } from "./utility.js";
import { effectOf, nextStatus, utilityOf } from "./utility.js";
import { renderCore } from "./core.js";
import { goldenGate, sleepPlan } from "./sleep.js";
import type { ReflectorCandidate } from "./reflector.js";
import type { SleepPlanner } from "./sleep.js";

// D-400: the memory tables (supabase/migrations/*_memory.sql) as functions. The caller runs them as the server
// (service_role) after its own permission check; every function still keeps to the org and to the person's own
// user-scope memories. Every change is a memory_events row (the history the menu shows).

export interface MemorySql {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
}
export type Actor = `human:${string}` | "agent" | "worker" | "consolidation";

const TS = (c: string) => `to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const COLS = `m.id::text as id, m.scope, m.kind, m.text, m.status, m.source, m.basis, m.repo_id::text as repo_id, m.entities, m.pinned, m.uses,
  ${TS("m.last_used_at")} as last_used_at, ${TS("m.created_at")} as created_at, ${TS("m.invalid_at")} as invalid_at, m.superseded_by::text as superseded_by, m.provenance`;
// the person's view: their own user-scope memories and the org's project memories
const MINE = "m.org_id = $1::uuid and (m.scope = 'project' or m.user_id = $2::uuid)";

const toItem = (r: unknown): MemoryItem => MemoryItem.parse(r);

export async function loadMemory(sql: MemorySql, o: { org: string; user: string; repo?: string | null; statuses?: readonly MemoryStatus[] }): Promise<MemoryItem[]> {
  const params: unknown[] = [o.org, o.user];
  let where = MINE;
  if (o.repo) {
    params.push(o.repo);
    where += ` and (m.scope = 'user' or m.repo_id = $${params.length}::uuid)`;
  }
  if (o.statuses) {
    params.push([...o.statuses]);
    where += ` and m.status = any($${params.length}::text[])`;
  }
  const r = await sql.query(`select ${COLS} from public.memory_items m where ${where} order by m.created_at, m.id`, params);
  return r.rows.map(toItem);
}

async function one(sql: MemorySql, o: { org: string; user: string; id: string }): Promise<MemoryItem | null> {
  const r = await sql.query(`select ${COLS} from public.memory_items m where ${MINE} and m.id = $3::uuid`, [o.org, o.user, o.id]);
  return r.rows[0] ? toItem(r.rows[0]) : null;
}

async function event(sql: MemorySql, o: { org: string; id: string; action: string; actor: Actor; before?: unknown; after?: unknown; task_id?: string | null }): Promise<void> {
  await sql.query("insert into public.memory_events (org_id, item_id, action, actor, before, after, task_id) values ($1::uuid, $2::uuid, $3, $4, $5::jsonb, $6::jsonb, $7)", [
    o.org, o.id, o.action, o.actor, o.before === undefined ? null : JSON.stringify(o.before), o.after === undefined ? null : JSON.stringify(o.after), o.task_id ?? null,
  ]);
}

/** Makes the active memories a fresh one contradicts invalid (update on write); returns their ids. */
async function supersede(sql: MemorySql, org: string, user: string, fresh: MemoryItem, actor: Actor): Promise<string[]> {
  const shelf = await loadMemory(sql, { org, user, statuses: ["active"] });
  const old = conflictsWith(fresh, shelf);
  for (const id of old) {
    await sql.query("update public.memory_items set status = 'invalid', invalid_at = now(), superseded_by = $3::uuid, updated_at = now() where org_id = $1::uuid and id = $2::uuid", [org, id, fresh.id]);
    await event(sql, { org, id, action: "superseded", actor, after: { by: fresh.id } });
  }
  return old;
}

export type AddResult = { ok: true; item: MemoryItem; superseded: string[] } | { ok: false; reason: ScanReason | "duplicate" | "no_repo" };

export async function addMemory(sql: MemorySql, o: {
  org: string; user: string; note: MemoryNote; source: MemorySource; actor: Actor; provenance?: MemoryProvenance; exactSecrets?: readonly string[];
  /** the person who wrote it (default: user); null for an agent's proposal in a task nobody started */
  createdBy?: string | null;
  /** ML2: the harness's own record of an attempt (kind episode, active, never in an agent's block) */
  episode?: boolean;
  /** ML4: a convention a sleep generalized — a trial, and its "created" event carries the sleep's id (for "Върни") */
  sleep?: string;
}): Promise<AddResult> {
  const n = o.episode ? { ...o.note, kind: "episode" as const } : o.note;
  if (n.scope === "project" && !n.repo_id) return { ok: false, reason: "no_repo" };
  const scan = scanMemory(n.text, o.exactSecrets);
  if (!scan.ok) return scan;
  const same = await loadMemory(sql, { org: o.org, user: o.user, statuses: ["active", "pending", "trial"] });
  const key = normalizeKey(n.text);
  if (same.some((m) => m.scope === n.scope && m.repo_id === (n.scope === "project" ? (n.repo_id ?? null) : null) && normalizeKey(m.text) === key)) return { ok: false, reason: "duplicate" };
  const basis = o.source === "agent_session" || o.source === "agent_sandbox" ? n.basis : null;
  const status = o.episode ? "active" : o.sleep ? "trial" : initialStatus(o.source, basis);
  const r = await sql.query<{ id: string }>(
    `insert into public.memory_items (org_id, user_id, repo_id, scope, kind, text, status, source, basis, entities, provenance, created_by)
     values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, $10::text[], $11::jsonb, $12::uuid) returning id::text as id`,
    [o.org, n.scope === "user" ? o.user : null, n.scope === "project" ? n.repo_id : null, n.scope, n.kind, n.text, status, o.source, basis, entitiesOf(n.text), JSON.stringify(o.provenance ?? {}), o.createdBy === undefined ? o.user : o.createdBy],
  );
  const id = r.rows[0]?.id ?? "";
  await event(sql, { org: o.org, id, action: "created", actor: o.actor, after: { text: n.text, status, ...(o.sleep ? { sleep: o.sleep } : {}) }, task_id: o.provenance?.task_id ?? null });
  const item = await one(sql, { org: o.org, user: o.user, id });
  if (!item) throw new Error("memory insert lost");
  return { ok: true, item, superseded: status === "active" && !o.episode ? await supersede(sql, o.org, o.user, item, o.actor) : [] };
}

export type PatchResult = { ok: true; item: MemoryItem } | { ok: false; reason: ScanReason | "not_found" | "bad_state" };

const FROM: Record<Exclude<MemoryPatch["action"], "edit" | "pin">, readonly MemoryStatus[]> = {
  approve: ["pending", "trial"], reject: ["pending", "trial"], archive: ["active", "pending", "trial"], restore: ["archived", "rejected", "invalid"],
};
const TO = { approve: "active", reject: "rejected", archive: "archived", restore: "active" } as const;
const DONE = { approve: "approved", reject: "rejected", archive: "archived", restore: "restored" } as const;

export async function patchMemory(sql: MemorySql, o: { org: string; user: string; id: string; patch: MemoryPatch; actor: Actor; exactSecrets?: readonly string[] }): Promise<PatchResult> {
  const cur = await one(sql, o);
  if (!cur) return { ok: false, reason: "not_found" };
  const p = o.patch;
  if (p.action === "edit") {
    const text = p.text ?? cur.text;
    const scan = scanMemory(text, o.exactSecrets);
    if (!scan.ok) return scan;
    await sql.query("update public.memory_items set text = $3, kind = $4, entities = $5::text[], updated_at = now() where org_id = $1::uuid and id = $2::uuid", [o.org, o.id, text, p.kind ?? cur.kind, entitiesOf(text)]);
    await event(sql, { org: o.org, id: o.id, action: "edited", actor: o.actor, before: { text: cur.text, kind: cur.kind }, after: { text, kind: p.kind ?? cur.kind } });
  } else if (p.action === "pin") {
    await sql.query("update public.memory_items set pinned = $3, updated_at = now() where org_id = $1::uuid and id = $2::uuid", [o.org, o.id, p.pinned]);
    await event(sql, { org: o.org, id: o.id, action: p.pinned ? "pinned" : "unpinned", actor: o.actor });
  } else {
    if (!FROM[p.action].includes(cur.status)) return { ok: false, reason: "bad_state" };
    await sql.query("update public.memory_items set status = $3, invalid_at = null, updated_at = now() where org_id = $1::uuid and id = $2::uuid", [o.org, o.id, TO[p.action]]);
    await event(sql, { org: o.org, id: o.id, action: DONE[p.action], actor: o.actor, before: { status: cur.status } });
  }
  const item = await one(sql, o);
  if (!item) return { ok: false, reason: "not_found" };
  if (item.status === "active" && (p.action === "approve" || p.action === "restore" || p.action === "edit")) await supersede(sql, o.org, o.user, item, o.actor);
  return { ok: true, item };
}

/** Deletes a memory and its history (the person's right); false if it is not theirs to delete. */
export async function deleteMemory(sql: MemorySql, o: { org: string; user: string; id: string }): Promise<boolean> {
  const r = await sql.query("delete from public.memory_items m where " + MINE + " and m.id = $3::uuid returning m.id", [o.org, o.user, o.id]);
  return r.rows.length > 0;
}

export interface MemoryEvent { action: string; actor: string; before: unknown; after: unknown; task_id: string | null; at: string }

export async function memoryHistory(sql: MemorySql, o: { org: string; user: string; id: string }): Promise<MemoryEvent[]> {
  if (!(await one(sql, o))) return [];
  const r = await sql.query<MemoryEvent>(`select e.action, e.actor, e.before, e.after, e.task_id, ${TS("e.created_at")} as at from public.memory_events e where e.org_id = $1::uuid and e.item_id = $2::uuid order by e.id`, [o.org, o.id]);
  return r.rows;
}

/**
 * What memory cost a task attempt, and which memories were in its block (memory_exposures: slot and rank). Once per
 * (task, attempt). Being shown is not a use (ML1, П3): a memory gets a use only when the agent cites it.
 */
export async function recordUsage(sql: MemorySql, o: {
  org: string; task_id: string; attempt: number; core_tokens: number; recall_tokens: number; core: readonly string[]; recall: readonly string[]; hash: string | null;
  /** ML2: trials shown, and trials the coin held back (the comparison without them) */
  trials?: readonly string[]; held?: readonly string[];
}): Promise<void> {
  const r = await sql.query(
    "insert into public.memory_usage (org_id, task_id, attempt, core_tokens, recall_tokens, items, block_hash) values ($1::uuid, $2, $3, $4, $5, $6, $7) on conflict (task_id, attempt) do nothing returning id",
    [o.org, o.task_id, o.attempt, o.core_tokens, o.recall_tokens, o.core.length + o.recall.length, o.hash],
  );
  if (r.rows.length === 0) return;
  const rows = [
    ...o.core.map((id, i) => ({ id, slot: "core", rank: i })), ...o.recall.map((id, i) => ({ id, slot: "recall", rank: i })),
    ...(o.trials ?? []).map((id, i) => ({ id, slot: "trial", rank: i })), ...(o.held ?? []).map((id, i) => ({ id, slot: "held", rank: i })),
  ];
  if (rows.length === 0) return;
  await sql.query(
    `insert into public.memory_exposures (org_id, item_id, task_id, attempt, slot, rank)
     select $1::uuid, x.id, $2, $3, x.slot, x.rank from unnest($4::uuid[], $5::text[], $6::int[]) as x(id, slot, rank)
     on conflict do nothing`,
    [o.org, o.task_id, o.attempt, rows.map((x) => x.id), rows.map((x) => x.slot), rows.map((x) => x.rank)],
  );
}

export type ExposureSlot = "core" | "recall" | "trial" | "held" | "interview" | "session";

/** Memories shown outside a task: a search in the interview (by conversation) or in a person's own session. */
export async function recordExposures(sql: MemorySql, o: { org: string; ids: readonly string[]; slot: "interview"; conversation_id: string } | { org: string; ids: readonly string[]; slot: "session"; session: string }): Promise<void> {
  if (o.ids.length === 0) return;
  await sql.query(
    `insert into public.memory_exposures (org_id, item_id, conversation_id, session, slot, rank)
     select $1::uuid, x.id, $2, $3, $4, x.rank - 1 from unnest($5::uuid[]) with ordinality as x(id, rank)`,
    [o.org, o.slot === "interview" ? o.conversation_id : null, o.slot === "session" ? o.session : null, o.slot, [...o.ids]],
  );
}

const SHORT = /^[0-9a-f]{8}$/;

/**
 * The agent's "USED: m:<id>" lines for an attempt: an id of a memory in that attempt's block → cited, and the memory
 * gets a use (once per attempt). An unknown id, an id outside the block, or one two memories share → refused (AC-1.4).
 */
export async function recordCitations(sql: MemorySql, o: { org: string; task_id: string; attempt: number; cited: readonly string[] }): Promise<{ cited: number; refused: number }> {
  const asked = [...new Set(o.cited.map((c) => c.replace(/^m:/i, "").toLowerCase()))];
  const ok = asked.filter((c) => SHORT.test(c));
  let refused = asked.length - ok.length;
  if (ok.length === 0) return { cited: 0, refused };
  const shown = (await sql.query<{ item_id: string; cited: boolean }>(
    "select item_id::text as item_id, cited from public.memory_exposures where org_id = $1::uuid and task_id = $2 and attempt = $3", [o.org, o.task_id, o.attempt],
  )).rows;
  const fresh: string[] = [];
  for (const c of ok) {
    const match = shown.filter((x) => x.item_id.replace(/-/g, "").endsWith(c));
    const hit = match[0];
    if (match.length !== 1 || !hit) refused++;
    else if (!hit.cited) fresh.push(hit.item_id);
  }
  if (fresh.length > 0) {
    await sql.query("update public.memory_exposures set cited = true where org_id = $1::uuid and task_id = $2 and attempt = $3 and item_id = any($4::uuid[])", [o.org, o.task_id, o.attempt, fresh]);
    await markUsed(sql, o.org, fresh);
  }
  return { cited: fresh.length, refused };
}

/**
 * How the attempt ended, on every memory that was in front of it, and what each exposure did (ML3, 3.6): helped when
 * the task reached VERIFIED within the median attempts of its type, harmed when a cited memory names a path or script
 * a failing check names. `median` and `failing` come from the caller (the worker knows the task and the verdict).
 */
export async function recordOutcome(sql: MemorySql, o: { org: string; task_id: string; attempt: number; result: "VERIFIED" | "FAILED" | "UNKNOWN"; median?: number | null; failing?: readonly string[] }): Promise<void> {
  const rows = (await sql.query<{ id: string; slot: string; cited: boolean; text: string }>(
    `select e.id::text as id, e.slot, e.cited, m.text from public.memory_exposures e join public.memory_items m on m.id = e.item_id
      where e.org_id = $1::uuid and e.task_id = $2 and e.attempt = $3`, [o.org, o.task_id, o.attempt],
  )).rows;
  if (rows.length === 0) return;
  const fx = rows.map((r) => effectOf(r, { slot: r.slot, cited: r.cited, result: o.result, attempt: o.attempt, median: o.median ?? null, failing: o.failing ?? [] }));
  await sql.query(
    `update public.memory_exposures e set outcome = $2, helped = x.helped, harmed = x.harmed
       from unnest($3::bigint[], $4::real[], $5::boolean[]) as x(id, helped, harmed) where e.org_id = $1::uuid and e.id = x.id`,
    [o.org, o.result, rows.map((r) => r.id), fx.map((f) => f.helped), fx.map((f) => f.harmed)],
  );
}

/** The median attempt at which tasks of this type in this project reached VERIFIED (the last 50); null: none yet. */
export async function medianAttempts(sql: MemorySql, o: { org: string; repo: string; type: string }): Promise<number | null> {
  const xs = (await sql.query<{ attempt: number }>(
    "select attempt from public.tasks where org_id = $1::uuid and repo_id = $2::uuid and type = $3 and last_result = 'VERIFIED' order by created_at desc limit 50", [o.org, o.repo, o.type],
  )).rows.map((r) => Number(r.attempt)).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const m = Math.floor(xs.length / 2);
  return xs.length % 2 ? (xs[m] as number) : ((xs[m - 1] as number) + (xs[m] as number)) / 2;
}

/** The measured utility of memories from their task exposures (interview and session exposures carry no outcome). */
export async function utilityOfItems(sql: MemorySql, o: { org: string; ids: readonly string[]; now: Date }): Promise<Map<string, Utility>> {
  const out = new Map<string, Utility>();
  if (o.ids.length === 0) return out;
  const rows = (await sql.query<{ item_id: string; at: string; helped: number; harmed: boolean; slot: string }>(
    `select e.item_id::text as item_id, ${TS("e.created_at")} as at, e.helped, e.harmed, e.slot from public.memory_exposures e
      where e.org_id = $1::uuid and e.item_id = any($2::uuid[]) and e.task_id is not null and e.outcome is not null`, [o.org, [...o.ids]],
  )).rows;
  const by = new Map<string, ExposureFact[]>();
  for (const r of rows) by.set(r.item_id, [...(by.get(r.item_id) ?? []), { item_id: r.item_id, at: r.at, helped: Number(r.helped), harmed: r.harmed, held: r.slot === "held" }]);
  for (const id of o.ids) out.set(id, utilityOf(by.get(id) ?? [], o.now));
  return out;
}

export interface UtilityChange { id: string; text: string; source: MemorySource; from: MemoryStatus; to: MemoryStatus; why: Transition["why"]; utility: number }

/**
 * ML3 (3.7): the measured use moves memories — a helpful trial becomes active, a harmful active memory leaves the core as
 * a trial, a harmful trial becomes invalid, unhelpful or unseen trials and long-unused harness memories are archived.
 * A person's words are never archived or made invalid by this. Every move is a memory_events row by "worker".
 */
export async function applyUtility(sql: MemorySql, o: { org: string; user: string; repo: string; now: Date }): Promise<UtilityChange[]> {
  const items = await loadMemory(sql, { org: o.org, user: o.user, repo: o.repo, statuses: ["active", "trial"] });
  const util = await utilityOfItems(sql, { org: o.org, ids: items.map((m) => m.id), now: o.now });
  const out: UtilityChange[] = [];
  for (const m of items) {
    const u = util.get(m.id);
    const t = u ? nextStatus(m, u, o.now) : null;
    if (!u || !t) continue;
    const r = await sql.query(
      `update public.memory_items set status = $3, invalid_at = case when $3 = 'invalid' then now() else invalid_at end, updated_at = now()
        where org_id = $1::uuid and id = $2::uuid and status = $4 returning id`, [o.org, m.id, t.to, m.status],
    );
    if (r.rows.length === 0) continue;
    const action = t.to === "active" ? "promoted" : t.to === "archived" ? "archived" : "demoted";
    await event(sql, { org: o.org, id: m.id, action, actor: "worker", before: { status: m.status }, after: { status: t.to, why: t.why, utility: Math.round(u.utility * 1000) / 1000, helped: u.helped, harmed: u.harmed } });
    out.push({ id: m.id, text: m.text, source: m.source, from: m.status, to: t.to, why: t.why, utility: u.utility });
  }
  return out;
}

/** A memory a person cited in their own session (memory_used): a use, and the session exposure becomes cited. */
export async function recordSessionCitations(sql: MemorySql, o: { org: string; session: string; ids: readonly string[] }): Promise<{ cited: number; refused: number }> {
  const ids = [...new Set(o.ids)];
  const shown = new Set((await sql.query<{ item_id: string }>(
    "select distinct item_id::text as item_id from public.memory_exposures where org_id = $1::uuid and session = $2 and item_id::text = any($3::text[])", [o.org, o.session, ids],
  )).rows.map((r) => r.item_id));
  const fresh = (await sql.query<{ item_id: string }>(
    "update public.memory_exposures set cited = true where org_id = $1::uuid and session = $2 and item_id::text = any($3::text[]) and not cited returning item_id::text as item_id", [o.org, o.session, [...shown]],
  )).rows.map((r) => r.item_id);
  const once = [...new Set(fresh)];
  await markUsed(sql, o.org, once);
  return { cited: once.length, refused: ids.length - shown.size };
}

export interface Exposure { task_id: string | null; attempt: number | null; conversation_id: string | null; slot: ExposureSlot; cited: boolean; outcome: "VERIFIED" | "FAILED" | "UNKNOWN" | null; helped: number; harmed: boolean; at: string }

/** Where a memory was shown (newest first, at most 50): the detail in the menu (AC-1.6). */
export async function memoryExposures(sql: MemorySql, o: { org: string; user: string; id: string }): Promise<Exposure[]> {
  if (!(await one(sql, o))) return [];
  const r = await sql.query<Exposure>(
    `select e.task_id, e.attempt, e.conversation_id, e.slot, e.cited, e.outcome, e.helped::float8 as helped, e.harmed, ${TS("e.created_at")} as at
       from public.memory_exposures e where e.org_id = $1::uuid and e.item_id = $2::uuid and e.slot <> 'session' order by e.id desc limit 50`, [o.org, o.id],
  );
  return r.rows;
}

export interface LoopStats {
  shown: number; tasks: number; cited: number; citedPct: number;
  /** ML3: of the task exposures with a verdict (held ones aside), the share that helped */
  helpedPct: number;
  /** ML3: the last 7 days — lessons learned (trials from the harness or a sandbox), promoted, demoted */
  week: { learned: number; promoted: number; demoted: number };
}

/** The "Loop" strip: in the last days, how often memory was shown, in how many task attempts, how often cited and helped. */
export async function loopStats(sql: MemorySql, o: { org: string; days: number }): Promise<LoopStats> {
  const r = await sql.query<{ shown: number; tasks: number; cited: number; in_tasks: number; judged: number; helped: number }>(
    `select count(*)::int as shown, count(distinct (task_id, attempt)) filter (where task_id is not null)::int as tasks,
            count(*) filter (where cited and task_id is not null)::int as cited, count(*) filter (where task_id is not null)::int as in_tasks,
            count(*) filter (where task_id is not null and outcome is not null and slot <> 'held')::int as judged,
            count(*) filter (where task_id is not null and slot <> 'held' and helped > 0)::int as helped
       from public.memory_exposures where org_id = $1::uuid and created_at > now() - make_interval(days => $2)`, [o.org, o.days],
  );
  const w = (await sql.query<{ learned: number; promoted: number; demoted: number }>(
    `select count(*) filter (where e.action = 'created' and m.source in ('harness', 'agent_sandbox') and m.kind <> 'episode')::int as learned,
            count(*) filter (where e.action = 'promoted')::int as promoted, count(*) filter (where e.action = 'demoted')::int as demoted
       from public.memory_events e join public.memory_items m on m.id = e.item_id
      where e.org_id = $1::uuid and e.created_at > now() - interval '7 days'`, [o.org],
  )).rows[0] ?? { learned: 0, promoted: 0, demoted: 0 };
  const x = r.rows[0] ?? { shown: 0, tasks: 0, cited: 0, in_tasks: 0, judged: 0, helped: 0 };
  return {
    shown: x.shown, tasks: x.tasks, cited: x.cited, citedPct: x.in_tasks === 0 ? 0 : Math.round((x.cited / x.in_tasks) * 100),
    helpedPct: x.judged === 0 ? 0 : Math.round((x.helped / x.judged) * 100), week: { learned: w.learned, promoted: w.promoted, demoted: w.demoted },
  };
}

/** A memory got a use (cited by the agent of a task or a person's session; more used ranks higher). */
export async function markUsed(sql: MemorySql, org: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await sql.query("update public.memory_items set uses = uses + 1, last_used_at = now() where org_id = $1::uuid and id = any($2::uuid[])", [org, [...ids]]);
}

export async function usageRows(sql: MemorySql, org: string, limit = 50): Promise<{ task_id: string; core_tokens: number; recall_tokens: number; items: number }[]> {
  const r = await sql.query<{ task_id: string; core_tokens: number; recall_tokens: number; items: number }>(
    "select task_id, core_tokens, recall_tokens, items from public.memory_usage where org_id = $1::uuid order by id desc limit $2", [org, limit],
  );
  return r.rows;
}

/** Applies duplicates (archive → the kept one) and contradictions (invalid → the newer one); stale stays a suggestion. */
export async function applyConsolidation(sql: MemorySql, o: { org: string; plan: ConsolidationPlan }): Promise<{ merged: number; superseded: number }> {
  let merged = 0;
  let superseded = 0;
  for (const d of o.plan.duplicates) {
    const r = await sql.query("update public.memory_items set status = 'archived', superseded_by = $3::uuid, updated_at = now() where org_id = $1::uuid and id = $2::uuid and status = 'active' returning id", [o.org, d.drop, d.keep]);
    if (r.rows.length === 0) continue;
    merged++;
    await event(sql, { org: o.org, id: d.drop, action: "merged", actor: "consolidation", after: { into: d.keep } });
  }
  for (const s of o.plan.supersede) {
    const r = await sql.query("update public.memory_items set status = 'invalid', invalid_at = now(), superseded_by = $3::uuid, updated_at = now() where org_id = $1::uuid and id = $2::uuid and status = 'active' returning id", [o.org, s.old, s.by]);
    if (r.rows.length === 0) continue;
    superseded++;
    await event(sql, { org: o.org, id: s.old, action: "superseded", actor: "consolidation", after: { by: s.by } });
  }
  return { merged, superseded };
}

export type LearnOutcome = { text: string; reason: ScanReason | LearnRefusal };

/**
 * ML2 (3.3): the lessons of one attempt become trials. In order: the attempt cap (3, by trust), the scanner, the anchor
 * at the task's base commit, a duplicate of an active or trial project memory (→ support on it, no new row), the day
 * cap of the project (10). Provenance is required: task, attempt, the verdict's hash, the source, the evidence.
 */
export async function learnLessons(sql: MemorySql, o: {
  org: string; user: string; repo: string; facts: AttemptFacts; base: string; candidates: readonly Candidate[];
  repoFacts: (RepoFacts & { blobs?: ReadonlyMap<string, string> }) | null; createdBy: string | null; exactSecrets?: readonly string[];
}): Promise<{ learned: MemoryItem[]; supported: string[]; refused: LearnOutcome[] }> {
  const refused: LearnOutcome[] = [];
  const learned: MemoryItem[] = [];
  const supported: string[] = [];
  const { keep, over } = capped(o.candidates);
  for (const c of over) refused.push({ text: c.text, reason: "cap" });
  const day = (await sql.query<{ n: number }>(
    "select count(*)::int as n from public.memory_items where org_id = $1::uuid and repo_id = $2::uuid and source in ('harness', 'agent_sandbox') and kind <> 'episode' and created_at > now() - interval '1 day'",
    [o.org, o.repo],
  )).rows[0]?.n ?? 0;
  let room = DAY_CAP - day;
  const shelf = (await loadMemory(sql, { org: o.org, user: o.user, repo: o.repo, statuses: ["active", "trial", "pending"] })).filter((m) => m.scope === "project" && m.kind !== "episode");
  for (const c of keep) {
    const scan = scanMemory(c.text, o.exactSecrets);
    if (!scan.ok) {
      refused.push({ text: c.text, reason: scan.reason });
      continue;
    }
    // a repo that cannot be read here (not a local mirror): the harness's own lessons pass unanchored, the agent's
    // lines that name a path or a script cannot be checked and are refused
    // (a model reflector's lessons are checked like the agent's: they are not the harness's own words)
    const anchor = o.repoFacts === null && c.from !== "agent" && c.from !== "reflector" ? ({ ok: true, files: {} } as const) : anchorOf(c.text, o.repoFacts);
    if (!anchor.ok) {
      refused.push({ text: c.text, reason: "unanchored" });
      continue;
    }
    const twin = shelf.find((m) => normalizeKey(m.text) === normalizeKey(c.text));
    if (twin) {
      await event(sql, { org: o.org, id: twin.id, action: "supported", actor: "worker", after: { from: c.from, attempt: o.facts.attempt }, task_id: o.facts.task_id });
      supported.push(twin.id);
      continue;
    }
    if (room <= 0) {
      refused.push({ text: c.text, reason: "cap" });
      continue;
    }
    const provenance: MemoryProvenance = {
      task_id: o.facts.task_id, attempt: o.facts.attempt, verdict_hash: o.facts.verdict_hash, learned_from: c.from,
      ...(c.evidence.length > 0 ? { evidence: c.evidence.slice(0, 3) } : {}),
      ...(Object.keys(anchor.files).length > 0 && /^[0-9a-f]{40}$/.test(o.base) ? { anchor: { commit: o.base, files: anchor.files } } : {}),
    };
    const r = await addMemory(sql, {
      org: o.org, user: o.user, note: { text: c.text, kind: c.kind, scope: "project", basis: "observed", repo_id: o.repo },
      source: c.from === "agent" ? "agent_sandbox" : "harness", actor: c.from === "agent" ? "agent" : "worker", provenance, createdBy: o.createdBy,
      ...(o.exactSecrets ? { exactSecrets: o.exactSecrets } : {}),
    });
    if (!r.ok) {
      refused.push({ text: c.text, reason: r.reason === "duplicate" || r.reason === "no_repo" ? "cap" : r.reason });
      continue;
    }
    learned.push(r.item);
    shelf.push(r.item);
    room--;
  }
  return { learned, supported, refused };
}

/** ML2: the harness's own record of a finished attempt (one per attempt; no text from files, the web or the agent). */
export async function writeEpisode(sql: MemorySql, o: { org: string; user: string; repo: string; facts: AttemptFacts; createdBy: string | null }): Promise<MemoryItem | null> {
  const r = await addMemory(sql, {
    org: o.org, user: o.user, note: { text: episodeText(o.facts), kind: "episode", scope: "project", basis: "observed", repo_id: o.repo },
    source: "harness", actor: "worker", episode: true, createdBy: o.createdBy,
    provenance: { task_id: o.facts.task_id, attempt: o.facts.attempt, verdict_hash: o.facts.verdict_hash },
  });
  return r.ok ? r.item : null;
}

/** ML3 (AC-3.6): a bench ablation report of memory, kept for the Memory screen (never deleted by Mandat). */
export async function saveAblation(sql: MemorySql, o: { org: string; repo: string | null; report: MemoryAblation }): Promise<void> {
  const r = MemoryAblation.parse(o.report);
  await sql.query("insert into public.memory_ablations (org_id, repo_id, report, better) values ($1::uuid, $2::uuid, $3::jsonb, $4)", [o.org, o.repo, JSON.stringify(r), r.better]);
}

/** The newest ablation report of the org (of one scenario, when given) with its time; null: none run yet (a broken row reads as none). */
export async function latestAblation(sql: MemorySql, o: { org: string; scenario?: string }): Promise<(MemoryAblation & { at: string }) | null> {
  const row = (await sql.query<{ report: unknown; at: string }>(
    `select report, ${TS("created_at")} as at from public.memory_ablations where org_id = $1::uuid and ($2::text is null or report ->> 'scenario' = $2) order by id desc limit 1`, [o.org, o.scenario ?? null],
  )).rows[0];
  if (!row) return null;
  const p = MemoryAblation.safeParse(typeof row.report === "string" ? JSON.parse(row.report) : row.report);
  return p.success ? { ...p.data, at: row.at } : null;
}

export interface SleepCounts { moves: number; promoted: number; demoted: number; archived: number; generalized: number; children: number; stale: number }
export interface SleepRow { id: string; repo_id: string; status: "applied" | "refused" | "undone"; core_before: string; core_after: string; counts: Partial<SleepCounts>; reason: string | null; at: string; undone_at: string | null }

/**
 * ML4 (3.4): one night's sleep of a project's memory. The golden gate runs first on the same planner: under D-401's
 * thresholds the sleep is refused whole (a row says why) and nothing changes. Otherwise its moves, conventions and
 * merged children are written, every event carrying the sleep's id, and the row keeps the core hash before and after.
 */
export async function runSleep(sql: MemorySql, o: { org: string; user: string; repo: string; facts: RepoFacts | null; now: Date; planner?: SleepPlanner }): Promise<{ id: string; status: "applied" | "refused"; counts: SleepCounts; core_before: string; core_after: string; reason?: string }> {
  const planner = o.planner ?? sleepPlan;
  const items = await loadMemory(sql, { org: o.org, user: o.user, repo: o.repo, statuses: ["active", "trial"] });
  const utility = await utilityOfItems(sql, { org: o.org, ids: items.map((m) => m.id), now: o.now });
  const plan = planner(items, { repo: o.repo, utility, facts: o.facts, now: o.now });
  const counts: SleepCounts = { moves: 0, promoted: 0, demoted: 0, archived: 0, generalized: 0, children: 0, stale: plan.stale.length };
  const gate = goldenGate(planner);
  if (!gate.ok) {
    const g = gate.result;
    const reason = `golden set under D-401: recall@5 ${g.recallAt5.toFixed(2)}, updates ${g.updates.toFixed(2)}, abstain ${g.abstain.toFixed(2)}`;
    const r = await sql.query<{ id: string }>(
      "insert into public.memory_sleeps (org_id, repo_id, status, core_before, core_after, counts, reason) values ($1::uuid, $2::uuid, 'refused', $3, $3, $4::jsonb, $5) returning id::text as id",
      [o.org, o.repo, plan.coreBefore, JSON.stringify(counts), reason],
    );
    return { id: r.rows[0]?.id ?? "", status: "refused", counts, core_before: plan.coreBefore, core_after: plan.coreBefore, reason };
  }
  const id = (await sql.query<{ id: string }>(
    "insert into public.memory_sleeps (org_id, repo_id, status, core_before, core_after) values ($1::uuid, $2::uuid, 'applied', $3, $3) returning id::text as id", [o.org, o.repo, plan.coreBefore],
  )).rows[0]?.id ?? "";
  const byId = new Map(items.map((m) => [m.id, m]));
  for (const mv of plan.moves) {
    const r = await sql.query(
      `update public.memory_items set status = $3, invalid_at = case when $3 = 'invalid' then now() else invalid_at end, updated_at = now()
        where org_id = $1::uuid and id = $2::uuid and status = $4 returning id`, [o.org, mv.id, mv.to, mv.from],
    );
    if (r.rows.length === 0) continue;
    const action = mv.to === "active" ? "promoted" : mv.to === "archived" ? "archived" : "demoted";
    await event(sql, { org: o.org, id: mv.id, action, actor: "consolidation", before: { status: mv.from, superseded_by: byId.get(mv.id)?.superseded_by ?? null }, after: { status: mv.to, why: mv.why, sleep: id } });
    counts.moves++;
    if (action === "promoted") counts.promoted++;
    else if (action === "archived") counts.archived++;
    else counts.demoted++;
  }
  for (const g of plan.generalize) {
    const add = await addMemory(sql, { org: o.org, user: o.user, note: { text: g.text, kind: "convention", scope: "project", basis: "observed", repo_id: o.repo }, source: "consolidation", actor: "consolidation", provenance: { evidence: g.evidence }, createdBy: null, sleep: id });
    if (!add.ok) continue;
    counts.generalized++;
    for (const c of g.children) {
      const was = byId.get(c);
      const r = await sql.query("update public.memory_items set status = 'archived', superseded_by = $3::uuid, updated_at = now() where org_id = $1::uuid and id = $2::uuid and status in ('active', 'trial') returning id", [o.org, c, add.item.id]);
      if (r.rows.length === 0 || !was) continue;
      await event(sql, { org: o.org, id: c, action: "merged", actor: "consolidation", before: { status: was.status, superseded_by: was.superseded_by }, after: { into: add.item.id, sleep: id } });
      counts.children++;
    }
  }
  const after = renderCore((await loadMemory(sql, { org: o.org, user: o.user, repo: o.repo, statuses: ["active"] })).filter((m) => !plan.stale.some((s) => s.id === m.id)), o.repo, undefined,
    new Map([...(await utilityOfItems(sql, { org: o.org, ids: items.map((m) => m.id), now: o.now }))].map(([k, u]) => [k, u.utility]))).hash;
  await sql.query("update public.memory_sleeps set core_after = $2, counts = $3::jsonb where id = $1::uuid", [id, after, JSON.stringify(counts)]);
  return { id, status: "applied", counts, core_before: plan.coreBefore, core_after: after };
}

/** "Върни" on a sleep: every event of it reversed, newest first — moved and merged memories get their old status back, its conventions are archived. */
export async function undoSleep(sql: MemorySql, o: { org: string; id: string }): Promise<{ ok: true; restored: number } | { ok: false; reason: "not_applied" }> {
  const row = (await sql.query<{ status: string }>("select status from public.memory_sleeps where org_id = $1::uuid and id = $2::uuid", [o.org, o.id])).rows[0];
  if (row?.status !== "applied") return { ok: false, reason: "not_applied" };
  const evs = (await sql.query<{ item_id: string; action: string; before: { status?: MemoryStatus; superseded_by?: string | null } | null }>(
    "select item_id::text as item_id, action, before from public.memory_events where org_id = $1::uuid and after ->> 'sleep' = $2 order by id desc", [o.org, o.id],
  )).rows;
  let restored = 0;
  for (const e of evs) {
    if (e.action === "created") {
      await sql.query("update public.memory_items set status = 'archived', updated_at = now() where org_id = $1::uuid and id = $2::uuid", [o.org, e.item_id]);
      await event(sql, { org: o.org, id: e.item_id, action: "archived", actor: "consolidation", after: { undo: o.id } });
    } else if (e.before?.status) {
      await sql.query(
        `update public.memory_items set status = $3, superseded_by = $4::uuid, invalid_at = case when $3 = 'invalid' then invalid_at else null end, updated_at = now() where org_id = $1::uuid and id = $2::uuid`,
        [o.org, e.item_id, e.before.status, e.before.superseded_by ?? null],
      );
      await event(sql, { org: o.org, id: e.item_id, action: "restored", actor: "consolidation", after: { status: e.before.status, undo: o.id } });
    } else continue;
    restored++;
  }
  await sql.query("update public.memory_sleeps set status = 'undone', undone_at = now() where id = $1::uuid", [o.id]);
  return { ok: true, restored };
}

/** The sleeps of an org (or one project), newest first: the "Научено" chronicle of the Memory screen. */
export async function listSleeps(sql: MemorySql, o: { org: string; repo?: string; limit?: number }): Promise<SleepRow[]> {
  const r = await sql.query<SleepRow>(
    `select id::text as id, repo_id::text as repo_id, status, core_before, core_after, counts, reason, ${TS("created_at")} as at, ${TS("undone_at")} as undone_at
       from public.memory_sleeps where org_id = $1::uuid and ($2::uuid is null or repo_id = $2::uuid) order by created_at desc, id desc limit $3`,
    [o.org, o.repo ?? null, Math.min(100, o.limit ?? 20)],
  );
  return r.rows;
}

/**
 * ML5 AC-5.3: what a model reflector wrote, through the same screen as every lesson (learnLessons: scanner, anchor,
 * caps → trials). An UPDATE is a new trial; the memory it would replace keeps its status and gets a "downvoted" event,
 * as a DOWNVOTE does — a signal in the history, never a move by itself.
 */
export async function applyReflection(sql: MemorySql, o: {
  org: string; user: string; repo: string; facts: AttemptFacts; base: string; repoFacts: (RepoFacts & { blobs?: ReadonlyMap<string, string> }) | null; createdBy: string | null;
  reflection: { candidates: readonly ReflectorCandidate[]; downvotes: readonly { id: string; evidence: string[] }[]; refused: readonly LearnOutcome[] }; exactSecrets?: readonly string[];
}): Promise<{ learned: MemoryItem[]; supported: string[]; refused: LearnOutcome[]; downvoted: string[] }> {
  const r = await learnLessons(sql, { org: o.org, user: o.user, repo: o.repo, facts: o.facts, base: o.base, candidates: o.reflection.candidates, repoFacts: o.repoFacts, createdBy: o.createdBy, ...(o.exactSecrets ? { exactSecrets: o.exactSecrets } : {}) });
  const downvoted: string[] = [];
  const own = async (id: string) => (await sql.query("select 1 from public.memory_items where org_id = $1::uuid and id = $2::uuid and (repo_id = $3::uuid or repo_id is null) and scope = 'project'", [o.org, id, o.repo])).rows.length > 0;
  for (const c of o.reflection.candidates) {
    const made = c.updates ? r.learned.find((m) => m.text === c.text) : undefined;
    if (!c.updates || !made || !(await own(c.updates))) continue;
    await event(sql, { org: o.org, id: c.updates, action: "downvoted", actor: "worker", after: { by: made.id, from: "reflector", evidence: c.evidence }, task_id: o.facts.task_id });
    downvoted.push(c.updates);
  }
  for (const d of o.reflection.downvotes) {
    if (!(await own(d.id))) continue;
    await event(sql, { org: o.org, id: d.id, action: "downvoted", actor: "worker", after: { from: "reflector", evidence: d.evidence }, task_id: o.facts.task_id });
    downvoted.push(d.id);
  }
  return { ...r, refused: [...o.reflection.refused, ...r.refused], downvoted };
}
