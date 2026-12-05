import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MemoryItem } from "@mandat/contract";
import { freshDb } from "../../../scripts/test-db.mjs";
import { renderCore } from "./core.js";
import { sleepPlan } from "./sleep.js";
import type { SleepPlan } from "./sleep.js";
import { addMemory, listSleeps, loadMemory, memoryHistory, runSleep, undoSleep } from "./store.js";
import type { MemorySql } from "./store.js";

const ORG = "00000000-0000-4000-8000-000000000001";
const ME = "10000000-0000-4000-8000-000000000002";
const REPO = "20000000-0000-4000-8000-000000000001";

describe("сънят в базата (ML4)", () => {
  let pg: { query: (q: string, p?: unknown[]) => Promise<{ rows: unknown[] }>; exec: (q: string) => Promise<unknown>; close: () => Promise<void> };
  let sql: MemorySql;
  const lesson = async (test: string) => {
    const r = await addMemory(sql, { org: ORG, user: ME, note: { text: `Changes here broke the existing test "tests/cart.spec.ts > ${test}"; run it before finishing.`, kind: "pitfall", scope: "project", basis: "observed", repo_id: REPO },
      source: "harness", actor: "worker", provenance: { evidence: [`D1:regression:tests/cart.spec.ts > ${test}`], learned_from: "verdict" } });
    if (!r.ok) throw new Error(r.reason);
    return r.item;
  };
  const snapshot = async () => (await loadMemory(sql, { org: ORG, user: ME, repo: REPO })).map((m) => [m.id, m.status, m.text, m.superseded_by]).sort();
  const core = async () => renderCore(await loadMemory(sql, { org: ORG, user: ME, repo: REPO, statuses: ["active"] }), REPO).hash;
  beforeAll(async () => {
    pg = (await freshDb()) as typeof pg;
    sql = { query: async <T>(q: string, p?: unknown[]) => ({ rows: (await pg.query(q, p)).rows as T[] }) };
    await pg.exec(`insert into auth.users (id, email) values ('${ME}', 'me@x.invalid');
      insert into public.orgs (id, name) values ('${ORG}', 'demo');
      insert into public.repos (id, org_id, provider, full_name, remote_url) values ('${REPO}', '${ORG}', 'local', 'shop', 'file:///x');`);
    await addMemory(sql, { org: ORG, user: ME, note: { text: "The cart keeps cents as integers", kind: "fact", scope: "project", basis: "user_said", repo_id: REPO }, source: "human", actor: `human:${ME}` });
  }, 60_000);
  afterAll(async () => pg.close());

  it("AC-4.2: повреден план → сънят се отказва целият; паметта е като преди; редът казва защо", async () => {
    await lesson("applies SAVE10");
    await lesson("rounds");
    await lesson("totals");
    const before = await snapshot();
    const broken = (items: readonly MemoryItem[], ctx: Parameters<typeof sleepPlan>[1]): SleepPlan => ({ ...sleepPlan(items, ctx), moves: items.filter((m) => m.status === "active").map((m) => ({ id: m.id, from: m.status, to: "archived" as const, why: "unused" as const })) });
    const r = await runSleep(sql, { org: ORG, user: ME, repo: REPO, facts: null, now: new Date(), planner: broken });
    expect(r).toMatchObject({ status: "refused" });
    expect(r.reason).toMatch(/golden set/);
    expect(await snapshot()).toEqual(before);
    expect((await listSleeps(sql, { org: ORG, repo: REPO }))[0]).toMatchObject({ status: "refused" });
  });

  it("AC-4.1 през базата: три капана с общ клас и същност → convention (проба); децата сочат към нея; ред applied с броеве", async () => {
    const r = await runSleep(sql, { org: ORG, user: ME, repo: REPO, facts: null, now: new Date() });
    expect(r).toMatchObject({ status: "applied", counts: { generalized: 1, children: 3 } });
    const all = await loadMemory(sql, { org: ORG, user: ME, repo: REPO });
    const conv = all.find((m) => m.kind === "convention");
    expect(conv).toMatchObject({ status: "trial", source: "consolidation" });
    const kids = all.filter((m) => m.kind === "pitfall");
    expect(kids.every((m) => m.status === "archived" && m.superseded_by === conv?.id)).toBe(true);
    expect((await memoryHistory(sql, { org: ORG, user: ME, id: kids[0]?.id ?? "" })).at(-1)).toMatchObject({ action: "merged", actor: "consolidation", after: { into: conv?.id, sleep: r.id } });
    // a second sleep the same night finds nothing new
    expect(await runSleep(sql, { org: ORG, user: ME, repo: REPO, facts: null, now: new Date() })).toMatchObject({ status: "applied", counts: { moves: 0, generalized: 0 } });
  });

  it("AC-4.3: „Върни“ на сън връща статусите и текстовете; хешът на ядрото е като преди съня; второ връщане не прави нищо", async () => {
    const list = await listSleeps(sql, { org: ORG, repo: REPO });
    const applied = list.filter((s) => s.status === "applied").at(-1);
    if (!applied) throw new Error("no sleep");
    const coreAfter = await core();
    const u = await undoSleep(sql, { org: ORG, id: applied.id });
    expect(u).toMatchObject({ ok: true });
    const all = await loadMemory(sql, { org: ORG, user: ME, repo: REPO });
    expect(all.filter((m) => m.kind === "pitfall").every((m) => m.status === "trial" && m.superseded_by === null)).toBe(true);
    expect(all.find((m) => m.kind === "convention")?.status).toBe("archived");
    expect(await core()).toBe(applied.core_before);
    expect(coreAfter).toBe(applied.core_after);
    expect((await listSleeps(sql, { org: ORG, repo: REPO })).find((s) => s.id === applied.id)?.status).toBe("undone");
    expect(await undoSleep(sql, { org: ORG, id: applied.id })).toEqual({ ok: false, reason: "not_applied" });
  });
});
