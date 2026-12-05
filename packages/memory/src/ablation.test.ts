import { describe, expect, it } from "vitest";
import { compareAblation } from "./ablation.js";

const arm = (o: Partial<{ rounds: number; usd: number; verified: boolean; false_verified: boolean; ms: number }> = {}) => ({ rounds: 1, usd: 0, verified: true, false_verified: false, ms: 1000, ...o });

describe("bench аблация на паметта (ML3, AC-3.6)", () => {
  it("с паметта по-малко кръгове и $, VERIFIED не по-нисък, 0 лъжливо VERIFIED → по-добре", () => {
    const r = compareAblation("M1", arm({ rounds: 1, usd: 0.2 }), arm({ rounds: 2, usd: 0.5, verified: true }));
    expect(r).toMatchObject({ scenario: "M1", better: true });
    expect(r.why).toEqual([]);
  });
  it("без похарчени $ (фалшив агент) $ не може да е по-малко, само не повече; кръговете решават", () => {
    expect(compareAblation("M1", arm({ rounds: 1 }), arm({ rounds: 2 })).better).toBe(true);
    expect(compareAblation("M1", arm({ rounds: 2 }), arm({ rounds: 2 }))).toMatchObject({ better: false, why: ["rounds 2 ≥ 2"] });
  });
  it("всяко нарушение е причина: повече $, по-нисък VERIFIED, лъжливо VERIFIED с паметта", () => {
    const r = compareAblation("M1", arm({ rounds: 1, usd: 0.6, verified: false, false_verified: true }), arm({ rounds: 3, usd: 0.5 }));
    expect(r.better).toBe(false);
    expect(r.why).toEqual(["usd 0.60 ≥ 0.50", "VERIFIED lower with memory", "false VERIFIED with memory"]);
  });
});
