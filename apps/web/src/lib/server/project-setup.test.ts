import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeGitHub } from "@mandat/gate-github";
import { fakeModel } from "@mandat/research";
import type { RouterChannel } from "@mandat/research";
import { DEMO_ORG_ID, DEMO_REPO_ID } from "../../../../worker/src/online/seed";
import { runConversationOnce } from "../../../../worker/src/online/conversation";
import { scanForProposal } from "../../../../worker/src/online/harness";
import { conversationFeed, sendMessage } from "./conversation";
import { localPresence } from "./local-auth";
import { approveSetup, setupView } from "./project-setup";
import { devSecondFactor } from "./session";
import { totpAt } from "./totp";
import { TEST_TOTP, U, webDb } from "./web-db.test-helper";

// D-826 (Simo 2.12.2026: "an easier way, without the double work, from the chat"): a new project was approved three times
// on two screens — the brief in the interview, then the rules (.mandat.yml) and the agent profile on Projects, each with
// its own code. Now one approval in the interview approves all three, each by the hash the person saw, with one second
// factor (presence on this computer); the brief goes into the profile without a new scan. D-539's "not one button" is
// superseded for this first approval only; /harness keeps the separate approvals (rescans, rollback).
const repoRoot = path.resolve(import.meta.dirname, "../../../../..");
let db: Awaited<ReturnType<typeof webDb>>;
const gh = fakeGitHub({ repos: { "mandat-demo/shop": {} } });
const ch: RouterChannel = { id: "x", label: "x", kind: "local", model: "m-1", enabled: true, health: "ok", quality: 1, cost: 0 };
const brief = { product: "A small online shop", users: ["customers"], works_today: ["npm test"], must_not_break: ["the lockfile"], commands: { test: "npm test" }, stack: ["TypeScript"], approver: "Simo", budget_usd: 0, notes: [] };
let conv = "";
let briefHash = "";

