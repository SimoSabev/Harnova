import { createHash } from "node:crypto";
import pg from "pg";
import { hashJcs, oracleHash, specHash } from "@mandat/contract";
import type { OracleManifest, SessionSeal, Spec } from "@mandat/contract";
import { EMAIL } from "./fixtures";

// D-820: the demo task of the stage tour in the disposable e2e database — a conversation with its spec approved and its
// oracle ready (two criteria red on the old code, one hidden test), nothing started: what "Prepare" finds on stage.
// D-870: and the same task finished earlier ("Passed, with a note", sealed) — what the stage shows when the live one
// gives no result in time. Test data only (the hidden test's file is not there; no worker runs in the e2e: the job the
// stage starts is moved on by advanceJob).
export const STAGE_TASK = "Двойно обозначаване на цените в евро и лева";

interface Ctx { c: pg.Client; owner: string; repo: { id: string; org_id: string } }

async function open(db: string): Promise<Ctx> {
  const c = new pg.Client({ connectionString: db });
  await c.connect();
  const owner = (await c.query<{ id: string }>("select id from auth.users where email = $1", [EMAIL.owner])).rows[0]?.id;
  const repo = (await c.query<{ id: string; org_id: string }>("select id, org_id from public.repos order by created_at limit 1")).rows[0];
  if (!owner || !repo) throw new Error("the e2e seed has no owner or repo");
  return { c, owner, repo };
}

/** a conversation with its spec approved and its oracle ready */
async function conversation(x: Ctx, prefix: string, text: string): Promise<{ id: string; hash: string; oracle: string }> {
  const { c, owner, repo } = x;
  const spec: Spec = {
    goal: `${text}.`,
    product: "Магазинът показва всяка цена и в евро, и в лева.",
    criteria: [
      { id: "AC-1", when: "показва цена на продукт", shall: "показва я в евро и в лева по фиксирания курс 1,95583", proof: "tests" },
      { id: "AC-2", when: "закръгля цената в лева", shall: "закръгля до стотинка", proof: "tests" },
    ],
    unchanged: ["Количката смята както досега."],
    out_of_scope: ["Плащане в евро."],
    profile: "feature",
  };
  const hash = specHash(spec);
  const manifest: OracleManifest = {
    spec_hash: hash,
    hidden_tests: [{ path: "src/__hidden__/dual-price.test.ts", sha256: `sha256:${"a".repeat(64)}` }],
    red_on_base: [{ criterion_id: "AC-1", red: true }, { criterion_id: "AC-2", red: true }],
    titles: [{ id: "AC-1", title: "показва евро и лева", masked: false }, { id: "AC-2", title: "закръгля до стотинка", masked: false }],
  };
  const stamp = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  const id = `c_${prefix}${stamp}`;
  await c.query(
    `insert into public.conversations (id, org_id, repo_id, created_by, agent, budget_usd, expires_at, status, phase, purpose, profile, spec, spec_hash, spec_ready, approved_spec, approved_spec_hash, approved_by, approved_at)
     values ($1, $2, $3, $4, 'claude', 5, now() + interval '2 hours', 'idle', 'conversation', 'task', 'feature', $5::jsonb, $6, true, $5::jsonb, $6, $4, now())`,
    [id, repo.org_id, repo.id, owner, JSON.stringify(spec), hash],
  );
  await c.query("insert into public.conversation_turns (org_id, conversation_id, seq, kind, data) values ($1, $2, 0, 'human', $3::jsonb), ($1, $2, 1, 'spec', $4::jsonb)", [
    repo.org_id, id, JSON.stringify({ text }), JSON.stringify({ spec, hash, ready: true, unknown: [], untestable: [] }),
  ]);
  const oracle = oracleHash(manifest);
  await c.query(
    `insert into public.oracles (id, org_id, repo_id, conversation_id, spec_hash, status, red_on_base, manifest, oracle_hash, hidden_version, created_by)
     values ($1, $2, $3, $4, $5, 'ready', $6::jsonb, $7::jsonb, $8, 1, $9)`,
    [`o_${prefix}${stamp}`, repo.org_id, repo.id, id, hash, JSON.stringify(manifest.red_on_base), JSON.stringify(manifest), oracle, owner],
  );
  return { id, hash, oracle };
}

export async function stageTemplate(db: string): Promise<string> {
  const x = await open(db);
  try {
    // the project has its brief approved (as on stage): a task goes straight to its own interview
    await x.c.query("update public.repos set brief_hash = $2, brief_approved_at = now() where id = $1", [x.repo.id, `sha256:${"b".repeat(64)}`]);
    return (await conversation(x, "stage", STAGE_TASK)).id;
  } finally {
    await x.c.end();
  }
}

