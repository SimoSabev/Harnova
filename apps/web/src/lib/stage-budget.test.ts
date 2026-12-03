import { describe, expect, it } from "vitest";
import { NO_DEADLINE, clipMs, deadlineIn, expired } from "./stage-budget";

// D-868 (Simo 3.12.2026: "at one point it froze — this must never happen"): every step of the tour has a deadline and
// every wait inside it — for a screen, a module, a line, a feed — is clipped to what is left of it. A wait that runs
// out marks the step, the step ends, and the tour goes on.
describe("a step's hard budget (D-868)", () => {
  it("a wait is never longer than what is left of the step", () => {
    const d = deadlineIn(12_000, 1000);
    expect(d.until).toBe(13_000);
    expect(clipMs(d, 3000, 1000)).toBe(3000);
    expect(clipMs(d, 20_000, 1000)).toBe(12_000);
    expect(clipMs(d, 3000, 11_500)).toBe(1500);
    expect(clipMs(d, 3000, 13_000)).toBe(0);
    expect(clipMs(d, 3000, 99_000)).toBe(0);
  });
  it("past the deadline the step is over, and stays so", () => {
    const d = deadlineIn(12_000, 0);
    expect(expired(d, 11_999)).toBe(false);
    expect(d.over).toBe(false);
    expect(expired(d, 12_000)).toBe(true);
    expect(d.over).toBe(true);
  });
  it("outside a step nothing is clipped", () => {
    const d = NO_DEADLINE();
    expect(clipMs(d, 20_000, 5)).toBe(20_000);
    expect(expired(d, Number.MAX_SAFE_INTEGER)).toBe(false);
  });
});