beforeAll(async () => {
  db = await webDb();
  const src = mkdtempSync(path.join(os.tmpdir(), "setup-src-"));
  cpSync(path.join(repoRoot, "fixtures/demo-shop"), src, { recursive: true, filter: (p) => !p.includes("node_modules") });
  execFileSync("rm", ["-f", path.join(src, ".mandat.yml")]);
  const g = (...a: string[]) => execFileSync("git", a, { cwd: src, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  g("init", "-q", "-b", "main");
  g("add", "-A");
  g("commit", "-q", "-m", "shop");
  await db.query("update public.repos set remote_url = $2, provider = 'github' where id = $1", [DEMO_REPO_ID, src]);
  // the project as it is after "Add project": the scan's rules and a profile without the brief
  await scanForProposal({ db, gh, ghRepo: "mandat-demo/shop" }, DEMO_REPO_ID);
  // its interview, with a ready brief
  const r = await sendMessage(db, { uid: U.owner, org: DEMO_ORG_ID, body: { text: "get to know it", agent: "fake:honest-fix", repo: DEMO_REPO_ID, purpose: "project" } });
  conv = String(r.body.id);
  await db.query("update public.conversations set status = 'idle' where id <> $1 and status = 'queued'", [conv]);
  await runConversationOnce({ db, modelFor: () => ({ ok: true, client: fakeModel(ch, () => JSON.stringify({ say: "Done", call: { tool: "propose_project", brief } })) }) });
  const f = (await conversationFeed(db, U.owner, DEMO_ORG_ID, conv, -1))!;
  const t = f.turns.findLast((x) => x.kind === "project");
  briefHash = t?.kind === "project" ? t.hash : "";
});
afterAll(async () => db.end());

const repo = async () => (await db.query<{ brief_approved_at: string | null; config_version: number; profile_id: string | null }>("select brief_approved_at::text, config_version, profile_id::text from public.repos where id = $1", [DEMO_REPO_ID])).rows[0];

describe("one approval from the chat (D-826)", () => {
  it("the view: the rules and the profile to approve with the brief; only an owner may", async () => {
    const v = await setupView(db, { uid: U.owner, org: DEMO_ORG_ID, id: conv });
    expect(v.status).toBe(200);
    const b = v.body as { can: boolean; proposal: { yaml: string; yaml_sha256: string } | null; profile: { version: number } | null };
    expect(b.can).toBe(true);
    expect(b.proposal?.yaml).toContain("install: npm ci --ignore-scripts");
    expect(b.profile?.version).toBe(1);
    expect(((await setupView(db, { uid: U.approver, org: DEMO_ORG_ID, id: conv })).body as { can: boolean }).can).toBe(false);
  });
  it("refused: not an owner, a changed rules or profile hash, a missing code — and then nothing is approved", async () => {
    const v = (await setupView(db, { uid: U.owner, org: DEMO_ORG_ID, id: conv })).body as { proposal: { id: string; yaml_sha256: string }; profile: { id: string; profile_hash: string } };
    const body = { brief_hash: briefHash, proposal_id: v.proposal.id, yaml_sha256: v.proposal.yaml_sha256, profile_id: v.profile.id, profile_hash: v.profile.profile_hash };
    const other = `sha256:${"0".repeat(64)}`;
    expect((await approveSetup(db, { uid: U.approver, org: DEMO_ORG_ID, id: conv, body, secondFactor: localPresence })).status).toBe(403);
    expect((await approveSetup(db, { uid: U.owner, org: DEMO_ORG_ID, id: conv, body: { ...body, yaml_sha256: other }, secondFactor: localPresence })).body).toEqual({ error: "rules_changed" });
    expect((await approveSetup(db, { uid: U.owner, org: DEMO_ORG_ID, id: conv, body: { ...body, profile_hash: other }, secondFactor: localPresence })).body).toEqual({ error: "profile_changed" });
    expect((await approveSetup(db, { uid: U.owner, org: DEMO_ORG_ID, id: conv, body: { ...body, brief_hash: other }, secondFactor: localPresence })).body).toEqual({ error: "brief_changed" });
    expect((await approveSetup(db, { uid: U.owner, org: DEMO_ORG_ID, id: conv, body, secondFactor: devSecondFactor(db) })).body).toEqual({ error: "second_factor_required" });
    expect(await repo()).toMatchObject({ brief_approved_at: null, config_version: 0, profile_id: null });
  });
  it("one approval: the brief, the rules and the profile with the brief — one code, one ledger story, no new scan", async () => {
    const v = (await setupView(db, { uid: U.owner, org: DEMO_ORG_ID, id: conv })).body as { proposal: { id: string; yaml_sha256: string }; profile: { id: string; profile_hash: string } };
    const body = { brief_hash: briefHash, proposal_id: v.proposal.id, yaml_sha256: v.proposal.yaml_sha256, profile_id: v.profile.id, profile_hash: v.profile.profile_hash, code: totpAt(TEST_TOTP, Date.now()) };
    const r = await approveSetup(db, { uid: U.owner, org: DEMO_ORG_ID, id: conv, body, secondFactor: devSecondFactor(db) });
    expect(r).toMatchObject({ status: 200, body: { id: conv, brief_hash: briefHash, rules_version: 1, profile_version: 2 } });
    const after = await repo();
    expect(after?.brief_approved_at).not.toBeNull();
    expect(after?.config_version).toBe(1);
    // the approved profile is the shown one with the brief in it (a new version), the shown one stays proposed
    const profs = (await db.query<{ version: number; status: string; layers: { b: { summary: string } }; sources: Record<string, string> }>("select version, status, layers, sources from public.harness_profiles where repo_id = $1 order by version", [DEMO_REPO_ID])).rows;
    expect(profs.map((p) => [p.version, p.status])).toEqual([[1, "proposed"], [2, "approved"]]);
    expect(profs[1]?.layers.b.summary).toContain("A small online shop");
    expect(profs[1]?.sources["b.summary"]).toBe("human");
    const kinds = (await db.query<{ kind: string }>("select kind from public.ledger where kind in ('project_approved', 'config_change', 'profile_change') order by seq")).rows.map((x) => x.kind);
    expect(kinds).toEqual(["config_change", "project_approved", "config_change", "profile_change"]);
    expect((await db.query("select 1 from public.outbox where kind = 'harness_scan' and idempotency_key like 'scan:brief:%'")).rows).toHaveLength(0);
    // the setup is done: the view has nothing left to approve, and a second approval is refused
    expect(((await setupView(db, { uid: U.owner, org: DEMO_ORG_ID, id: conv })).body as { proposal: unknown }).proposal).toBeNull();
    expect((await approveSetup(db, { uid: U.owner, org: DEMO_ORG_ID, id: conv, body, secondFactor: localPresence })).status).toBe(409);
  });
});
