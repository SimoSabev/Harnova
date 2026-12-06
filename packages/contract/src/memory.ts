import { z } from "zod";
import { TaskId } from "./schemas.js";

// D-400: Mandat's memory. Facts and preferences with provenance, written by trust level; rules and permissions never
// live here (they stay proposals with approval, PRD-9). The agent sees only the memory block of its contract.

/**
 * Token budgets: the frozen core (user, project), one recall (the slice picked for a task or a search) and, D-961, the
 * whole block an agent gets (core + recall + trials) — condensation cuts to it.
 */
export const MEMORY_BUDGET = Object.freeze({ user: 500, project: 800, recall: 1500, block: 2400 });
export const MEMORY_TEXT_MAX = 500;
/** The rendered memory block of an agent contract (core + recall, with headers) never exceeds this. */
export const MEMORY_BLOCK_MAX = 12_000;

export const MemoryScope = z.enum(["user", "project", "session"]);
export type MemoryScope = z.infer<typeof MemoryScope>;
export const MemoryKind = z.enum(["preference", "convention", "command", "pitfall", "fact", "note", "episode"]);
export type MemoryKind = z.infer<typeof MemoryKind>;
/**
 * who wrote it: the person (menu, "запомни:" in a task), an agent in a session, an agent in the sandbox, consolidation,
 * the harness itself (ML2: templates from its verdict, fail→pass pairs, episodes — only fields it produced), a copy shared
 * from another reach (D-964: never trusted like its origin — it proves itself again where it lands)
 */
export const MemorySource = z.enum(["human", "chat", "agent_session", "agent_sandbox", "consolidation", "harness", "shared"]);
export type MemorySource = z.infer<typeof MemorySource>;
/** an agent's ground: the person said it, or it read it in files, the web, an MCP or a tool's output */
export const MemoryBasis = z.enum(["user_said", "observed"]);
export type MemoryBasis = z.infer<typeof MemoryBasis>;
/** ML2: trial ("проба") — a lesson the harness or a sandbox agent proposed; shown as unconfirmed until it proves useful */
export const MemoryStatus = z.enum(["active", "pending", "trial", "rejected", "invalid", "archived"]);
export type MemoryStatus = z.infer<typeof MemoryStatus>;

export const MemoryText = z.string().trim().min(3).max(MEMORY_TEXT_MAX);
const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const Instant = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/);
const Entity = z.string().min(1).max(80);
const Digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);

/**
 * D-963 (docs/prd/memory-shared.md 4.1): how far a memory reaches — the person, a project, the team (org), a public pack.
 * A memory climbs one step at a time and only by a person with the right role.
 */
export const REACH_ORDER = Object.freeze(["personal", "project", "org", "pack"] as const);
export const MemoryReach = z.enum(REACH_ORDER);
export type MemoryReach = z.infer<typeof MemoryReach>;

/** ML2: where a learned lesson came from (А verdict template, Б fail→pass pair, В the agent's line, Г a person's label) */
export const LearnedFrom = z.enum(["verdict", "pair", "agent", "human", "reflector"]);
export type LearnedFrom = z.infer<typeof LearnedFrom>;

export const MemoryProvenance = z
  .object({
    task_id: TaskId.optional(),
    session: z.string().max(80).optional(),
    note: z.string().max(200).optional(),
    // ML2: a learned lesson always carries the attempt, the verdict's hash, its source and the evidence it stands on
    attempt: z.number().int().min(1).optional(),
    verdict_hash: z.string().regex(/^sha256:[0-9a-f]{64}$/).optional(),
    learned_from: LearnedFrom.optional(),
    evidence: z.array(z.string().max(120)).max(3).optional(),
    /** the commit it was checked against and the blob (12 hex) of each file it names */
    anchor: z.object({ commit: z.string().regex(/^[0-9a-f]{40}$/), files: z.record(z.string().max(160), z.string().regex(/^[0-9a-f]{12}$/)) }).strict().optional(),
    /** D-964: a received copy — the share it came by, the approved digest of its text and the reach it came from */
    shared: z.object({ share_id: Uuid, digest: Digest, from: MemoryReach }).strict().optional(),
  })
  .strict();
