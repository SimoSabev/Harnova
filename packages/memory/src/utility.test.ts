import { describe, expect, it } from "vitest";
import type { MemoryItem } from "@mandat/contract";
import { HALF_LIFE_DAYS, effectOf, nextStatus, utilityOf } from "./utility.js";
import type { ExposureFact } from "./utility.js";

const NOW = new Date("2026-12-06T12:00:00.000Z");
const DAY = 86_400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * DAY).toISOString();
const ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const fact = (o: Partial<ExposureFact> = {}): ExposureFact => ({ item_id: ID, at: ago(1), helped: 0, harmed: false, ...o });
const item = (o: Partial<MemoryItem> = {}): MemoryItem => ({
  id: ID, scope: "project", kind: "pitfall", text: "The cart rounds half up", status: "trial", source: "harness", basis: "observed", repo_id: "11111111-2222-4333-8444-555555555555",
  entities: [], pinned: false, uses: 0, last_used_at: null, created_at: ago(5), invalid_at: null, superseded_by: null, provenance: {}, ...o,
});

describe("полза на спомен (ML3, 3.6)", () => {
  it("помогнал: VERIFIED с не повече опити от медианата; цитиран тежи 2, нецитиран 0,5; навредил: цитиран, FAILED и провалът назовава същата същност", () => {
    const m = { text: "Run the test tests/cart.spec.ts before finishing" };
    expect(effectOf(m, { slot: "core", cited: true, result: "VERIFIED", attempt: 1, median: 1, failing: [] })).toEqual({ helped: 2, harmed: false });
    expect(effectOf(m, { slot: "recall", cited: false, result: "VERIFIED", attempt: 1, median: 1, failing: [] })).toEqual({ helped: 0.5, harmed: false });
    expect(effectOf(m, { slot: "core", cited: true, result: "VERIFIED", attempt: 3, median: 1, failing: [] })).toEqual({ helped: 0, harmed: false });
    expect(effectOf(m, { slot: "core", cited: true, result: "FAILED", attempt: 1, median: 1, failing: ["D1:regression:tests/cart.spec.ts > rounds"] })).toEqual({ helped: 0, harmed: true });
    // a failure that names something else is not this memory's harm; an uncited memory does not harm
    expect(effectOf(m, { slot: "core", cited: true, result: "FAILED", attempt: 1, median: 1, failing: ["D3:protected:.github/workflows/ci.yml"] })).toEqual({ helped: 0, harmed: false });
    expect(effectOf(m, { slot: "core", cited: false, result: "FAILED", attempt: 1, median: 1, failing: ["D1:regression:tests/cart.spec.ts > rounds"] })).toEqual({ helped: 0, harmed: false });
    // a trial held back by the coin was not in front of the agent: no effect either way
    expect(effectOf(m, { slot: "held", cited: false, result: "VERIFIED", attempt: 1, median: 1, failing: [] })).toEqual({ helped: 0, harmed: false });
  });
  it("AC-3.5: излагане отпреди 60 дни тежи половин", () => {
    expect(HALF_LIFE_DAYS).toBe(60);
    const fresh = utilityOf([fact({ helped: 2, at: ago(0) })], NOW);
    const old = utilityOf([fact({ helped: 2, at: ago(60) })], NOW);
    // Beta(1 + w, 1): the mean is (1 + w) / (2 + w)
    expect(fresh.utility).toBeCloseTo(3 / 4, 6);
    expect(old.utility).toBeCloseTo(2 / 3, 6);
    expect(utilityOf([], NOW)).toEqual({ utility: 0.5, helped: 0, harmed: 0, shown: 0, last_shown: null });
  });
  it("броевете за праговете са на излаганията, не на теглата; held не е излагане", () => {
    const s = utilityOf([fact({ helped: 0.5 }), fact({ helped: 2 }), fact({ harmed: true }), fact({ held: true })], NOW);
    expect(s).toMatchObject({ helped: 2, harmed: 1, shown: 3 });
  });
});

