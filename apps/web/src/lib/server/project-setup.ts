import { HarnessProfile, ProjectBrief, ProjectSetupApproveBody, jcs, projectBriefHash, projectBriefMissing, sha256Tag } from "@mandat/contract";
import type { ProjectSetupView } from "@mandat/contract";
import { profileWithBrief } from "@mandat/onboard";
import { factorAt } from "./actions";
import type { Result, SecondFactor } from "./actions";
import { approveHarnessSql, isPrepared, prepareHarness } from "./harness";
import { hasCap } from "./roles";
import { asService, asUser } from "./sql";
import type { Db } from "./sql";

// D-826 (Simo 2.12.2026: "an easier way, without the double work, from the chat"): one approval in the project interview —
// the brief (D-557), the project's rules (.mandat.yml, the scan's proposal) and its agent profile (D-351), each named by the
// hash the person saw, with ONE second factor (TOTP, or presence on this computer, D-368), in one transaction. The brief
// goes into the shown profile as a new version (D-601) without a new scan. Only an owner with approve.rules sees it; the
// others keep the brief-only approval. /harness keeps the separate approvals (rescans, edits, rollback).

const err = (status: number, error: string): Result => ({ status, body: { error } });
const pgCode = (e: unknown) => (typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : undefined);

interface Conv { purpose: string; status: string; repo: string | null; brief: unknown; hash: string | null; ready: boolean }
interface Proposal { id: string; status: string; policy_yaml: string; needs_human: string[]; warnings: string[]; blocked: string[] }
interface Profile { id: string; version: number; status: string; layers: unknown; sources: unknown; profile_hash: string }

const convOf = async (db: Db, id: string, org: string): Promise<Conv | undefined> =>
  (await asService(db, (sql) => sql.query<Conv>("select purpose, status, repo_id::text as repo, project_brief as brief, project_brief_hash as hash, project_ready as ready from public.conversations where id = $1 and org_id = $2::uuid", [id, org]))).rows[0];
const isOwner = (db: Db, uid: string, org: string) => asUser(db, uid, async (sql) => (await sql.query<{ ok: boolean }>("select private.authorize('owner', $1::uuid) as ok", [org])).rows[0]?.ok === true);
const mayApproveAll = async (db: Db, uid: string, org: string, repo: string) => (await isOwner(db, uid, org)) && (await hasCap(db, uid, org, "approve.rules", { repo }));
/** the newest rules proposal and the newest profile version, each only while it waits for a person */
async function pending(db: Db, repo: string): Promise<{ proposal: Proposal | null; profile: Profile | null }> {
  return asService(db, async (sql) => {
    const p = (await sql.query<Proposal>("select id::text as id, status, policy_yaml, needs_human, warnings, blocked from public.harness_proposals where repo_id = $1::uuid order by created_at desc limit 1", [repo])).rows[0];
    const f = (await sql.query<Profile>("select id::text as id, version, status, layers, sources, profile_hash from public.harness_profiles where repo_id = $1::uuid order by version desc limit 1", [repo])).rows[0];
    return { proposal: p?.status === "proposed" ? p : null, profile: f?.status === "proposed" ? f : null };
  });
}

export async function setupView(db: Db, o: { uid: string; org: string; id: string }): Promise<Result> {
  const c = await convOf(db, o.id, o.org);
  if (!c) return err(404, "unknown_conversation");
  if (c.purpose !== "project" || !c.repo) return err(409, "not_a_project_interview");
  const can = await mayApproveAll(db, o.uid, o.org, c.repo);
  const p = await pending(db, c.repo);
  const view: ProjectSetupView = {
    can,
    proposal: p.proposal ? { id: p.proposal.id, yaml: p.proposal.policy_yaml, yaml_sha256: sha256Tag(p.proposal.policy_yaml), needs_human: p.proposal.needs_human, warnings: p.proposal.warnings, blocked: p.proposal.blocked } : null,
    profile: p.profile ? { id: p.profile.id, version: p.profile.version, profile_hash: p.profile.profile_hash } : null,
  };
  return { status: 200, body: view };
}

