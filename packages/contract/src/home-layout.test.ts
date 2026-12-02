import { describe, expect, it } from "vitest";
import { HOME_DEFAULT, HOME_PRESETS, HOME_WIDGETS, HomeLayout, homePreset, parseHomeLayout } from "./home-layout.js";

// D-827 (Simo 2.12.2026): Home is the person's own — every block shown or hidden, in their order, at a size and in a
// colour from a fixed palette, at a density; whole-layout presets; kept per person on the server.
describe("HomeLayout (D-827)", () => {
  it("every preset is a valid layout with every block once", () => {
    for (const p of HOME_PRESETS) {
      const l = homePreset(p);
      expect(HomeLayout.safeParse(l).success).toBe(true);
      expect(l.preset).toBe(p);
      expect([...l.widgets.map((w) => w.id)].sort()).toEqual([...HOME_WIDGETS].sort());
    }
    expect(HOME_DEFAULT.preset).toBe("overview");
  });
  it("the stage preset shows what the tour outlines: the tiles and the next step", () => {
    const shown = homePreset("stage").widgets.filter((w) => w.show).map((w) => w.id);
    expect(shown).toContain("pulse");
    expect(shown).toContain("next");
  });
  it("focus shows few blocks, the next step and what needs you first and large", () => {
    const w = homePreset("focus").widgets;
    expect(w.slice(0, 2).map((x) => [x.id, x.show, x.size])).toEqual([["next", true, "l"], ["waiting", true, "l"]]);
    expect(w.filter((x) => x.show).length).toBeLessThan(HOME_WIDGETS.length);
  });
  it("a preset is a fresh copy (editing one never changes the next)", () => {
    const a = homePreset("overview");
    (a.widgets[0] as { show: boolean }).show = !a.widgets[0]?.show;
    expect(homePreset("overview").widgets[0]?.show).toBe(HOME_DEFAULT.widgets[0]?.show);
  });
  it("only known blocks, sizes, colours and densities pass; no block twice; nothing extra", () => {
    const ok = homePreset("overview");
    expect(HomeLayout.safeParse({ ...ok, density: "huge" }).success).toBe(false);
    expect(HomeLayout.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(HomeLayout.safeParse({ ...ok, widgets: [{ id: "next", show: true, size: "xl", color: "auto" }] }).success).toBe(false);
    expect(HomeLayout.safeParse({ ...ok, widgets: [{ id: "next", show: true, size: "s", color: "#ff0000" }] }).success).toBe(false);
    expect(HomeLayout.safeParse({ ...ok, widgets: [{ id: "x", show: true, size: "s", color: "auto" }] }).success).toBe(false);
    const twice = { id: "next", show: true, size: "s", color: "auto" };
    expect(HomeLayout.safeParse({ ...ok, widgets: [twice, twice] }).success).toBe(false);
  });
  it("parse: a saved layout keeps its order; a block it does not know yet is added hidden at the end; junk → the default", () => {
    const saved = { v: 1, preset: "custom", density: "compact", fold: false, widgets: [{ id: "running", show: true, size: "l", color: "coral" }, { id: "next", show: false, size: "s", color: "auto" }] };
    const l = parseHomeLayout(saved);
    expect(l.widgets.slice(0, 2)).toEqual(saved.widgets);
    expect(l.widgets).toHaveLength(HOME_WIDGETS.length);
    expect(l.widgets.slice(2).every((w) => !w.show)).toBe(true);
    expect(l.density).toBe("compact");
    expect(parseHomeLayout(null)).toEqual(HOME_DEFAULT);
    expect(parseHomeLayout({ v: 2 })).toEqual(HOME_DEFAULT);
    expect(parseHomeLayout("nope")).toEqual(HOME_DEFAULT);
  });
});