export type MemoryProvenance = z.infer<typeof MemoryProvenance>;

export const MemoryItem = z
  .object({
    id: Uuid,
    scope: MemoryScope,
    kind: MemoryKind,
    text: MemoryText,
    status: MemoryStatus,
    source: MemorySource,
    basis: MemoryBasis.nullable(),
    repo_id: Uuid.nullable(),
    entities: z.array(Entity).max(20),
    pinned: z.boolean(),
    uses: z.number().int().min(0),
    last_used_at: Instant.nullable(),
    created_at: Instant,
    invalid_at: Instant.nullable(),
    superseded_by: Uuid.nullable(),
    provenance: MemoryProvenance,
  })
  .strict();
export type MemoryItem = z.infer<typeof MemoryItem>;

/** A new memory from a person or an agent. Session notes are not stored (they live in the session only). */
export const MemoryNote = z
  .object({
    text: MemoryText,
    kind: MemoryKind,
    scope: MemoryScope.exclude(["session"]),
    basis: MemoryBasis.default("observed"),
    repo_id: Uuid.optional(),
  })
  .strict();
export type MemoryNote = z.infer<typeof MemoryNote>;

export const MemorySearch = z
  .object({ q: z.string().trim().min(1).max(200), scope: MemoryScope.optional(), repo_id: Uuid.optional(), limit: z.number().int().min(1).max(20).default(8) })
  .strict();
export type MemorySearch = z.infer<typeof MemorySearch>;

export const MemoryPatch = z.discriminatedUnion("action", [
  z.object({ action: z.literal("edit"), text: MemoryText.optional(), kind: MemoryKind.optional() }).strict().refine((p) => p.text !== undefined || p.kind !== undefined, "nothing to edit"),
  z.object({ action: z.literal("approve") }).strict(), // pending or trial → active (a person's word)
  z.object({ action: z.literal("reject") }).strict(),
  z.object({ action: z.literal("archive") }).strict(),
  z.object({ action: z.literal("restore") }).strict(),
  z.object({ action: z.literal("pin"), pinned: z.boolean() }).strict(),
]);
export type MemoryPatch = z.infer<typeof MemoryPatch>;

/**
 * ML3 (docs/prd/memory-loop.md 3.6, AC-3.6): the bench ablation of memory. The same pair of tasks with a repeated trap
 * runs with the project's memory and without it; each arm is measured on the second task of the pair.
 */
export const AblationArm = z
  .object({
    rounds: z.number().int().min(0).max(20),
    usd: z.number().min(0).max(1000),
    verified: z.boolean(),
    false_verified: z.boolean(),
    ms: z.number().int().min(0),
  })
  .strict();
export type AblationArm = z.infer<typeof AblationArm>;

export const MemoryAblation = z
  .object({
    scenario: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
    with: AblationArm,
    without: AblationArm,
    /** fewer rounds, not more $ (strictly fewer when $ was spent), VERIFIED not lower, no false VERIFIED with memory */
    better: z.boolean(),
    why: z.array(z.string().max(120)).max(8),
    /** D-965: the block of the "with" arm — tokens without condensation, after it, and its stable (cacheable) part */
    tokens: z
      .object({ raw: z.number().int().min(0), condensed: z.number().int().min(0), stable: z.number().int().min(0) })
      .strict()
      .refine((t) => t.condensed <= t.raw && t.stable <= t.condensed, "condensed ≤ raw and stable ≤ condensed")
      .optional(),
  })
  .strict();
export type MemoryAblation = z.infer<typeof MemoryAblation>;

