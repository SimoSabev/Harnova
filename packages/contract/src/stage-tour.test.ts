import { describe, expect, it } from "vitest";
import { NOVA_STAGE_CONTEXT_BG, TOUR_APPROVE_BY_PERSON, TOUR_DEFAULT_PROMPT, TOUR_FILLERS, TOUR_HOOK, TOUR_SLATE, TOUR_STEPS, tourLine, tourLinesAhead } from "./stage-tour.js";
import type { StageFeed } from "./stage.js";
import { stageCue, stageLineOf } from "./voice.js";

// D-819 (Simo 1.12.2026): Nova shows Harnova — a short, quick tour where she works the app herself: Home, where a task
// starts, she types the prompt and sends it, the real interview begins, research (marked and typed, not sent), the other
// pages at a glance, then one prepared task to its verdict, started by her (no waiting for Simo). Every module she talks
// about is outlined and the rest blurred. Lines are short and spoken; every number comes from the screen.
const feed = (o: Partial<StageFeed> = {}): StageFeed => ({ criteria: 5, tests: 1, job: null, ...o });
const data = (o: Partial<{ live: StageFeed }> = {}) => ({ task: "Двойно обозначаване на цените в евро и лева", project: "", live: feed(), done: feed(), ...o });

describe("Nova's tour of Harnova (D-819)", () => {
  it("goes Home → a new task she types and sends → the real interview → research → other pages → one task to its verdict → hands over", () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual([
      "home", "home-next", "start", "type", "send", "interview", "thinking", "questions",
      "final", "oracle", "approve", "working",
      "research", "research-type", "projects", "memory", "models",
      "waiting", "verdict", "change", "handover",
    ]);
    // D-821: the other pages come while the agent works — one story, the clock running
    expect(TOUR_STEPS.filter((s) => s.meanwhile).map((s) => s.id)).toEqual(["research", "research-type", "projects", "memory", "models"]);
    expect(TOUR_STEPS.find((s) => s.id === "type")?.action).toBe("type_prompt");
    expect(TOUR_STEPS.find((s) => s.id === "send")?.action).toBe("send");
    expect(TOUR_STEPS.find((s) => s.id === "thinking")?.action).toBe("wait_turn");
    expect(TOUR_STEPS.find((s) => s.id === "research-type")?.action).toBe("type_research");
    expect(TOUR_STEPS.find((s) => s.id === "approve")?.action).toBe("approve");
    expect(TOUR_STEPS.find((s) => s.id === "waiting")?.action).toBe("wait_sealed");
    for (const id of ["verdict", "change"]) expect(TOUR_STEPS.find((s) => s.id === id)?.needs).toBe("sealed");
    // D-820: the research form itself, not the latest report
    expect(TOUR_STEPS.find((s) => s.id === "research")?.path).toBe("/research?new=1");
  });
  it("every module she talks about is outlined; every line is short and spoken", () => {
    for (const s of TOUR_STEPS) {
      if (s.id !== "handover") expect(s.focus, s.id).not.toBeNull();
      const line = tourLine(s, data({ live: feed({ job: { status: "sealed", verdict: "VERIFIED", gates: [{ id: "D5.hidden", status: "pass" }, { id: "D1.base_tests", status: "pass" }] } }) }));
      expect(line.length, s.id).toBeGreaterThan(5);
      expect(line.split(/\s+/).length, s.id).toBeLessThanOrEqual(26);
      expect(line, s.id).not.toMatch(/c_[a-z0-9]|t_[a-z0-9]|\bVERIFIED\b/);
    }
  });
  it("the numbers come from the task on the screen; a missing one drops its clause", () => {
    const spec = TOUR_STEPS.find((s) => s.id === "final")!;
    const oracle = TOUR_STEPS.find((s) => s.id === "oracle")!;
    expect(tourLine(spec, data())).toContain("5 проверими критерия");
    // D-820: 1 and 2 as words, in the noun's gender (a voice reads "2" as "две")
    expect(tourLine(oracle, data())).toBe("Ето един скрит тест. Агентът не го вижда, а старият код не го минава.");
    expect(tourLine(oracle, data({ live: feed({ tests: 2 }) }))).toContain("два скрити теста");
    expect(tourLine(spec, data({ live: feed({ criteria: 2 }) }))).toContain("два проверими критерия");
    expect(tourLine(spec, data({ live: feed({ criteria: 0 }) }))).not.toMatch(/\b0\b/);
    expect(tourLine(oracle, data({ live: feed({ tests: 0 }) }))).not.toMatch(/\b0\b/);
  });
  it("D-824: she types a brand-new project's first task — a small online shop, built from nothing", () => {
    expect(TOUR_DEFAULT_PROMPT).toBe("Направи малък онлайн магазин: продукти, търсене и количка с обща сума");
    expect(TOUR_DEFAULT_PROMPT.split(/\s+/).length).toBeLessThanOrEqual(12);
  });
  it("D-823: the task shown to the end is the one she just typed, prepared earlier — said as such", () => {
    const spec = TOUR_STEPS.find((s) => s.id === "final")!;
    expect(tourLine(spec, data({ live: feed({ criteria: 3 }) }))).toBe("Тази задача я подготвих по-рано, за да я видим докрай. Спецификацията има 3 проверими критерия.");
    expect(tourLine(spec, data({ live: feed({ criteria: 0 }) }))).toBe("Тази задача я подготвих по-рано, за да я видим докрай. Ето спецификацията с проверимите критерии.");
  });
  it("the verdict is said as it is, with the checks that ran; still working is said too", () => {
    const v = TOUR_STEPS.find((s) => s.id === "verdict")!;
    const sealed = (verdict: "VERIFIED" | "FAILED" | "UNKNOWN") => data({ live: feed({ job: { status: "sealed", verdict, gates: [{ id: "D5.hidden", status: "pass" }, { id: "D1.base_tests", status: verdict === "FAILED" ? "fail" : "pass" }] } }) });
    // D-820: the verdict word in small letters (a voice shouts or spells capitals), the counts as words
    expect(tourLine(v, sealed("VERIFIED"))).toBe("Присъдата — проверено. Две от две независими проверки минаха.");
    expect(tourLine(v, sealed("FAILED"))).toBe("Присъдата — провал. Една проверка не мина, и това стига.");
    expect(tourLine(v, sealed("UNKNOWN"))).toMatch(/^Присъдата — неясно\. Две от две/);
    for (const k of ["VERIFIED", "FAILED", "UNKNOWN"] as const) expect(tourLine(v, sealed(k))).not.toMatch(/[А-Я]{3,}/);
    const w = TOUR_STEPS.find((s) => s.id === "waiting")!;
    expect(tourLine(w, data({ live: feed({ job: { status: "running", verdict: null, gates: [] } }) }))).toMatch(/не вярва на думата/);
  });
  it("while the agent works she fills the wait with short facts, never the same one twice", () => {
    expect(TOUR_FILLERS.length).toBeGreaterThanOrEqual(3);
    expect(new Set(TOUR_FILLERS).size).toBe(TOUR_FILLERS.length);
    for (const f of TOUR_FILLERS) expect(f.split(/\s+/).length).toBeLessThanOrEqual(22);
  });
  it("the stage context: lines word for word, no tools while the tour runs, short answers if Simo asks", () => {
    expect(NOVA_STAGE_CONTEXT_BG).toContain("[СЦЕНА]");
    expect(NOVA_STAGE_CONTEXT_BG).toMatch(/дословно/);
    expect(NOVA_STAGE_CONTEXT_BG).toMatch(/не викаш инструменти/);
  });
  it("D-820: a cue's line comes back out of it whole", () => {
    expect(stageLineOf(stageCue("Пиша задачата."))).toBe("Пиша задачата.");
    expect(stageLineOf("без реплика")).toBe("без реплика");
  });
  it("D-820: she answers Simo's go-ahead herself with the short line, and stays silent in a silence", () => {
    expect(NOVA_STAGE_CONTEXT_BG).toContain("„С удоволствие. Гледайте екрана.“");
    expect(NOVA_STAGE_CONTEXT_BG).toMatch(/не питаш дали някой е там/);
  });
  it("D-821: one story with a hook, big words on the key beats and a closing slate — short, spoken, no ids", () => {
    expect(TOUR_HOOK.split(/\s+/).length).toBeLessThanOrEqual(8);
    expect(TOUR_SLATE.line).toBe("Агентите пишат. Harnova доказва.");
    const kicked = TOUR_STEPS.filter((s) => s.kicker).map((s) => [s.id, s.kicker]);
    expect(kicked).toEqual([["type", "ЗАДАЧА"], ["interview", "ИНТЕРВЮ"], ["final", "СПЕЦИФИКАЦИЯ"], ["oracle", "СКРИТИ ТЕСТОВЕ"], ["working", "ПЯСЪЧНИК"], ["research", "ПРОУЧВАНЕ"], ["memory", "ПАМЕТ"], ["verdict", "ПРИСЪДА"]]);
    for (const [, k] of kicked) expect(String(k).length).toBeLessThanOrEqual(16);
  });
  it("D-821: every line the tour may say before the verdict, to be made in her voice before she says it", () => {
    const lines = tourLinesAhead(data());
    expect(lines).toContain(tourLine(TOUR_STEPS.find((s) => s.id === "home")!, data()));
    expect(lines).toContain(TOUR_APPROVE_BY_PERSON);
    expect(lines).toContain("Ето точно какво е променено, ред по ред. Последната дума е на човека.");
    for (const f of TOUR_FILLERS) expect(lines).toContain(f);
    expect(lines.some((l) => l.startsWith("Присъдата"))).toBe(false);
    expect(new Set(lines).size).toBe(lines.length);
  });
});
