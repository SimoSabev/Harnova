import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// WCAG 2.2: text needs 4.5:1 (1.4.3), the border that shows where a control is needs 3:1 (1.4.11). Checked for both
// themes on every ground the person can pick in Appearance, from the token file itself.
const css = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "tokens.css"), "utf8");

function vars(selector: string): Record<string, string> {
  const at = css.indexOf(selector);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  return Object.fromEntries([...body.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1] as string, m[2] as string]));
}
const lum = (h: string): number => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string): number => {
  const [hi = 0, lo = 0] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const dark = vars(':root,\n:root[data-theme="dark"]');
const light = vars(':root[data-theme="light"] {');
const THEMES: [string, Record<string, string>][] = [
  ["dark night", dark],
  ["light night", light],
  ...(["graphite", "warm", "black"].flatMap((g) => [
    [`dark ${g}`, { ...dark, ...vars(`:root[data-ground="${g}"] {`) }],
    [`light ${g}`, { ...light, ...vars(`:root[data-ground="${g}"][data-theme="light"] {`) }],
  ]) as [string, Record<string, string>][]),
];

const TEXT: [string, string[]][] = [
  ["ink", ["canvas", "panel", "raised"]],
  ["mute", ["canvas", "panel", "raised"]],
  ["faint", ["canvas", "panel", "raised"]],
  ["ok", ["panel", "ok-soft"]],
  ["warn", ["panel", "warn-soft"]],
  ["bad", ["panel", "bad-soft"]],
  ["info", ["panel", "info-soft"]],
  ["accent-ink", ["accent"]],
];

describe.each(THEMES)("contrast of %s", (_name, k) => {
  const get = (n: string): string => {
    const v = k[n];
    expect(v, `--${n}`).toBeDefined();
    return v as string;
  };
  it("text is at least 4.5:1 on every surface it sits on", () => {
    const low = TEXT.flatMap(([fg, bgs]) => bgs.map((bg) => ({ pair: `${fg} on ${bg}`, r: Number(ratio(get(fg), get(bg)).toFixed(2)) }))).filter((x) => x.r < 4.5);
    expect(low).toEqual([]);
  });
  it("the border of a control (--control) is at least 3:1 on the page and on a panel", () => {
    const low = ["canvas", "panel"].map((bg) => ({ bg, r: Number(ratio(get("control"), get(bg)).toFixed(2)) })).filter((x) => x.r < 3);
    expect(low).toEqual([]);
  });
});
