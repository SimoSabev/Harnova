import { appendLedgerOnline } from "@mandat/ledger";
import type { SqlClient } from "@mandat/ledger";
import type { MemoryAblation } from "@mandat/contract";
import { latestAblation, runSleep, saveAblation } from "@mandat/memory";
import { repoFacts } from "./repo-facts.js";

// ML4 (docs/prd/memory-loop.md 3.4): the night sleep of each project's memory. At most once in 20 hours for a project
// that had a new task since its last sleep; deterministic (no model, no network — the mirror is a local file://).
// Each sleep, applied or refused by the golden gate, is a memory_consolidated row in the ledger. A sleep that changed
// the core, or a week without an ablation, runs the bench ablation (3.6) when the worker can run Docker.

/** No person: the sleep is a project's (user-scope memories are each person's own and are not touched). */
const NOBODY = "00000000-0000-4000-8000-000000000000";
const WEEK_MS = 7 * 86_400_000;

export interface MemorySleepTick { slept: { repo: string; status: "applied" | "refused"; generalized: number }[]; ablated: number }

export async function memorySleepTick(db: SqlClient, o: { now: Date; ablate?: () => Promise<MemoryAblation>; log?: (line: string) => void }): Promise<MemorySleepTick> {
  const out: MemorySleepTick = { slept: [], ablated: 0 };
  const due = (await db.query<{ id: string; org_id: string; remote_url: string }>(
    `select r.id::text as id, r.org_id::text as org_id, r.remote_url from public.repos r
      where exists (select 1 from public.tasks t where t.repo_id = r.id
                      and t.created_at > coalesce((select max(s.created_at) from public.memory_sleeps s where s.repo_id = r.id), '-infinity'::timestamptz))
        and not exists (select 1 from public.memory_sleeps s where s.repo_id = r.id and s.created_at > $1::timestamptz - interval '20 hours')
      order by r.id`, [o.now.toISOString()],
  )).rows;
  const ablateOrgs = new Set<string>();
  for (const r of due) {
    const facts = await repoFacts(r.remote_url).catch(() => null);
    const s = await runSleep(db, { org: r.org_id, user: NOBODY, repo: r.id, facts, now: o.now });
    await appendLedgerOnline(db, { org_id: r.org_id, kind: "memory_consolidated", task_id: null, payload: { sleep_id: s.id, repo_id: r.id, status: s.status, core_before: s.core_before, core_after: s.core_after, counts: s.counts } });
    out.slept.push({ repo: r.id, status: s.status, generalized: s.counts.generalized });
    o.log?.(`[memory] sleep ${r.id.slice(0, 8)}: ${s.status}${s.reason ? ` (${s.reason})` : ""}, ${s.counts.moves} moved, ${s.counts.generalized} generalized`);
    const last = await latestAblation(db, { org: r.org_id });
    if (s.status === "applied" && (s.core_before !== s.core_after || !last || o.now.getTime() - Date.parse(last.at) > WEEK_MS)) ablateOrgs.add(r.org_id);
  }
  if (o.ablate) {
    for (const org of ablateOrgs) {
      try {
        const report = await o.ablate();
        await saveAblation(db, { org, repo: null, report });
        out.ablated++;
      } catch (e) {
        o.log?.(`[memory] ablation skipped: ${e instanceof Error ? e.message.slice(0, 200) : "error"}`);
      }
    }
  }
  return out;
}
