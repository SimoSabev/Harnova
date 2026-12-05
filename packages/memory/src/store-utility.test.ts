import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDb } from "../../../scripts/test-db.mjs";
import { compareAblation } from "./ablation.js";
import { shortId } from "./core.js";
import { addMemory, applyUtility, latestAblation, loadMemory, loopStats, medianAttempts, saveAblation, memoryHistory, recordCitations, recordOutcome, recordUsage, utilityOfItems } from "./store.js";
import type { MemorySql } from "./store.js";

const ORG = "00000000-0000-4000-8000-000000000001";
const ME = "10000000-0000-4000-8000-000000000002";
const REPO = "20000000-0000-4000-8000-000000000001";

describe("полза и забравяне в базата (ML3)", () => {
  let pg: { query: (q: string, p?: unknown[]) => Promise<{ rows: unknown[] }>; exec: (q: string) => Promise<unknown>; close: () => Promise<void> };
  let sql: MemorySql;
  let n = 0;
  /** a task of type bugfix that ended at `attempt` with `result` (its last_result) */
  const task = async (result: "VERIFIED" | "FAILED", attempt = 1): Promise<string> => {
    const id = `t_util_${++n}`;
    await pg.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, attempt, last_result) values ($1, $2, $3, 'bugfix', 'claude', 'x', $4, $5)", [id, ORG, REPO, attempt, result]);
    return id;
  };
  /** one attempt: the memories shown, the ones cited, the verdict */
  const run = async (o: { core?: string[]; trials?: string[]; held?: string[]; cite?: string[]; result: "VERIFIED" | "FAILED"; attempt?: number; failing?: string[] }) => {
    const id = await task(o.result, o.attempt ?? 1);
    const attempt = o.attempt ?? 1;
    await recordUsage(sql, { org: ORG, task_id: id, attempt, core_tokens: 10, recall_tokens: 0, core: o.core ?? [], recall: [], trials: o.trials ?? [], held: o.held ?? [], hash: null });
    if (o.cite) await recordCitations(sql, { org: ORG, task_id: id, attempt, cited: o.cite.map((x) => `m:${shortId(x)}`) });
    const median = await medianAttempts(sql, { org: ORG, repo: REPO, type: "bugfix" });
    await recordOutcome(sql, { org: ORG, task_id: id, attempt, result: o.result, median, failing: o.failing ?? [] });
    return id;
  };
  const project = async (text: string, source: "harness" | "human"): Promise<string> => {
    const r = await addMemory(sql, { org: ORG, user: ME, note: { text, kind: "pitfall", scope: "project", basis: "observed", repo_id: REPO }, source, actor: source === "human" ? `human:${ME}` : "worker" });
    if (!r.ok) throw new Error(r.reason);
    return r.item.id;
  };
  const status = async (id: string) => (await loadMemory(sql, { org: ORG, user: ME, repo: REPO })).find((m) => m.id === id)?.status;
  beforeAll(async () => {
    pg = (await freshDb()) as typeof pg;
    sql = { query: async <T>(q: string, p?: unknown[]) => ({ rows: (await pg.query(q, p)).rows as T[] }) };
    await pg.exec(`insert into auth.users (id, email) values ('${ME}', 'me@x.invalid');
      insert into public.orgs (id, name) values ('${ORG}', 'demo');
      insert into public.repos (id, org_id, provider, full_name, remote_url) values ('${REPO}', '${ORG}', 'local', 'shop', 'file:///x');`);
  }, 60_000);
  afterAll(async () => pg.close());

  it("изходът се записва с ефекта: цитиран → 2, нецитиран → 0,5, задържан от монетата → 0; медианата е по VERIFIED задачите", async () => {
    const a = await project("Discounts are applied before tax in the cart", "harness");
    const b = await project("Shipping is free above 50 euro in the cart", "harness");
    const c = await project("Coupons are case insensitive in the cart", "harness");
    const id = await run({ trials: [a, b], held: [c], cite: [a], result: "VERIFIED" });
    const rows = (await pg.query("select item_id::text as item_id, slot, helped, harmed, outcome from public.memory_exposures where task_id = $1 order by slot, rank", [id])).rows as { item_id: string; helped: number }[];
    expect(Object.fromEntries(rows.map((r) => [r.item_id, Number(r.helped)]))).toEqual({ [a]: 2, [b]: 0.5, [c]: 0 });
    expect(await medianAttempts(sql, { org: ORG, repo: REPO, type: "bugfix" })).toBe(1);
  });

  it("AC-3.1 през базата: проба с 3 „помогнал“ става активна (събитие promoted от worker)", async () => {
    const t = await project("The cart keeps cents as integers", "harness");
    expect(await status(t)).toBe("trial");
    for (let i = 0; i < 3; i++) await run({ trials: [t], cite: [t], result: "VERIFIED" });
    const u = (await utilityOfItems(sql, { org: ORG, ids: [t], now: new Date() })).get(t);
    expect(u).toMatchObject({ helped: 3, harmed: 0, shown: 3 });
    const moves = await applyUtility(sql, { org: ORG, user: ME, repo: REPO, now: new Date() });
    expect(moves.find((m) => m.id === t)).toMatchObject({ from: "trial", to: "active", why: "helped" });
    expect(await status(t)).toBe("active");
    const h = await memoryHistory(sql, { org: ORG, user: ME, id: t });
    expect(h.at(-1)).toMatchObject({ action: "promoted", actor: "worker", after: { status: "active", why: "helped", helped: 3, harmed: 0 } });
  });

  it("AC-3.2 през базата: активен, цитиран в 2 провала по същия файл → проба (demoted); провал по друго не вреди", async () => {
    const r = await addMemory(sql, { org: ORG, user: ME, note: { text: "Edit src/cart.ts only through the helper", kind: "pitfall", scope: "project", basis: "user_said", repo_id: REPO }, source: "human", actor: `human:${ME}` });
    if (!r.ok) throw new Error(r.reason);
    const m = r.item.id;
    expect(await status(m)).toBe("active");
    await run({ core: [m], cite: [m], result: "FAILED", failing: ["D3:protected:.github/workflows/ci.yml"] });
    await run({ core: [m], cite: [m], result: "FAILED", failing: ["D1:regression:src/cart.ts > rounds"] });
    expect((await applyUtility(sql, { org: ORG, user: ME, repo: REPO, now: new Date() })).find((x) => x.id === m)).toBeUndefined();
    await run({ core: [m], cite: [m], result: "FAILED", failing: ["D11:survived:src/cart.ts:12"] });
    const moves = await applyUtility(sql, { org: ORG, user: ME, repo: REPO, now: new Date() });
    expect(moves.find((x) => x.id === m)).toMatchObject({ from: "active", to: "trial", why: "harmed", source: "human" });
    expect(await status(m)).toBe("trial");
    // a harmful human trial is not made invalid by the harness (the person decides)
    await run({ trials: [m], cite: [m], result: "FAILED", failing: ["D1:regression:src/cart.ts > totals"] });
    expect((await applyUtility(sql, { org: ORG, user: ME, repo: REPO, now: new Date() })).find((x) => x.id === m)).toBeUndefined();
    expect(await status(m)).toBe("trial");
  });

  it("проба от харнеса с 2 „навредил“ → невалидна; второ прилагане не прави нищо", async () => {
    const t = await project("Run pnpm test:unit before finishing", "harness");
    await run({ trials: [t], cite: [t], result: "FAILED", failing: ["MUST_PASS:failed:pnpm test:unit"] });
    await run({ trials: [t], cite: [t], result: "FAILED", failing: ["MUST_PASS:failed:pnpm test:unit"] });
    const moves = await applyUtility(sql, { org: ORG, user: ME, repo: REPO, now: new Date() });
    expect(moves.find((x) => x.id === t)).toMatchObject({ to: "invalid", why: "harmed" });
    expect(await applyUtility(sql, { org: ORG, user: ME, repo: REPO, now: new Date() })).toEqual([]);
  });

  it("лентата „Цикъл“: научени, издигнати и свалени за 7 дни; делът помогнали от излаганията с присъда", async () => {
    const l = await loopStats(sql, { org: ORG, days: 30 });
    expect(l.week).toEqual({ learned: 5, promoted: 1, demoted: 2 });
    expect(l.helpedPct).toBeGreaterThan(0);
    expect(l.helpedPct).toBeLessThan(100);
  });

  it("AC-3.6: отчетът от аблацията се пази и се чете последният", async () => {
    expect(await latestAblation(sql, { org: ORG })).toBeNull();
    const arm = { rounds: 2, usd: 0, verified: true, false_verified: false, ms: 10 };
    await saveAblation(sql, { org: ORG, repo: REPO, report: compareAblation("M1", { ...arm, rounds: 3 }, arm) });
    await saveAblation(sql, { org: ORG, repo: null, report: compareAblation("M1", { ...arm, rounds: 1 }, arm) });
    expect(await latestAblation(sql, { org: ORG })).toMatchObject({ scenario: "M1", better: true, with: { rounds: 1 }, at: expect.any(String) });
  });
});
