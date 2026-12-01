import { describe, expect, it } from "vitest";
import { SPOT_BOTTOM, SPOT_EDGE, SPOT_PAD, glide, holePath, inView, ringRadius, scrollBlock, settled } from "./stage-spot";

// D-820 (Simo 1.12.2026: "choppy, and the outline does not go away"): the outline follows its module every frame and
// glides to the next one; the blur is one layer with a hole cut out of it (an even-odd path), not four boxes on timers.
const A = { top: 100, left: 50, width: 400, height: 200 };
const B = { top: 500, left: 300, width: 200, height: 100 };

describe("the stage's outline (D-820)", () => {
  it("glides towards the module, frame by frame, and lands on it", () => {
    let r = A;
    const seen: number[] = [];
    for (let i = 0; i < 40; i++) {
      r = glide(r, B, 16);
      seen.push(r.top);
    }
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeGreaterThanOrEqual(seen[i - 1]!);
    expect(seen[0]!).toBeLessThan(300);
    expect(r).toEqual(B);
  });
  it("a long pause between frames does not overshoot", () => {
    const r = glide(A, B, 2000);
    expect(r).toEqual(B);
  });
  it("cuts a rounded hole around the module out of the whole screen", () => {
    const p = holePath(1280, 800, A);
    expect(p.startsWith("M0 0H1280V800H0Z")).toBe(true);
    expect(p).toContain(`M${A.left - SPOT_PAD + 14} ${A.top - SPOT_PAD}`);
  });
  it("a tall module scrolls to its start, a short one to the middle", () => {
    expect(scrollBlock(300, 800)).toBe("center");
    expect(scrollBlock(700, 800)).toBe("start");
  });
  it("settled: the module has not moved since the last look", () => {
    expect(settled(A, { ...A, top: 100.4 })).toBe(true);
    expect(settled(A, B)).toBe(false);
    expect(settled(null, A)).toBe(false);
  });
  it("the outline stays inside the screen: a module at an edge or taller than the screen is cut to it (a projector clips edges)", () => {
    const m = SPOT_EDGE + SPOT_PAD;
    expect(inView({ top: 0, left: 380, width: 1060, height: 130 }, 1440, 900)).toEqual({ top: m, left: 380, width: 1440 - m - 380, height: 130 - m });
    // the bottom keeps clear of the stage line and Nova's caption
    expect(inView({ top: -400, left: 300, width: 800, height: 2000 }, 1440, 900)).toEqual({ top: m, left: 300, width: 800, height: 900 - m - SPOT_BOTTOM - SPOT_PAD });
    expect(inView(A, 1440, 900)).toEqual(A);
  });
  it("the ring's corners follow the module's own (its radius and the room around it)", () => {
    expect(ringRadius("12px")).toBe(12 + SPOT_PAD);
    expect(ringRadius("")).toBe(14);
    expect(ringRadius("9999px")).toBe(40);
    expect(holePath(1280, 800, A, 20)).toContain("A20 20");
  });
});
