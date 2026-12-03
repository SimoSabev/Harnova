import { describe, expect, it } from "vitest";
import { CAMERA_MAX, DRIFT, IDENTITY, cameraFor, unproject } from "./stage-camera";

// D-821 (Simo: "like those AI OS demo videos"): a virtual camera — the page zooms into a small module (a field, a
// button) so the hall sees it, the module in the middle; a big one is shown as it is. The page never shows empty space.
const MAIN = { top: 0, left: 68, width: 1372, height: 900 };
const VIEW = { width: 1440, height: 900 };

describe("the stage's camera (D-821)", () => {
  it("a small module: zoom in (at most CAMERA_MAX), its centre towards the middle of the screen", () => {
    const btn = { top: 600, left: 700, width: 160, height: 44 };
    const c = cameraFor(btn, MAIN, VIEW);
    expect(c.scale).toBe(CAMERA_MAX);
    const cx = MAIN.left + c.tx + c.scale * (btn.left + btn.width / 2 - MAIN.left);
    const cy = MAIN.top + c.ty + c.scale * (btn.top + btn.height / 2 - MAIN.top);
    expect(Math.abs(cx - VIEW.width / 2)).toBeLessThan(260);
    expect(Math.abs(cy - VIEW.height / 2)).toBeLessThan(200);
  });
  it("D-868 (the critic: \"the left column is cut off\"): the look never cuts a side of the page — it closes in evenly from left and right, whatever side the module is on, and only as far as the page's own margin", () => {
    const pad = 22; // the page's content starts this far from its edge
    for (const b of [{ top: 320, left: 760, width: 560, height: 30 }, { top: 150, left: 90, width: 300, height: 40 }, { top: 500, left: 1100, width: 200, height: 44 }]) {
      const c = cameraFor(b, MAIN, VIEW);
      const cutLeft = -c.tx;
      const cutRight = (c.scale - 1) * MAIN.width + c.tx;
      expect(Math.abs(cutLeft - cutRight)).toBeLessThanOrEqual(1);
      expect(cutLeft / c.scale).toBeLessThanOrEqual(pad + 6);
    }
  });
  it("D-868 (Simo 3.12.2026: \"zoom only slightly, much less than now\"): the closest look is a slight one", () => {
    expect(CAMERA_MAX).toBeLessThanOrEqual(1.04);
    expect(DRIFT).toBeLessThanOrEqual(1.02);
    // a button, a field, a card: none comes closer than that
    for (const b of [{ top: 600, left: 700, width: 160, height: 44 }, { top: 300, left: 300, width: 600, height: 120 }, { top: 200, left: 200, width: 900, height: 400 }]) {
      const s = cameraFor(b, MAIN, VIEW).scale;
      expect(s).toBeGreaterThan(1);
      expect(s).toBeLessThanOrEqual(1.04);
    }
  });
  it("a big module: a slow push only; none where the beat asks for none (a full-width strip)", () => {
    expect(cameraFor({ top: 60, left: 100, width: 1300, height: 780 }, MAIN, VIEW).scale).toBe(DRIFT);
    expect(cameraFor({ top: 60, left: 100, width: 1300, height: 780 }, MAIN, VIEW, { drift: false })).toEqual(IDENTITY);
  });
  it("never shows space outside the page: the zoomed page still covers its own box", () => {
    const corner = { top: 10, left: 80, width: 120, height: 40 };
    const c = cameraFor(corner, MAIN, VIEW);
    expect(c.tx).toBeLessThanOrEqual(0);
    expect(c.ty).toBeLessThanOrEqual(0);
    expect(c.tx).toBeGreaterThanOrEqual(-(c.scale - 1) * MAIN.width);
    expect(c.ty).toBeGreaterThanOrEqual(-(c.scale - 1) * MAIN.height);
  });
  it("a box seen through the camera comes back to where it is on the page", () => {
    const c = { scale: 1.25, tx: -100, ty: -50 };
    const b = { top: 300, left: 400, width: 100, height: 40 };
    const seen = { top: MAIN.top + c.ty + c.scale * (b.top - MAIN.top), left: MAIN.left + c.tx + c.scale * (b.left - MAIN.left), width: b.width * c.scale, height: b.height * c.scale };
    const back = unproject(seen, MAIN, c);
    expect(back.top).toBeCloseTo(b.top);
    expect(back.left).toBeCloseTo(b.left);
    expect(back.width).toBeCloseTo(b.width);
  });
});
