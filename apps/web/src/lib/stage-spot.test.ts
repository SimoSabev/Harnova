import { describe, expect, it } from "vitest";
import { DOCK_GAP, SPOT_BOTTOM, SPOT_EDGE, SPOT_PAD, dockShift, glide, holePath, inView, ringRadius, scrollBlock, settled } from "./stage-spot";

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

// D-882 (3.12.2026): with the new text font her line about the merge button wrapped to three lines and her bubble grew
// over the button she was naming ("this button is pressed by a person"). The bubble steps below the outlined module
// when it would cover it and there is room; otherwise it stays where it is.
describe("Nova's bubble does not cover the outlined module (D-882)", () => {
  const dock = { top: 489, left: 848, width: 415, height: 108 };
  const bar = { top: 457, left: 81, width: 1171, height: 60 };
  it("steps just below the module and its outline when it would cover it", () => {
    const dy = dockShift(dock, bar, 720);
    expect(dy).toBe(bar.top + bar.height + SPOT_PAD + DOCK_GAP - dock.top);
    expect(dock.top + dy).toBeGreaterThanOrEqual(bar.top + bar.height + SPOT_PAD);
    expect(dock.top + dy + dock.height).toBeLessThanOrEqual(720);
  });
  it("stays when it does not meet the module: above, below or beside it", () => {
    expect(dockShift(dock, { top: 100, left: 81, width: 1171, height: 200 }, 720)).toBe(0);
    expect(dockShift(dock, { top: 640, left: 81, width: 1171, height: 60 }, 720)).toBe(0);
    expect(dockShift(dock, { top: 457, left: 81, width: 300, height: 60 }, 720)).toBe(0);
  });
  it("stays when there is no room below the module", () => {
    expect(dockShift(dock, { top: 300, left: 81, width: 1171, height: 380 }, 720)).toBe(0);
  });
});
