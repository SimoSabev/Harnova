import { describe, expect, it } from "vitest";
import { memoryBlock, renderCore, shortId } from "./core.js";
import { REPO, OTHER_REPO, mem } from "./items.test-helper.js";
import { estimateTokens } from "./text.js";

describe("замразеното ядро (D-400)", () => {
  it("само активни; „Ти“ = обхват user, „Проект“ = обхват project на този проект", () => {
    const items = [
      mem("Отговаряй на български", { kind: "preference" }),
      mem("Ползвам pnpm", { kind: "preference", status: "pending" }),
      mem("Тестовете са с vitest", { scope: "project", repo_id: REPO, kind: "command" }),
      mem("Друг проект ползва jest", { scope: "project", repo_id: OTHER_REPO }),
      mem("Стар факт", { status: "invalid" }),
    ];
    const c = renderCore(items, REPO);
    expect(c.user.map((x) => x.text)).toEqual(["Отговаряй на български"]);
    expect(c.project.map((x) => x.text)).toEqual(["Тестовете са с vitest"]);
    expect(renderCore(items, null).project).toEqual([]);
  });
  it("ред: закачени, после по вид (предпочитания → конвенции → команди → капани → факти), после употреба", () => {
    const items = [mem("факт а"), mem("капан б", { kind: "pitfall" }), mem("предпочитание в", { kind: "preference" }), mem("факт г", { uses: 5 }), mem("закачен факт", { pinned: true })];
    expect(renderCore(items, null).user.map((x) => x.text)).toEqual(["закачен факт", "предпочитание в", "капан б", "факт г", "факт а"]);
  });
  it("бюджетът се спазва: каквото не влиза, отива в dropped; заетостта е в проценти", () => {
    const items = Array.from({ length: 40 }, (_, i) => mem(`Предпочитание номер ${i} с малко повече текст за да заема място`, { kind: "preference" }));
    const c = renderCore(items, null, { user: 100, project: 100 });
    expect(c.tokens.user).toBeLessThanOrEqual(100);
    expect(c.user.length + c.dropped.length).toBe(40);
    expect(c.dropped.length).toBeGreaterThan(0);
    expect(c.fill.user).toBeGreaterThan(100);
  });
  it("AC-3.3: с мерена полза — закачени, после по полза, после по вид; бюджетът (500 + 800) не се надхвърля при никоя полза", () => {
    const a = mem("факт с полза", { scope: "project", repo_id: REPO });
    const b = mem("предпочитание без полза", { scope: "project", repo_id: REPO, kind: "preference" });
    const c = mem("закачен капан", { scope: "project", repo_id: REPO, kind: "pitfall", pinned: true });
    const d = mem("неизмерен факт", { scope: "project", repo_id: REPO });
    const u = new Map([[a.id, 0.9], [b.id, 0.2]]);
    expect(renderCore([a, b, c, d], REPO, undefined, u).project.map((x) => x.text)).toEqual(["закачен капан", "факт с полза", "неизмерен факт", "предпочитание без полза"]);
    // the budget holds for every utility (a table of cases instead of a property test: fast-check is not a dependency)
    const many = Array.from({ length: 60 }, (_, i) => mem(`Проектен спомен ${i} с достатъчно текст, за да заема място в ядрото`, { scope: i % 2 ? "project" : "user", repo_id: i % 2 ? REPO : null }));
    for (const seed of [0, 1, 7, 42]) {
      const util = new Map(many.map((m, i) => [m.id, ((i * 37 + seed * 11) % 100) / 100]));
      const core = renderCore(many, REPO, undefined, util);
      expect(core.tokens.user).toBeLessThanOrEqual(500);
      expect(core.tokens.project).toBeLessThanOrEqual(800);
      const kept = core.project.map((m) => util.get(m.id) ?? 0.5);
      expect(kept).toEqual([...kept].sort((x, y) => y - x));
      const worstKept = Math.min(...kept);
      expect(core.dropped.filter((m) => m.scope === "project").every((m) => (util.get(m.id) ?? 0.5) <= worstKept)).toBe(true);
    }
  });
  it("хешът зависи от съдържанието, не от реда на входа", () => {
    const a = mem("едно"), b = mem("две");
    expect(renderCore([a, b], null).hash).toBe(renderCore([b, a], null).hash);
    expect(renderCore([a], null).hash).not.toBe(renderCore([a, b], null).hash);
    expect(renderCore([a, b], null).hash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});

describe("блокът с памет за агента", () => {
  it("раздели само ако имат нещо; празна памет → null", () => {
    const u = mem("Отговаряй на български");
    const p = mem("Тестовете са с vitest", { scope: "project", repo_id: REPO });
    const r = mem("SAVE10 е кодът за отстъпка", { scope: "project", repo_id: REPO });
    const b = memoryBlock(renderCore([u, p], REPO), [r]);
    // ML1: each line carries the memory's short id, so the agent can cite it (USED: m:<id>)
    const s = (x: { id: string }) => `[m:${shortId(x.id)}]`;
    expect(b?.text).toBe(`About the person:\n- ${s(u)} Отговаряй на български\nAbout this project:\n- ${s(p)} Тестовете са с vitest\nRelevant to this task:\n- ${s(r)} SAVE10 е кодът за отстъпка\n`);
    expect(shortId("abcdef01-2345-4678-9abc-def012345678")).toBe("12345678");
    expect(b?.tokens).toBe(estimateTokens(b?.text ?? ""));
    expect(b?.hash).toMatch(/^sha256:/);
    expect(memoryBlock(renderCore([], null), [])).toBeNull();
  });
  it("извадката не повтаря ядрото", () => {
    const x = mem("Отговаряй на български");
    const b = memoryBlock(renderCore([x], null), [x]);
    expect(b?.text).not.toContain("Relevant");
  });
  it("ML2: пробите са отделна част „непотвърдени“, до 3; епизодите никога не влизат", () => {
    const u = mem("Отговаряй на български");
    const ep = mem("Episode: bugfix task t_1, attempt 1: FAILED; $0.10.", { kind: "episode" });
    const trials = [1, 2, 3, 4].map((i) => mem(`Проба ${i}`, { status: "trial", scope: "project", repo_id: REPO }));
    const b = memoryBlock(renderCore([u, ep], REPO), [ep], trials);
    expect(b?.text).not.toContain("Episode");
    expect(b?.text).toContain("Unconfirmed hints (learned from earlier tasks, may be wrong):\n");
    expect(b?.trials).toEqual(trials.slice(0, 3).map((t) => t.id));
    expect(b?.text).not.toContain("Проба 4");
  });
});
