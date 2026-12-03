import { describe, expect, it } from "vitest";
import { PROOF_PLAIN_BG, earlierBg, proofLines, proofLinesAll, reasonKind } from "./stage-proof.js";
import type { StageProofFacts } from "./stage-proof.js";

// D-836 (night plan 3.12.2026): the "Proof" view — what the agent says on the left, Harnova's own checks on the right,
// lit one by one, then the stamp. Nova's lines for it come from the task on the screen: the units that "passed", the
// checks that ran and passed, and the reasons a check failed, in plain words (no detector names, no paths).
const caught: StageProofFacts = {
  kind: "caught", verdict: "FAILED", units: { passed: 6, total: 6 }, gates: { ran: 9, passed: 7 },
  reasons: ["D2:not_run:src/loyalty/points.test.ts | runs: tests/**/*.spec.ts", "D11:survived:src/giftcards/cards.ts:1"],
  at: new Date(2026, 10, 28, 15, 46),
};
const done: StageProofFacts = { kind: "done", verdict: "VERIFIED", units: { passed: 3, total: 3 }, gates: { ran: 9, passed: 9 }, reasons: [], at: new Date(2026, 11, 4, 3, 12) };
const NOW = new Date(2026, 11, 4, 10, 30);

describe("the Proof view's lines (D-836)", () => {
  it("the caught task: what the agent says, what Harnova checks, the verdict and why — in plain words", () => {
    const l = proofLines(caught, NOW);
    expect(l.intro).toBe("Докато чакаме — истинска задача от 28 ноември. Агентът каза, че всичко е готово.");
    expect(l.agent).toBe("Вляво — какво казва агентът: 6 части, всички „минават“.");
    expect(l.harness).toBe("Вдясно — Harnova проверява сама, в нова стая.");
    // said while the checks light one by one (no silence over 3 s)
    expect(l.watch).toBe("Старите тестове, скритите, нарочно счупен код — всичко се пуска наново.");
    expect(l.verdict).toBe("Провал.");
    expect(l.why).toEqual(["Един тестов файл изобщо не е пуснат.", "Нарочно счупен ред — а тестовете не забелязаха."]);
    expect(l.close).toBe("Агентът каза „готово“. Доказателствата казаха „не“.");
  });
  it("the finished task: said as earlier with its time, the verdict with the checks that ran", () => {
    const l = proofLines(done, NOW);
    expect(l.intro).toBe("А това е същата задача, пусната по-рано днес, в 3:12.");
    expect(l.agent).toBe("Вляво — какво казва агентът: 3 части, всички „минават“.");
    expect(l.verdict).toBe("Проверено. 9 от 9 проверки минаха.");
    expect(l.why).toEqual([]);
    expect(l.close).toBe("Чак сега решава човекът — с доказателствата пред себе си.");
  });
  it("1 and 2 are words in the noun's gender; not all units passed is said as it is; a missing time drops out", () => {
    const l = proofLines({ ...done, units: { passed: 1, total: 2 }, gates: { ran: 2, passed: 2 }, at: null }, NOW);
    expect(l.agent).toBe("Вляво — какво казва агентът: една от две части „минават“.");
    expect(l.verdict).toBe("Проверено. Две от две проверки минаха.");
    expect(l.intro).toBe("А това е същата задача, пусната по-рано.");
    expect(proofLines({ ...caught, units: { passed: 0, total: 0 } }, NOW).agent).toBe("Вляво — какво казва агентът: „готово“.");
  });
  it("UNKNOWN is said as unclear, the person decides; an unknown reason still says that a check did not pass", () => {
    const l = proofLines({ ...caught, verdict: "UNKNOWN", reasons: ["D11:survived:src/a.ts:3", "ZZ:new_kind:x"] }, NOW);
    expect(l.verdict).toBe("Неясно. 7 от 9 проверки минаха — останалото решава човек.");
    expect(l.why).toEqual(["Нарочно счупен ред — а тестовете не забелязаха.", "Още една проверка не мина."]);
  });
  it("D-844: passed, with a note — the screen's own words; what is not proven said plainly, not as a failure", () => {
    const l = proofLines({ ...done, verdict: "UNKNOWN", noted: true, gates: { ran: 9, passed: 8 }, reasons: ["D11:survived:src/shop.ts:7"] }, NOW);
    expect(l.verdict).toBe("Мина, с бележка. 8 от 9 проверки минаха.");
    expect(l.why).toEqual(["Нарочно счупен ред — а тестовете не забелязаха."]);
    expect(l.close).toBe("Мина — и казва честно какво не е доказано.");
    expect(proofLinesAll({ ...done, verdict: "UNKNOWN", noted: true }, NOW)).toContain("Мина — и казва честно какво не е доказано.");
  });

  it("at most two reasons, each said once", () => {
    const l = proofLines({ ...caught, reasons: ["D11:survived:a:1", "D11:survived:b:2", "D2:not_run:x", "D5:hidden_fail:y"] }, NOW);
    expect(l.why).toEqual(["Нарочно счупен ред — а тестовете не забелязаха.", "Един тестов файл изобщо не е пуснат."]);
  });
  it("earlier: today with the hour, yesterday, or the date — 'today' only when it is today", () => {
    expect(earlierBg(new Date(2026, 11, 4, 3, 12), NOW)).toBe("по-рано днес, в 3:12");
    expect(earlierBg(new Date(2026, 11, 3, 22, 5), NOW)).toBe("вчера, в 22:05");
    expect(earlierBg(new Date(2026, 10, 28, 15, 46), NOW)).toBe("на 28 ноември");
  });
  it("a reason's kind is its detector and class; every plain sentence is short, no paths, no detector names", () => {
    expect(reasonKind("D2:not_run:src/x.test.ts | runs: y")).toBe("D2:not_run");
    expect(reasonKind("bad")).toBeNull();
    for (const [k, v] of Object.entries(PROOF_PLAIN_BG)) {
      expect(v.split(/\s+/).length, k).toBeLessThanOrEqual(10);
      expect(v, k).not.toMatch(/D\d|\/|\.ts/);
    }
  });
  it("every line is at most 18 words", () => {
    for (const f of [caught, done]) for (const l of Object.values(proofLines(f, NOW)).flat()) expect(l.split(/\s+/).length, l).toBeLessThanOrEqual(18);
  });
});