const GATE_IDS = ["D1.base_tests", "D2.inventory", "D3.protected", "D4.contract", "D5.hidden", "D8.static", "D11.mutation", "D11.oracle", "D13.cheat"] as const;
const crockford = (n: number): string => n.toString(32).toUpperCase().replace(/I/g, "J").replace(/L/g, "K").replace(/O/g, "P").replace(/U/g, "V").padStart(26, "0").slice(-26);

/** a seal as the worker writes it: VERIFIED, or (D-740) a clean UNKNOWN with its note — "Passed, with a note" */
function sealOf(conv: { hash: string; oracle: string }, verdict: "VERIFIED" | "UNKNOWN"): SessionSeal {
  const base = { spec_hash: conv.hash, oracle_hash: conv.oracle, profile: "feature" as const, result_ref: `r_${crockford(Date.now())}`, unchecked: [] };
  return verdict === "VERIFIED" ? { ...base, verdict } : { ...base, verdict, policy: "clean", untested: [{ path: "src/price.ts", line: 12, from: "<", to: "<=" }] };
}

/** the final task of a job with its verdict, reasons and evidence (one row per check) */
async function verdictOf(x: Ctx, task: string, o: { verdict: "VERIFIED" | "FAILED" | "UNKNOWN"; gates: Partial<Record<(typeof GATE_IDS)[number], "pass" | "fail" | "unknown">>; reasons: string[]; at: string }): Promise<void> {
  const { c, repo } = x;
  const v = await c.query<{ id: string }>(
    `insert into public.verdicts (org_id, task_id, run_id, attempt, mode, agent, result, base_sha, verdict_hash, reasons, created_at)
     values ($1, $2, $3, 1, 'full', 'claude', $4, $5, $6, $7::jsonb, $8::timestamptz) returning id::text as id`,
    [repo.org_id, task, `r_${crockford(Date.now() + Math.floor(Math.random() * 1e6))}`, o.verdict, "e".repeat(40), `sha256:${"d".repeat(64)}`, JSON.stringify(o.reasons), o.at],
  );
  const vid = v.rows[0]!.id;
  for (const g of GATE_IDS) {
    await c.query("insert into public.evidence (org_id, verdict_id, detector, phase, status, summary, source) values ($1, $2::uuid, $3, 1, $4, $5, 'worker')", [repo.org_id, vid, g, o.gates[g] ?? "pass", "e2e"]);
  }
}

/** the change of a finished job as the worker keeps it (job_diffs, D-708 / D-710): the card shows it, and merging is
 * offered only over a change it can show */
const DIFF = [
  "diff --git a/src/price.ts b/src/price.ts",
  "--- a/src/price.ts",
  "+++ b/src/price.ts",
  "@@ -1,3 +1,8 @@",
  " export const RATE = 1.95583;",
  "+export function inLeva(eur: number): number {",
  "+  return Math.round(eur * RATE * 100) / 100;",
  "+}",
  "+export function dual(eur: number): string {",
  "+  return `${eur.toFixed(2)} EUR / ${inLeva(eur).toFixed(2)} BGN`;",
  "+}",
  "",
].join("\n");
async function changeOf(x: Ctx, job: string, task: string): Promise<void> {
  await x.c.query("insert into public.job_diffs (task_id, job_id, org_id, diff, diff_hash) values ($1, $2, $3, $4, $5) on conflict (task_id) do nothing", [task, job, x.repo.org_id, DIFF, `sha256:${createHash("sha256").update(DIFF, "utf8").digest("hex")}`]);
}

/** D-870: the job the stage really started (its row comes from the app's own start), moved on by hand as a worker would
 * move it — there is no worker in the e2e: its units appear and run, they pass and the whole is checked again, then the
 * seal with the final task's verdict and evidence. Test data only. */
export async function advanceJob(db: string, conversation: string, to: "running" | "converging" | "sealed"): Promise<void> {
  const x = await open(db);
  try {
    const { c, repo } = x;
    const job = (await c.query<{ id: string; spec_hash: string; oracle_hash: string }>("select id, spec_hash, oracle_hash from public.jobs where conversation_id = $1 order by created_at desc limit 1", [conversation])).rows[0];
    if (!job) throw new Error(`no job of ${conversation}`);
    const units = ["Цените в евро и лева", "Закръгляне до стотинка"];
    for (const [i, title] of units.entries()) {
      await c.query(
        `insert into public.job_units (job_id, unit_id, org_id, ord, title, criteria, status) values ($1, $2, $3, $4, $5, '[]'::jsonb, $6)
         on conflict (job_id, unit_id) do nothing`,
        [job.id, `u-${i + 1}`, repo.org_id, i, title, i === 0 ? "running" : "pending"],
      );
    }
    if (to === "running") {
      await c.query("update public.jobs set status = 'running' where id = $1", [job.id]);
      return;
    }
    await c.query("update public.job_units set status = 'passed', result = 'VERIFIED' where job_id = $1", [job.id]);
    if (to === "converging") {
      await c.query("update public.jobs set status = 'converging' where id = $1", [job.id]);
      return;
    }
    const task = `t_${job.id.slice(2)}_f0`.slice(0, 42);
    const seal = sealOf({ hash: job.spec_hash, oracle: job.oracle_hash }, "VERIFIED");
    await c.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, state, last_result, kind) values ($1, $2, $3, 'feature', 'claude', $4, 'CLOSED', 'VERIFIED', 'work') on conflict (id) do nothing", [task, repo.org_id, repo.id, STAGE_TASK]);
    await verdictOf(x, task, { verdict: "VERIFIED", gates: {}, reasons: [], at: new Date().toISOString() });
    await c.query("update public.jobs set status = 'sealed', final_task_id = $2, seal = $3::jsonb, seal_hash = $4 where id = $1", [job.id, task, JSON.stringify(seal), hashJcs(seal)]);
    await changeOf(x, job.id, task);
  } finally {
    await x.c.end();
  }
}