/**
 * ML5 (docs/prd/memory-loop.md 3.2 Д, AC-5.1): what a model reflector may see — the harness's own data only: the
 * verdict, its evidence (each with an id the deltas cite), the agent's "MEMORY:" lines, the size of the diff and the
 * project's memories it may update. Never a file of the repo, never the web; an extra field is refused.
 */
export const ReflectorInput = z
  .object({
    task_type: z.string().max(30),
    attempt: z.number().int().min(1).max(50),
    result: z.enum(["VERIFIED", "FAILED", "UNKNOWN"]),
    evidence: z.array(z.object({ id: z.string().regex(/^e\d{1,2}$/), detector: z.string().max(40), status: z.string().max(20), signature: z.string().max(120).optional() }).strict()).max(40),
    agent_lines: z.array(z.string().max(500)).max(10),
    diff: z.object({ files: z.number().int().min(0), added: z.number().int().min(0), removed: z.number().int().min(0) }).strict(),
    memories: z.array(z.object({ id: Uuid, kind: MemoryKind, text: z.string().max(2000) }).strict()).max(30),
  })
  .strict();
export type ReflectorInput = z.infer<typeof ReflectorInput>;

const DeltaEvidence = z.array(z.string().regex(/^e\d{1,2}$/)).min(1).max(3);
const DeltaText = z.string().trim().min(3).max(500);

/** AC-5.2: a reflector writes only these deltas, each citing evidence ids from its input; code applies them. */
export const ReflectorDelta = z.discriminatedUnion("op", [
  z.object({ op: z.literal("ADD"), kind: z.enum(["pitfall", "command", "fact", "convention"]), text: DeltaText, evidence: DeltaEvidence }).strict(),
  z.object({ op: z.literal("UPDATE"), id: Uuid, text: DeltaText, evidence: DeltaEvidence }).strict(),
  z.object({ op: z.literal("DOWNVOTE"), id: Uuid, evidence: DeltaEvidence }).strict(),
]);
export type ReflectorDelta = z.infer<typeof ReflectorDelta>;

export const ReflectorOutput = z.object({ deltas: z.array(ReflectorDelta).max(3) }).strict();
export type ReflectorOutput = z.infer<typeof ReflectorOutput>;

/**
 * D-964 (docs/prd/memory-shared.md 4.2): a memory shared one reach up. The digest is sha256(JCS {kind, text}) of what was
 * approved; a copy whose text does not match it is refused. Revoking archives every copy with that digest. personal →
 * project names the project it goes to; no other step does.
 */
export const MemoryShareStatus = z.enum(["proposed", "approved", "refused", "revoked"]);
export type MemoryShareStatus = z.infer<typeof MemoryShareStatus>;
const Actor = z.string().regex(/^(human|harness):[\w-]{1,64}$/);

export const MemoryShare = z
  .object({
    id: Uuid,
    item_id: Uuid,
    from: MemoryReach,
    to: MemoryReach,
    repo_id: Uuid.nullable(),
    digest: Digest,
    requested_by: Actor,
    approved_by: Actor.nullable(),
    status: MemoryShareStatus,
    created_at: Instant,
    decided_at: Instant.nullable(),
    revoked_at: Instant.nullable(),
  })
  .strict()
  .refine((s) => REACH_ORDER.indexOf(s.to) === REACH_ORDER.indexOf(s.from) + 1, { message: "one step up only", path: ["to"] })
  .refine((s) => (s.from === "personal") === (s.repo_id !== null), { message: "only personal → project names a project", path: ["repo_id"] })
  .refine((s) => (s.status === "proposed") === (s.decided_at === null), { message: "a decision has a time", path: ["decided_at"] })
  .refine((s) => (s.status === "approved" || s.status === "revoked") === (s.approved_by !== null), { message: "approved and revoked carry the approver", path: ["approved_by"] })
  .refine((s) => (s.status === "revoked") === (s.revoked_at !== null), { message: "revoked carries its time", path: ["revoked_at"] });
export type MemoryShare = z.infer<typeof MemoryShare>;
