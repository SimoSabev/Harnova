import { Spec } from "@mandat/contract";
import type { SqlClient } from "@mandat/ledger";
import { reviewOracle } from "@mandat/review";
import type { OracleReview } from "@mandat/review";
import type { ChatDeps } from "./conversation.js";

// D-731 (critic 27.11, run 6): the second reader of a ready oracle, on the conversation's own model route (the model
// that wrote the spec with the person: a key through llm-proxy with the conversation's mdt_ token, or the subscription's
// unchanged CLI, D-295). It reads the approved spec and the oracle's stored tests and stores advice only: the oracle's
// status, manifest and hash are never touched, nothing reaches the writer or a verdict. A reader that dies mid-way is
// picked up again after 10 minutes.

interface ReviewRow { id: string; org: string; repo: string; spec_hash: string; oracle_hash: string; hidden_version: number | null; conv: string; agent: string; model: string | null; budget: number; usd: number; expires: number; approved_spec: unknown }

async function claim(db: SqlClient): Promise<ReviewRow | null> {
  const r = await db.query<ReviewRow>(
    `update public.oracles o set review_status = 'running', review_at = now()
      where o.id = (select x.id from public.oracles x where x.status = 'ready' and (x.review_status = 'queued' or (x.review_status = 'running' and x.review_at < now() - interval '10 minutes')) order by x.updated_at limit 1 for update skip locked)
      returning o.id, o.org_id::text as org, o.repo_id::text as repo, o.spec_hash, o.oracle_hash, o.hidden_version, o.conversation_id as conv,
        (select c.agent from public.conversations c where c.id = o.conversation_id) as agent,
        (select c.model from public.conversations c where c.id = o.conversation_id) as model,
        (select c.budget_usd::float8 from public.conversations c where c.id = o.conversation_id) as budget,
        (select c.usd::float8 from public.conversations c where c.id = o.conversation_id) as usd,
        (select (extract(epoch from c.expires_at) * 1000)::float8 from public.conversations c where c.id = o.conversation_id) as expires,
        (select c.approved_spec from public.conversations c where c.id = o.conversation_id and c.approved_spec_hash = o.spec_hash) as approved_spec`,
  );
  return r.rows[0] ?? null;
}

async function store(db: SqlClient, row: ReviewRow, r: OracleReview): Promise<void> {
  await db.query("update public.oracles set review_status = $3, advice = $4::jsonb, review_at = now() where id = $1 and oracle_hash = $2", [row.id, row.oracle_hash, r.status, JSON.stringify(r.advice)]);
}

/** one queued ready oracle read by its second reader; its id, or null when none waits */
export async function runOracleReviewOnce(d: ChatDeps): Promise<string | null> {
  const row = await claim(d.db);
  if (!row) return null;
  const none: OracleReview = { status: "unavailable", advice: [] };
  const spec = Spec.safeParse(row.approved_spec);
  const now = (d.now ?? Date.now)();
  if (!spec.success || row.hidden_version === null || row.usd >= row.budget || now >= row.expires) return (await store(d.db, row, none), row.id);
  const choice = d.modelFor({ id: row.conv, org: row.org, agent: row.agent, model: row.model, budgetUsd: row.budget, expiresAt: Math.floor(row.expires / 1000) });
  if (!choice.ok) return (await store(d.db, row, none), row.id);
  const files = (await d.db.query<{ files: { path: string; data: string }[] }>("select files from private.hidden_tests where repo_id = $1::uuid and version = $2 and spec_hash = $3", [row.repo, row.hidden_version, row.spec_hash])).rows[0]?.files ?? [];
  let usd = 0;
  const r = await reviewOracle({
    spec: spec.data,
    tests: files.map((f) => ({ path: f.path, text: Buffer.from(f.data, "base64").toString("utf8") })),
    call: async (p) => {
      const a = await choice.client.complete({ system: p.system, user: p.user, maxTokens: 2000, json: true, effort: "low" });
      usd += a.usd;
      return a.text;
    },
  });
  await store(d.db, row, r);
  if (usd > 0) await d.db.query("update public.conversations set usd = usd + $2 where id = $1", [row.conv, usd]);
  d.log?.(`[oracle-review] ${row.id} ${r.status}${r.advice.length > 0 ? ` (${r.advice.length} concern(s))` : ""}`);
  return row.id;
}
