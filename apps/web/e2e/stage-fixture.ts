import pg from "pg";
import { oracleHash, specHash } from "@mandat/contract";
import type { OracleManifest, Spec } from "@mandat/contract";
import { EMAIL } from "./fixtures";

// D-820: the demo task of the stage tour in the disposable e2e database — a conversation with its spec approved and its
// oracle ready (two criteria red on the old code, one hidden test), nothing started: what "Prepare" finds on stage.
// Test data only (the hidden test's file is not there; the job it starts never runs in the e2e).
export const STAGE_TASK = "Двойно обозначаване на цените в евро и лева";

export async function stageTemplate(db: string): Promise<string> {
  const c = new pg.Client({ connectionString: db });
  await c.connect();
  try {
    const owner = (await c.query<{ id: string }>("select id from auth.users where email = $1", [EMAIL.owner])).rows[0]?.id;
    const repo = (await c.query<{ id: string; org_id: string }>("select id, org_id from public.repos order by created_at limit 1")).rows[0];
    if (!owner || !repo) throw new Error("the e2e seed has no owner or repo");
    const spec: Spec = {
      goal: `${STAGE_TASK}.`,
      product: "Магазинът показва всяка цена и в евро, и в лева.",
      criteria: [
        { id: "AC-1", when: "показва цена на продукт", shall: "показва я в евро и в лева по фиксирания курс 1,95583", proof: "tests" },
        { id: "AC-2", when: "закръгля цената в лева", shall: "закръгля до стотинка", proof: "tests" },
      ],
      unchanged: ["Количката смята както досега."],
      out_of_scope: ["Плащане в евро."],
      profile: "feature",
    };
    // the project has its brief approved (as on stage): a task goes straight to its own interview
    await c.query("update public.repos set brief_hash = $2, brief_approved_at = now() where id = $1", [repo.id, `sha256:${"b".repeat(64)}`]);
    const hash = specHash(spec);
    const manifest: OracleManifest = {
      spec_hash: hash,
      hidden_tests: [{ path: "src/__hidden__/dual-price.test.ts", sha256: `sha256:${"a".repeat(64)}` }],
      red_on_base: [{ criterion_id: "AC-1", red: true }, { criterion_id: "AC-2", red: true }],
      titles: [{ id: "AC-1", title: "показва евро и лева", masked: false }, { id: "AC-2", title: "закръгля до стотинка", masked: false }],
    };
    const id = `c_stage${Date.now().toString(36)}`;
    await c.query(
      `insert into public.conversations (id, org_id, repo_id, created_by, agent, budget_usd, expires_at, status, phase, purpose, profile, spec, spec_hash, spec_ready, approved_spec, approved_spec_hash, approved_by, approved_at)
       values ($1, $2, $3, $4, 'claude', 5, now() + interval '2 hours', 'idle', 'conversation', 'task', 'feature', $5::jsonb, $6, true, $5::jsonb, $6, $4, now())`,
      [id, repo.org_id, repo.id, owner, JSON.stringify(spec), hash],
    );
    await c.query("insert into public.conversation_turns (org_id, conversation_id, seq, kind, data) values ($1, $2, 0, 'human', $3::jsonb), ($1, $2, 1, 'spec', $4::jsonb)", [
      repo.org_id, id, JSON.stringify({ text: STAGE_TASK }), JSON.stringify({ spec, hash, ready: true, unknown: [], untestable: [] }),
    ]);
    await c.query(
      `insert into public.oracles (id, org_id, repo_id, conversation_id, spec_hash, status, red_on_base, manifest, oracle_hash, hidden_version, created_by)
       values ($1, $2, $3, $4, $5, 'ready', $6::jsonb, $7::jsonb, $8, 1, $9)`,
      [`o_stage${Date.now().toString(36)}`, repo.org_id, repo.id, id, hash, JSON.stringify(manifest.red_on_base), JSON.stringify(manifest), oracleHash(manifest), owner],
    );
    return id;
  } finally {
    await c.end();
  }
}
