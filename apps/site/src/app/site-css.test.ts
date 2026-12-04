import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// D-905: the scroll story moves only what the compositor moves cheaply (transform, opacity) — no layout property is
// animated — and it stands still for anyone who asked the system for less motion.
const css = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "site.css"), "utf8");
const LAYOUT = /\b(width|height|top|left|right|bottom|margin|padding|inset|font-size|grid-template|flex-basis|all)\b/;

describe("site.css motion (D-905)", () => {
  it("every transition and animated property is transform or opacity", () => {
    const props = [
      ...[...css.matchAll(/transition-property:\s*([^;]+);/g)].map((m) => m[1] ?? ""),
      ...[...css.matchAll(/transition:\s*([^;]+);/g)].map((m) => m[1] ?? "").filter((v) => v.trim() !== "none" && !v.includes("!important")),
    ];
    expect(props.length).toBeGreaterThan(0);
    for (const p of props) expect(p, p).not.toMatch(LAYOUT);
    for (const block of css.matchAll(/@keyframes[^{]+\{([\s\S]*?)\n\}/g)) expect(block[1] ?? "").not.toMatch(new RegExp(`${LAYOUT.source}\\s*:`));
  });

  it("reduced motion stops every transition and animation", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*transition: none !important[\s\S]*animation: none !important/);
  });

  it("the stage scenes switch on data-step, not on scroll position in script", () => {
    for (const step of ["task", "sandbox", "checks", "verdict", "ledger"]) expect(css, step).toContain(`[data-step="${step}"]`);
  });
});
