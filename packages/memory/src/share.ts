import { REACH_ORDER, hashJcs } from "@mandat/contract";
import type { BuiltinRoleName, MemoryItem, MemoryReach, MemoryShare, Sha256 } from "@mandat/contract";
import { scanMemory } from "./policy.js";
import { namedInText } from "./temporal.js";

// D-963, D-964 (docs/prd/memory-shared.md 4.1–4.3): the reach ladder personal → project → org → pack. A memory climbs one
// step at a time, by a person with the right role, and only when it is proven (or a person's own words). What crosses a
// boundary is scanned again and lands as a trial: trust never crosses with it. Pure functions; the store and RLS apply them.

/** The reach of a stored memory: the person's (user), a project's, none for a session note. */
export function reachOf(m: Pick<MemoryItem, "scope">): MemoryReach | null {
  return m.scope === "user" ? "personal" : m.scope === "project" ? "project" : null;
}

/** What an approval covers: sha256 of JCS {kind, text} — the same words, whatever id, counters or shelf they have. */
export const shareDigest = (m: Pick<MemoryItem, "kind" | "text">): Sha256 => hashJcs({ kind: m.kind, text: m.text });

export type ShareRefusal = "not_active" | "not_shareable" | "one_step" | "not_owner" | "role" | "unproven" | "names_private" | "scan";
export interface ShareAsk {
  item: MemoryItem;
  /** the person whose memory it is (user_id of the row); null for project memory */
  owner: string | null;
  /** where it is now; by default its stored reach (the org reach is not stored until MS2) */
  from?: MemoryReach;
  to: MemoryReach;
  actor: { user: string; role: BuiltinRoleName };
  /** the measured utility of the item in its current reach (D-916) */
  utility?: { utility: number; helped: number; harmed: number };
}

/** The people's words: never invalid by utility, and proof enough to climb (D-916). */
const PERSON = new Set<MemoryItem["source"]>(["human", "chat", "agent_session"]);
/** Who may share to each reach (personal → project is the owner's own act). */
const ROLES: Record<Exclude<MemoryReach, "personal" | "project">, readonly BuiltinRoleName[]> = { org: ["owner", "approver"], pack: ["owner"] };
const URL_OR_MAIL = /\bhttps?:\/\/\S+|\b[\w.+-]+@[\w-]+\.[\w.-]+\b/i;

/** The promotion bar of D-916: utility ≥ 0.6, at least 3 helped, none harmed. */
const proven = (u: ShareAsk["utility"]): boolean => u !== undefined && u.utility >= 0.6 && u.helped >= 3 && u.harmed === 0;

export function shareCheck(a: ShareAsk): { ok: true; from: MemoryReach; digest: Sha256 } | { ok: false; reason: ShareRefusal } {
  const m = a.item;
  const from = a.from ?? reachOf(m);
  if (m.kind === "episode" || from === null) return { ok: false, reason: "not_shareable" };
  if (m.status !== "active") return { ok: false, reason: "not_active" };
  if (REACH_ORDER.indexOf(a.to) !== REACH_ORDER.indexOf(from) + 1) return { ok: false, reason: "one_step" };
  if (a.to === "project") {
    if (a.owner === null || a.actor.user !== a.owner) return { ok: false, reason: "not_owner" };
  } else {
    if (!ROLES[a.to as "org" | "pack"].includes(a.actor.role)) return { ok: false, reason: "role" };
    if (!PERSON.has(m.source) && !proven(a.utility)) return { ok: false, reason: "unproven" };
  }
  if (a.to === "pack") {
    const named = namedInText(m.text);
    if (named.paths.length > 0 || named.scripts.length > 0 || URL_OR_MAIL.test(m.text)) return { ok: false, reason: "names_private" };
  }
  if (!scanMemory(m.text).ok) return { ok: false, reason: "scan" };
  return { ok: true, from, digest: shareDigest(m) };
}

/**
 * The copy an approved share lands as: a new trial with source "shared" and the share's provenance — none of the
 * origin's counters, pin or utility. A text that does not match the approved digest is refused (tampered).
 */
export function receiveShared(s: MemoryShare, origin: Pick<MemoryItem, "kind" | "text" | "entities" | "basis">, land: { id: string; scope: "user" | "project"; repo_id: string | null; now: string }): MemoryItem | { refused: "tampered" | "not_approved" } {
  if (s.status !== "approved") return { refused: "not_approved" };
  if (shareDigest(origin) !== s.digest) return { refused: "tampered" };
  return {
    id: land.id, scope: land.scope, kind: origin.kind, text: origin.text, status: "trial", source: "shared", basis: origin.basis,
    repo_id: land.repo_id, entities: [...origin.entities], pinned: false, uses: 0, last_used_at: null, created_at: land.now,
    invalid_at: null, superseded_by: null, provenance: { shared: { share_id: s.id, digest: s.digest, from: s.from } },
  };
}

/** Revoking a share: every live copy that came with this digest goes to the archive (undoable, nothing deleted). */
export function revocationPlan(items: readonly MemoryItem[], digest: Sha256): string[] {
  return items.filter((m) => m.provenance.shared?.digest === digest && m.status !== "archived" && m.status !== "invalid" && m.status !== "rejected").map((m) => m.id);
}