/** D-836: a finished job of a conversation: its units, the final task with its verdict, reasons and evidence */
async function finished(x: Ctx, o: { prefix: string; text: string; units: string[]; verdict: "VERIFIED" | "FAILED" | "UNKNOWN"; gates: Partial<Record<(typeof GATE_IDS)[number], "pass" | "fail" | "unknown">>; reasons: string[]; at: string }): Promise<string> {
  const { c, repo } = x;
  const conv = await conversation(x, o.prefix, o.text);
  const stamp = conv.id.slice(2 + o.prefix.length);
  const job = `j_${o.prefix}${stamp}`.replace(/[^a-z0-9_]/g, "").slice(0, 42);
  const task = `t_${o.prefix}${stamp}_f0`;
  const seal: SessionSeal | null = o.verdict === "FAILED" ? null : sealOf(conv, o.verdict);
  await c.query("update public.oracles set status = 'approved', approved_at = now() where conversation_id = $1", [conv.id]);
  await c.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, state, last_result, kind) values ($1, $2, $3, 'feature', 'claude', $4, 'CLOSED', $5, 'work')", [task, repo.org_id, repo.id, o.text, o.verdict]);
  await c.query(
    `insert into public.jobs (id, org_id, repo_id, conversation_id, spec_hash, oracle_hash, type, agent, status, final_task_id, seal, seal_hash, question)
     values ($1, $2, $3, $4, $5, $6, 'feature', 'claude', $7, $8, $9::jsonb, $10, $11)`,
    // D-868: a job the final check stopped is parked with the worker's sentence — the page reads it back as its own
    // words for the failure (lib/presenting.ts parkedReason), and the stage outlines them (data-stage="job-question")
    [job, repo.org_id, repo.id, conv.id, conv.hash, conv.oracle, seal ? "sealed" : "parked", task, seal ? JSON.stringify(seal) : null, seal ? hashJcs(seal) : null,
      seal ? null : `The final check of the whole job did not pass: the result was ${o.verdict} (${o.reasons.join(", ")}).`],
  );
  await c.query("update public.conversations set phase = 'work', job_id = $2 where id = $1", [conv.id, job]);
  for (const [i, title] of o.units.entries()) {
    await c.query("insert into public.job_units (job_id, unit_id, org_id, ord, title, criteria, status, result) values ($1, $2, $3, $4, $5, '[]'::jsonb, 'passed', 'VERIFIED')", [job, `u-${i + 1}`, repo.org_id, i, title]);
  }
  await verdictOf(x, task, o);
  if (seal) await changeOf(x, job, task);
  return conv.id;
}

/** D-836: the caught task (FAILED while its six units "passed"), shown while the live one works. D-870: and the same
 * task as the live one, finished three hours ago — "Passed, with a note" (a clean UNKNOWN: one changed line no test
 * checks), as the copy Simo keeps for the stage; shown when the live task gives no result in time */
export async function stageProofs(db: string): Promise<{ caught: string; done: string }> {
  const x = await open(db);
  try {
    const caught = await finished(x, {
      prefix: "caught", text: "Програма за лоялност и подаръчни карти", verdict: "FAILED",
      units: ["Хранилище на точки", "Начисляване на точки", "Използване на точки", "Хранилище на карти", "Плащане с карта", "Връщане към картата"],
      gates: { "D2.inventory": "fail", "D11.mutation": "unknown" },
      reasons: ["D2:not_run:src/loyalty/points.test.ts | runs: tests/**/*.spec.ts", "D11:survived:src/giftcards/cards.ts:1"],
      at: "2026-11-28T15:46:18Z",
    });
    const done = await finished(x, {
      prefix: "done", text: STAGE_TASK, verdict: "UNKNOWN",
      units: ["Цените в евро и лева", "Закръгляне до стотинка"],
      gates: { "D11.mutation": "unknown" }, reasons: ["D11:survived:src/price.ts:12"], at: new Date(Date.now() - 3 * 3600_000).toISOString(),
    });
    return { caught, done };
  } finally {
    await x.c.end();
  }
}
