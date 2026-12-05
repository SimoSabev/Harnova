import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { MemoryItem } from "@mandat/contract";
import { applySleepPlan, causeClass, goldenGate, sleepPlan } from "./sleep.js";
import type { SleepPlan } from "./sleep.js";
import { entitiesOf } from "./text.js";
import { utilityOf } from "./utility.js";

const REPO = "11111111-2222-4333-8444-555555555555";
const NOW = new Date("2026-12-06T12:00:00.000Z");
let n = 0;
const mem = (text: string, o: Partial<MemoryItem> = {}): MemoryItem => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, scope: "project", kind: "pitfall", text, status: "trial", source: "harness", basis: "observed", repo_id: REPO,
  entities: entitiesOf(text), pinned: false, uses: 0, last_used_at: null, created_at: "2026-12-01T10:00:00.000Z", invalid_at: null, superseded_by: null, provenance: {}, ...o,
});
const sig = (s: string) => ({ provenance: { evidence: [s] } });

describe("сънят: обобщаване (ML4, AC-4.1)", () => {
  it("класът на причината е <проверка>:<клас> на първия подпис", () => {
    expect(causeClass(mem("x", sig("D1:regression:tests/cart.spec.ts > a")))).toBe("D1:regression");
    expect(causeClass(mem("x"))).toBeNull();
  });
  it("три капана с обща същност и един клас → един кандидат convention (проба); изходните стават негови деца", () => {
    const a = mem('Changes here broke the existing test "tests/cart.spec.ts > applies SAVE10"; run it before finishing.', sig("D1:regression:tests/cart.spec.ts > applies SAVE10"));
    const b = mem('Changes here broke the existing test "tests/cart.spec.ts > rounds"; run it before finishing.', sig("D1:regression:tests/cart.spec.ts > rounds"));
    const c = mem('Changes here broke the existing test "tests/cart.spec.ts > totals"; run it before finishing.', { ...sig("D1:regression:tests/cart.spec.ts > totals"), status: "active" });
    const other = mem("The path .github/** is protected in this project; a change to it is refused.", sig("D3:protected_path:.github/**"));
    const plan = sleepPlan([a, b, c, other], { repo: REPO, utility: new Map(), facts: null, now: NOW });
    expect(plan.generalize).toHaveLength(1);
    const g = plan.generalize[0];
    expect(g?.children.sort()).toEqual([a.id, b.id, c.id].sort());
    expect(g?.text).toMatch(/^Convention: here 3 lessons failed on D1:regression around tests\/cart\.spec\.ts\./);
    expect(g?.evidence).toHaveLength(3);
    const after = applySleepPlan([a, b, c, other], plan, REPO);
    const conv = after.find((m) => m.kind === "convention");
    expect(conv).toMatchObject({ status: "trial", source: "consolidation", repo_id: REPO });
    expect(after.filter((m) => g?.children.includes(m.id)).every((m) => m.status === "archived" && m.superseded_by === conv?.id)).toBe(true);
  });
  it("два капана, различни класове, капан без подпис, закачен или от човек — без обобщение", () => {
    const t = (x: string, o: Partial<MemoryItem> = {}) => mem(`Changes here broke the existing test "src/cart.ts ${x}"`, o);
    expect(sleepPlan([t("a", sig("D1:regression:src/cart.ts a")), t("b", sig("D1:regression:src/cart.ts b"))], { repo: REPO, utility: new Map(), facts: null, now: NOW }).generalize).toEqual([]);
    expect(sleepPlan([t("a", sig("D1:regression:src/cart.ts a")), t("b", sig("D2:weakened:src/cart.ts b")), t("c", sig("D11:survived:src/cart.ts:3"))], { repo: REPO, utility: new Map(), facts: null, now: NOW }).generalize).toEqual([]);
    expect(sleepPlan([t("a", sig("D1:regression:src/cart.ts a")), t("b", sig("D1:regression:src/cart.ts b")), t("c")], { repo: REPO, utility: new Map(), facts: null, now: NOW }).generalize).toEqual([]);
    expect(sleepPlan([t("a", sig("D1:regression:src/cart.ts a")), t("b", sig("D1:regression:src/cart.ts b")), t("c", { ...sig("D1:regression:src/cart.ts c"), pinned: true })], { repo: REPO, utility: new Map(), facts: null, now: NOW }).generalize).toEqual([]);
    expect(sleepPlan([t("a", sig("D1:regression:src/cart.ts a")), t("b", sig("D1:regression:src/cart.ts b")), t("c", { ...sig("D1:regression:src/cart.ts c"), source: "human" })], { repo: REPO, utility: new Map(), facts: null, now: NOW }).generalize).toEqual([]);
  });
});

describe("сънят: преизчисляване, остаряване, ядро", () => {
  it("ходовете са таблицата от 3.7 по ползата; остарелите срещу main се изброяват; хешът на ядрото преди и след", () => {
    const helped = mem("The cart keeps cents as integers");
    const stale = mem("The discount lives in src/discount.ts", { status: "active", source: "human" });
    const u = new Map([[helped.id, utilityOf([1, 2, 3].map(() => ({ item_id: helped.id, at: "2026-12-05T10:00:00.000Z", helped: 2, harmed: false })), NOW)]]);
    const plan = sleepPlan([helped, stale], { repo: REPO, utility: u, facts: { files: new Set(["src/cart.ts"]), scripts: null }, now: NOW });
    expect(plan.moves).toEqual([{ id: helped.id, from: "trial", to: "active", why: "helped" }]);
    expect(plan.stale).toEqual([{ id: stale.id, why: ["path:src/discount.ts"] }]);
    expect(plan.coreBefore).not.toBe(plan.coreAfter);
    // the stale memory is not in the new core
    const after = applySleepPlan([helped, stale], plan, REPO);
    expect(after.find((m) => m.id === helped.id)?.status).toBe("active");
  });
});

describe("сънят: врата със златния набор (ML4, AC-4.2)", () => {
  it("истинският сън минава праговете на D-401", () => {
    expect(goldenGate(sleepPlan)).toMatchObject({ ok: true });
  });
  it("повреден план (архивира всичко) пада под праговете → вратата казва не", () => {
    const broken = (items: readonly MemoryItem[]): SleepPlan => ({ moves: items.filter((m) => m.status === "active").map((m) => ({ id: m.id, from: m.status, to: "archived", why: "unused" })), generalize: [], stale: [], coreBefore: "sha256:0", coreAfter: "sha256:0" } as unknown as SleepPlan);
    const g = goldenGate(broken);
    expect(g.ok).toBe(false);
    expect(g.result.recallAt5).toBeLessThan(0.9);
  });
});

describe("сънят не пуска модел и не излиза в мрежата (ML4, AC-4.4)", () => {
  it("модулът на съня не внася мрежа, прокси или канал; пакетът memory не зависи от тях", () => {
    const src = readFileSync(path.join(import.meta.dirname, "sleep.ts"), "utf8");
    const imports = [...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    expect(imports.every((i) => i?.startsWith("./") || i === "@mandat/contract")).toBe(true);
    const pkg = JSON.parse(readFileSync(path.join(import.meta.dirname, "..", "package.json"), "utf8")) as { dependencies?: Record<string, string> };
    expect(Object.keys(pkg.dependencies ?? {}).filter((d) => /proxy|channel|agents|sandbox|egress|research|fetch|http/.test(d))).toEqual([]);
  });
});
