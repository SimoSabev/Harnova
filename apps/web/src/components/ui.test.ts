import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Hex, SIGNAL, StatusBadge, Tip } from "./ui";
import type { Tone } from "../lib/status";

// D-599: a status is a shape + a word + a colour (the Harnova brand kit), so it reads without colour vision: a diamond
// waits on you, a triangle is the agents working, a tick is proven, a cross failed, a dot is closed.
describe("signals (D-599)", () => {
  it("every tone has its own shape", () => {
    const tones: Tone[] = ["amber", "blue", "green", "red", "gray"];
    const shapes = tones.map((t) => SIGNAL[t].shape);
    expect(new Set(shapes).size).toBe(tones.length);
    expect(SIGNAL.amber.shape).toBe("sig-diamond");
    expect(SIGNAL.blue.shape).toBe("sig-run");
    expect(SIGNAL.green.shape).toBe("sig-tick");
    expect(SIGNAL.red.shape).toBe("sig-cross");
    expect(SIGNAL.gray.shape).toBe("sig-dot");
  });
  it("the badge carries the shape and the word, never the colour alone", () => {
    const html = renderToStaticMarkup(createElement(StatusBadge, { tone: "amber", label: "Чака теб" }));
    expect(html).toContain("sig-diamond");
    expect(html).toContain("Чака теб");
    expect(html).not.toContain("hex");
  });
  it("a mark without a tone is the accent diamond", () => {
    const html = renderToStaticMarkup(createElement(Hex, {}));
    expect(html).toContain("sig-diamond");
    expect(html).toContain("bg-accent");
  });
});

// D-631 (Simo 26.11.2026, "сега мога да драгвам UI-то"): the send button's tooltip hung 68px past the right edge of
// the window, so the whole page could be dragged sideways. Its tooltip opens above, aligned to the right; and the page
// itself never scrolls sideways whatever hangs out.
describe("nothing drags the page sideways (D-631)", () => {
  it("a tooltip at the right end opens above the control, aligned to its right edge", () => {
    const html = renderToStaticMarkup(createElement(Tip, { label: "Send", side: "top-end" }, createElement("button")));
    expect(html).toMatch(/class="tip [^"]*bottom-full[^"]*right-0/);
    expect(html).not.toContain("-translate-x-1/2");
  });
  it("the page clips what hangs out sideways instead of scrolling", () => {
    const css = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../app/globals.css"), "utf8");
    expect(css).toMatch(/html,\s*body\s*\{[^}]*overflow-x:\s*clip/);
  });
});

// D-632 (Simo 26.11.2026): on a phone the task box is taller than 8.5rem (its chips wrap), and Nova covered them. Nova
// now sits as high as the box really is (the box writes its height to --composer-h).
describe("Nova stays above the task box (D-632)", () => {
  it("the dock's lift is the box's measured height", () => {
    const css = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../app/globals.css"), "utf8");
    expect(css).toMatch(/\.nova-dock\s*\{\s*bottom:\s*calc\(var\(--composer-h/);
    const ws = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "workspace.tsx"), "utf8");
    expect(ws).toMatch(/ResizeObserver/);
    expect(ws).toContain("--composer-h");
  });
});

// D-877: on stage the LIVE / PREPARED badge sits in the top left corner, where the settings' own column (D-873) starts;
// the column moves below the badge so its first row is not covered.
describe("on stage the settings column starts below the badge (D-877)", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  it("the column is marked and the stage rule moves it down", () => {
    expect(readFileSync(path.join(here, "settings-nav.tsx"), "utf8")).toContain('data-side="settings"');
    const css = readFileSync(path.join(here, "../app/globals.css"), "utf8");
    expect(css).toMatch(/body\[data-stage-on\] \[data-side="settings"\]\s*\{\s*padding-top:\s*2\.75rem/);
  });
});

// D-882: on stage Nova's bubble steps below the outlined module when it would cover it (lib/stage-spot.ts decides how
// far; the outline component writes the step; the stylesheet moves the bubble by it, only on stage). The step is a
// bottom margin, never a transform or a translate: the stage's own fixed parts (its hint line, its panel) are drawn
// inside the dock, and a transformed dock would become the box they are fixed to.
describe("on stage Nova's bubble can step aside (D-882)", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  it("the stylesheet moves the bubble by the step the outline writes, without a transform", () => {
    const css = readFileSync(path.join(here, "../app/globals.css"), "utf8");
    expect(css).toMatch(/body\[data-stage-on\] \.nova-dock\s*\{\s*margin-bottom:\s*calc\(-1 \* var\(--stage-dock-dy, 0px\)\)/);
    expect(css).not.toMatch(/\.nova-dock\s*\{[^}]*(translate|transform)\s*:/);
    const spot = readFileSync(path.join(here, "stage-spot.tsx"), "utf8");
    expect(spot).toContain('setProperty("--stage-dock-dy"');
    expect(spot).toContain('removeProperty("--stage-dock-dy")');
  });
});
