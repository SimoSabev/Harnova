import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { MemoryAblation } from "@mandat/contract";
import { addMemory, latestAblation, listSleeps } from "@mandat/memory";
import { DEMO_ORG_ID, DEMO_REPO_ID, seedMinimal } from "./seed.js";
import { pgliteDb } from "./pglite-db.test-helper.js";
import { memorySleepTick } from "./memory-sleep.js";

// ML4 (docs/prd/memory-loop.md 3.4): once a night per project that had a new task, the worker runs the sleep of its
// memory; each sleep is a memory_consolidated row in the ledger; a sleep that changes the core (and a week without one)
// runs the bench ablation when the worker can. No model, no network (AC-4.4).
let db: Awaited<ReturnType<typeof pgliteDb>>;
beforeAll(async () => {
  db = await pgliteDb();
  await seedMinimal(db, { remoteUrl: "https://example.invalid/shop.git" });
}, 60_000);
afterEach(() => vi.unstubAllGlobals());

const lesson = async (test: string) => {
  const r = await addMemory(db, { org: DEMO_ORG_ID, user: "00000000-0000-4000-8000-000000000000", note: { text: `Changes here broke the existing test "tests/cart.spec.ts > ${test}"; run it before finishing.`, kind: "pitfall", scope: "project", basis: "observed", repo_id: DEMO_REPO_ID },
    source: "harness", actor: "worker", createdBy: null, provenance: { evidence: [`D1:regression:tests/cart.spec.ts > ${test}`], learned_from: "verdict" } });
  if (!r.ok) throw new Error(r.reason);
};
const arm = { rounds: 1, usd: 0, verified: true, false_verified: false, ms: 5 };
const report: MemoryAblation = { scenario: "M1", with: arm, without: { ...arm, rounds: 2 }, better: true, why: [] };

describe("нощният сън на паметта (ML4)", () => {
  it("проект без нова задача не спи", async () => {
    expect(await memorySleepTick(db, { now: new Date() })).toEqual({ slept: [], ablated: 0 });
  });

  it("проект с нова задача спи веднъж: обобщава, пише memory_consolidated в дневника, без мрежа (AC-4.4); втори тик същата нощ — нищо", async () => {
    await db.query("insert into public.tasks (id, org_id, repo_id, type, agent, text) values ('t_sleep_1', $1, $2, 'bugfix', 'claude', 'x')", [DEMO_ORG_ID, DEMO_REPO_ID]);
    for (const t of ["a", "b", "c"]) await lesson(t);
    const fetch = vi.fn(() => Promise.reject(new Error("no network in a sleep")));
    vi.stubGlobal("fetch", fetch);
    const ablate = vi.fn(() => Promise.resolve(report));
    const r = await memorySleepTick(db, { now: new Date(), ablate });
    expect(r.slept).toEqual([{ repo: DEMO_REPO_ID, status: "applied", generalized: 1 }]);
    expect(fetch).not.toHaveBeenCalled();
    const row = (await db.query<{ kind: string; payload_jcs: string }>("select kind, payload_jcs from public.ledger where kind = 'memory_consolidated' order by seq desc limit 1")).rows[0];
    expect(JSON.parse(row?.payload_jcs ?? "{}")).toMatchObject({ status: "applied", counts: { generalized: 1, children: 3 }, core_before: expect.stringMatching(/^sha256:/), core_after: expect.stringMatching(/^sha256:/) });
    expect((await listSleeps(db, { org: DEMO_ORG_ID, repo: DEMO_REPO_ID }))[0]?.status).toBe("applied");
    // no ablation was ever saved: the week rule runs it once
    expect(ablate).toHaveBeenCalledTimes(1);
    expect(r.ablated).toBe(1);
    expect(await latestAblation(db, { org: DEMO_ORG_ID })).toMatchObject({ scenario: "M1", better: true });
    expect(await memorySleepTick(db, { now: new Date(), ablate })).toEqual({ slept: [], ablated: 0 });
  });

  it("аблация, която не може (Docker липсва), не спира съня", async () => {
    await db.query("insert into public.tasks (id, org_id, repo_id, type, agent, text) values ('t_sleep_2', $1, $2, 'bugfix', 'claude', 'x')", [DEMO_ORG_ID, DEMO_REPO_ID]);
    const tomorrow = new Date(Date.now() + 26 * 3600_000);
    await db.query("update public.memory_ablations set created_at = now() - interval '8 days'");
    const logs: string[] = [];
    const r = await memorySleepTick(db, { now: tomorrow, ablate: () => Promise.reject(new Error("docker down")), log: (l) => logs.push(l) });
    expect(r.slept.map((s) => s.status)).toEqual(["applied"]);
    expect(r.ablated).toBe(0);
    expect(logs.join("\n")).toContain("ablation skipped: docker down");
  });
});