export async function approveSetup(db: Db, o: { uid: string; org: string; id: string; body: unknown; secondFactor: SecondFactor }): Promise<Result> {
  const b = ProjectSetupApproveBody.safeParse(o.body);
  if (!b.success) return err(400, "bad_body");
  const c = await convOf(db, o.id, o.org);
  if (!c) return err(404, "unknown_conversation");
  if (c.purpose !== "project" || !c.repo) return err(409, "not_a_project_interview");
  const repo = c.repo;
  if (!(await mayApproveAll(db, o.uid, o.org, repo))) return err(403, "not_an_owner");
  if (c.status === "queued" || c.status === "running") return err(409, "answering");
  // the brief: the same checks as its own approval (D-557)
  const brief = ProjectBrief.safeParse(c.brief);
  if (!brief.success || c.hash !== projectBriefHash(brief.data) || !c.ready || projectBriefMissing(brief.data).length > 0) return err(409, "brief_not_ready");
  if (b.data.brief_hash !== c.hash) return err(409, "brief_changed");
  // the rules and the profile: the ones shown, still waiting
  const p = await pending(db, repo);
  if (!p.proposal || p.proposal.id !== b.data.proposal_id) return err(409, "not_proposed");
  if (sha256Tag(p.proposal.policy_yaml) !== b.data.yaml_sha256) return err(409, "rules_changed");
  if (!p.profile || p.profile.id !== b.data.profile_id || p.profile.profile_hash !== b.data.profile_hash) return err(409, "profile_changed");
  const rules = await prepareHarness(db, { uid: o.uid, repoId: repo, proposalId: p.proposal.id, generate: true });
  if (!isPrepared(rules)) return rules;
  const shown = HarnessProfile.safeParse({ version: p.profile.version, repo_id: repo, layers: p.profile.layers, sources: p.profile.sources, profile_hash: p.profile.profile_hash, approved_by: null, approved_at: null });
  if (!shown.success) return err(409, "profile_changed");
  const f = await factorAt(o.secondFactor, { uid: o.uid, code: b.data.code, factorId: b.data.factor_id });
  if (!("at" in f)) return f;
  const mfaAt = f.at;
  const hash = c.hash;
  const profileId = p.profile.id;
  try {
    const out = await asService(db, async (sql) => {
      await sql.query("update public.repos set brief = $2::jsonb, brief_hash = $3, brief_approved_by = $4::uuid, brief_approved_at = now() where id = $1::uuid and org_id = $5::uuid", [repo, JSON.stringify(brief.data), hash, o.uid, o.org]);
      const text = jcs({ conversation: o.id, repo, brief_hash: hash, by: o.uid });
      await sql.query("select private.ledger_append($1::uuid, 'project_approved', null, $2, $3)", [o.org, text, sha256Tag(text)]);
      const rulesVersion = await approveHarnessSql(sql, b.data.proposal_id, o.uid, rules, mfaAt);
      // D-601 without a new scan: the shown profile with the brief, as the next version; it is the one approved
      const next = (await sql.query<{ v: number }>("select coalesce(max(version), 0) + 1 as v from public.harness_profiles where repo_id = $1::uuid", [repo])).rows[0]?.v ?? 1;
      const merged = profileWithBrief(shown.data, brief.data, next);
      const approveId = merged
        ? (await sql.query<{ id: string }>("insert into public.harness_profiles (org_id, repo_id, version, layers, sources, profile_hash) values ($1::uuid, $2::uuid, $3, $4::jsonb, $5::jsonb, $6) returning id::text as id", [o.org, repo, merged.version, JSON.stringify(merged.layers), JSON.stringify(merged.sources), merged.profile_hash])).rows[0]?.id as string
        : profileId;
      const profileVersion = (await sql.query<{ v: number }>("select private.approve_profile($1::uuid, $2::uuid, $3::timestamptz) as v", [approveId, o.uid, mfaAt.toISOString()])).rows[0]?.v;
      return { rulesVersion, profileVersion };
    });
    return { status: 200, body: { id: o.id, brief_hash: hash, rules_version: out.rulesVersion, profile_version: out.profileVersion } };
  } catch (e) {
    const code = pgCode(e);
    if (code === "42501") return err(403, "second_factor_rejected");
    if (code === "55000") return err(409, "not_proposed");
    throw e;
  }
}
