import { describe, expect, it } from "vitest";
import { specHash } from "@mandat/contract";
import type { Spec } from "@mandat/contract";
import { fakeModel } from "@mandat/research";
import type { ModelRequest, RouterChannel } from "@mandat/research";
import { DEMO_ORG_ID, DEMO_REPO_ID, seedMinimal } from "./seed.js";
import { pgliteDb } from "./pglite-db.test-helper.js";
import { runOracleReviewOnce } from "./oracle-review.js";
import type { ChatDeps } from "./conversation.js";

// D-731 (critic 27.11, run 6): a ready oracle's second reader runs on the conversation's own model route (the same one
// that wrote the spec with the person: a key through llm-proxy or the subscription's CLI). It stores advice only: the
// oracle's status, manifest and hash stay as they were; the conversation pays for the call.
const spec: Spec = { goal: "Loyalty points", product: "", criteria: [{ id: "AC-1", when: "an order is paid", shall: "award points once per order", proof: "tests" }], unchanged: [], out_of_scope: [], profile: "feature" };
const SPEC = specHash(spec);
const OH = `sha256:${"e".repeat(64)}`;
const TEST = 'it("AC-1: awards points for an order", async () => { awardPoints(o); awardPoints(o); expect(balance()).toBe(20); });';
const channel: RouterChannel = { id: "chat:x", label: "x", kind: "local", model: "m", enabled: true, health: "ok", quality: 1, cost: 1 };

async function setup(o: { usd?: number } = {}) {
  const db = await pgliteDb();
  await seedMinimal(db, { remoteUrl: "file:///nowhere" });
  await db.query(
    "insert into public.conversations (id, org_id, repo_id, agent, budget_usd, usd, expires_at, status, spec, spec_hash, spec_ready, approved_spec, approved_spec_hash, approved_at) values ('c_rv1', $1, $2, 'claude', 0.5, $5, now() + interval '1 hour', 'idle', $3::jsonb, $4, true, $3::jsonb, $4, now())",
    [DEMO_ORG_ID, DEMO_REPO_ID, JSON.stringify(spec), SPEC, o.usd ?? 0],
  );
  const files = [{ path: "packages/shop/test/__hidden__/points.spec.ts", data: Buffer.from(TEST).toString("base64") }];
  const v = (await db.query<{ v: number }>("select private.add_oracle_tests($1::uuid, $2, $3::jsonb, $4) as v", [DEMO_REPO_ID, SPEC, JSON.stringify(files), `sha256:${"f".repeat(64)}`])).rows[0]!.v;
  const manifest = { spec_hash: SPEC, hidden_tests: [{ path: files[0]!.path, sha256: `sha256:${"1".repeat(64)}` }], red_on_base: [{ criterion_id: "AC-1", red: true }] };
  await db.query("insert into public.oracles (id, org_id, repo_id, conversation_id, spec_hash, status, manifest, oracle_hash, hidden_version, review_status) values ('o_rv1', $1, $2, 'c_rv1', $3, 'ready', $4::jsonb, $5, $6, 'queued')", [DEMO_ORG_ID, DEMO_REPO_ID, SPEC, JSON.stringify(manifest), OH, v]);
  const asked: ModelRequest[] = [];
  const deps = (answer: string | Error): ChatDeps => ({
    db,
    modelFor: () => ({ ok: true, client: fakeModel(channel, (r) => { asked.push(r); if (answer instanceof Error) throw answer; return answer; }, 0.01) }),
  });
  const row = async () => (await db.query<{ status: string; oracle_hash: string; review_status: string; advice: unknown }>("select status, oracle_hash, review_status, advice from public.oracles where id = 'o_rv1'")).rows[0]!;
  return { db, deps, asked, row };
}

describe("the oracle's second reader in the worker (D-731)", () => {
  it("run 6: the reader sees the spec and the stored tests and its advice is stored; status and hash stay", async () => {
    const s = await setup();
    const advice = [{ id: "AC-1", kind: "contradicts", text: "The test awards twice for one order and expects points both times." }];
    expect(await runOracleReviewOnce(s.deps(JSON.stringify({ advice })))).toBe("o_rv1");
    expect(s.asked[0]?.user).toContain("award points once per order");
    expect(s.asked[0]?.user).toContain("awardPoints(o); awardPoints(o)");
    expect(s.asked[0]?.json).toBe(true);
    expect(await s.row()).toEqual({ status: "ready", oracle_hash: OH, review_status: "done", advice });
    // the conversation pays for the call
    expect((await s.db.query<{ usd: number }>("select usd::float8 as usd from public.conversations where id = 'c_rv1'")).rows[0]?.usd).toBeCloseTo(0.01);
    // nothing left to read
    expect(await runOracleReviewOnce(s.deps('{"advice":[]}'))).toBeNull();
  });
  it("a reader that is down or answers off the schema → unavailable, no advice (nothing blocks)", async () => {
    const s = await setup();
    await runOracleReviewOnce(s.deps(new Error("429")));
    expect(await s.row()).toMatchObject({ status: "ready", review_status: "unavailable", advice: [] });
  });
  it("a spent conversation or a route with no model → unavailable without a call", async () => {
    const s = await setup({ usd: 0.5 });
    await runOracleReviewOnce(s.deps('{"advice":[]}'));
    expect(s.asked).toHaveLength(0);
    expect((await s.row()).review_status).toBe("unavailable");
    const t = await setup();
    await runOracleReviewOnce({ db: t.db, modelFor: () => ({ ok: false, why: "no proxy" }) });
    expect((await t.row()).review_status).toBe("unavailable");
  });
  it("only a ready oracle is read; an approved or not-ready one is left alone", async () => {
    const s = await setup();
    await s.db.query("update public.oracles set status = 'approved', approved_at = now() where id = 'o_rv1'");
    expect(await runOracleReviewOnce(s.deps('{"advice":[]}'))).toBeNull();
    expect((await s.row()).review_status).toBe("queued");
  });
});