describe("издигане и сваляне (ML3, таблицата в 3.7)", () => {
  const helped3 = [fact({ helped: 2 }), fact({ helped: 2 }), fact({ helped: 0.5 })];
  it("AC-3.1: проба с 3 „помогнал“ и 0 „навредил“ става активна; с 2 „навредил“ става невалидна", () => {
    expect(nextStatus(item(), utilityOf(helped3, NOW), NOW)).toEqual({ to: "active", why: "helped" });
    expect(nextStatus(item(), utilityOf([...helped3, fact({ harmed: true }), fact({ harmed: true })], NOW), NOW)).toEqual({ to: "invalid", why: "harmed" });
    // 3 helped but one harm: stays a trial
    expect(nextStatus(item(), utilityOf([...helped3, fact({ harmed: true })], NOW), NOW)).toBeNull();
  });
  it("проба без полза: 10 излагания без „помогнал“ или 30 дни без излагане → архив", () => {
    expect(nextStatus(item(), utilityOf(Array.from({ length: 10 }, () => fact()), NOW), NOW)).toEqual({ to: "archived", why: "unhelpful" });
    expect(nextStatus(item(), utilityOf(Array.from({ length: 9 }, () => fact()), NOW), NOW)).toBeNull();
    expect(nextStatus(item({ created_at: ago(31) }), utilityOf([], NOW), NOW)).toEqual({ to: "archived", why: "unseen" });
    expect(nextStatus(item({ created_at: ago(40) }), utilityOf([fact({ at: ago(31) })], NOW), NOW)).toEqual({ to: "archived", why: "unseen" });
    expect(nextStatus(item({ created_at: ago(40) }), utilityOf([fact({ at: ago(29) })], NOW), NOW)).toBeNull();
  });
  it("AC-3.2: активен с 2 „навредил“ и полза < 0,4 → проба (излиза от ядрото); с полза ≥ 0,4 остава", () => {
    const harmed = [fact({ harmed: true }), fact({ harmed: true }), fact(), fact()];
    expect(nextStatus(item({ status: "active" }), utilityOf(harmed, NOW), NOW)).toEqual({ to: "trial", why: "harmed" });
    expect(nextStatus(item({ status: "active" }), utilityOf([...harmed, ...helped3], NOW), NOW)).toBeNull();
  });
  it("AC-3.2: човешки спомен никога не се архивира сам; неползван спомен от харнеса — след 90 дни", () => {
    const unused = { created_at: ago(200), last_used_at: ago(120) };
    expect(nextStatus(item({ status: "active", source: "human", ...unused }), utilityOf([], NOW), NOW)).toBeNull();
    expect(nextStatus(item({ status: "active", source: "chat", ...unused }), utilityOf([], NOW), NOW)).toBeNull();
    expect(nextStatus(item({ status: "active", source: "harness", ...unused }), utilityOf([], NOW), NOW)).toEqual({ to: "archived", why: "unused" });
    expect(nextStatus(item({ status: "active", source: "agent_sandbox", created_at: ago(200), last_used_at: ago(80) }), utilityOf([], NOW), NOW)).toBeNull();
    // a human memory that harms still leaves the core (it stays visible as a trial, never deleted)
    expect(nextStatus(item({ status: "active", source: "human" }), utilityOf([fact({ harmed: true }), fact({ harmed: true })], NOW), NOW)).toEqual({ to: "trial", why: "harmed" });
  });
  it("закаченото и епизодите не се местят сами; pending чака човека", () => {
    const harmed = utilityOf([fact({ harmed: true }), fact({ harmed: true })], NOW);
    expect(nextStatus(item({ status: "active", pinned: true }), harmed, NOW)).toBeNull();
    expect(nextStatus(item({ status: "active", kind: "episode", created_at: ago(400) }), utilityOf([], NOW), NOW)).toBeNull();
    expect(nextStatus(item({ status: "pending" }), harmed, NOW)).toBeNull();
  });
});
