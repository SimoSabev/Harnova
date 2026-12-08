import { describe, expect, it } from "vitest";
import { HOME_DEFAULT, homePreset } from "@mandat/contract";
import { blockStyle, homeGrid, moveBefore, moveWidget, setWidget, toneVar } from "./home-layout";

// D-827 (Simo 2.12.2026): "да не седят еднакви неща, да е динамично, лесно и разбираемо с един поглед". Home places its
// blocks by the state: the most urgent is the largest, an empty block folds into one quiet line at the bottom (the empty
// "Running now" took half the screen), and a row is never left half empty.
const state = (o: Partial<{ steps: number; waiting: number; running: number; done: number; projects: number; noBrief: number }> = {}) => ({ steps: 1, waiting: 5, running: 0, done: 3, projects: 2, noBrief: 1, ...o });
const spans = (g: ReturnType<typeof homeGrid>) => g.blocks.map((b) => [b.id, b.span]);

describe("Home's grid follows the state (D-827)", () => {
  it("nothing runs: what needs you takes the whole row; the empty block folds to the quiet line", () => {
    const g = homeGrid(HOME_DEFAULT, state(), { editing: false });
    expect(spans(g)).toEqual([["next", 12], ["pulse", 12], ["waiting", 12], ["projects", 6], ["done", 6]]);
    expect(g.quiet).toEqual(["running"]);
  });
  it("work waits and runs: what needs you is the larger of the two", () => {
    const g = homeGrid(HOME_DEFAULT, state({ running: 2 }), { editing: false });
    expect(spans(g).slice(2, 4)).toEqual([["waiting", 8], ["running", 4]]);
    expect(g.quiet).toEqual([]);
  });
  it("nothing waits: what runs is the large one; no step folds the next step too", () => {
    const g = homeGrid(HOME_DEFAULT, state({ waiting: 0, running: 2, steps: 0 }), { editing: false });
    expect(spans(g)).toEqual([["pulse", 12], ["running", 12], ["projects", 6], ["done", 6]]);
    expect(g.quiet).toEqual(["next", "waiting"]);
  });
  it("a row is filled by its last auto block; a size the person chose is kept", () => {
    const l = setWidget(setWidget(HOME_DEFAULT, "done", { show: false }), "projects", { size: "auto" });
    expect(spans(homeGrid(l, state(), { editing: false })).at(-1)).toEqual(["projects", 12]);
    const fixed = setWidget(setWidget(HOME_DEFAULT, "done", { show: false }), "projects", { size: "s" });
    expect(spans(homeGrid(fixed, state(), { editing: false })).at(-1)).toEqual(["projects", 4]);
    // the last auto block of the row grows, also when a fixed one stands after it
    const mixed = setWidget(HOME_DEFAULT, "done", { size: "s" });
    expect(spans(homeGrid(mixed, state(), { editing: false })).slice(-2)).toEqual([["projects", 8], ["done", 4]]);
    const sizes = setWidget(setWidget(HOME_DEFAULT, "waiting", { size: "m" }), "pulse", { size: "l" });
    expect(spans(homeGrid(sizes, state(), { editing: false })).slice(1, 3)).toEqual([["pulse", 12], ["waiting", 6]]);
  });
  it("without folding, an empty block keeps its place and size", () => {
    const g = homeGrid({ ...HOME_DEFAULT, fold: false }, state(), { editing: false });
    expect(g.quiet).toEqual([]);
    expect(g.blocks.map((b) => b.id)).toEqual(["next", "pulse", "waiting", "running", "projects", "done"]);
    expect(g.blocks.find((b) => b.id === "running")?.empty).toBe(true);
  });
  it("editing shows every block in its order, the hidden ones too, and folds nothing", () => {
    const g = homeGrid(homePreset("focus"), state(), { editing: true });
    expect(g.blocks.map((b) => [b.id, b.show])).toEqual([["next", true], ["waiting", true], ["running", true], ["pulse", false], ["projects", false], ["done", false]]);
    expect(g.quiet).toEqual([]);
  });
  it("a hidden block is not on Home", () => {
    const g = homeGrid(homePreset("focus"), state({ running: 1 }), { editing: false });
    expect(g.blocks.map((b) => b.id)).toEqual(["next", "waiting", "running"]);
  });
});

describe("editing Home (D-827)", () => {
  it("a change makes the layout custom and changes only that block", () => {
    const l = setWidget(HOME_DEFAULT, "running", { color: "coral", size: "l" });
    expect(l.preset).toBe("custom");
    expect(l.widgets.find((w) => w.id === "running")).toEqual({ id: "running", show: true, size: "l", color: "coral" });
    expect(l.widgets.filter((w) => w.id !== "running")).toEqual(HOME_DEFAULT.widgets.filter((w) => w.id !== "running"));
  });
  it("up and down move one place; at the edge nothing moves", () => {
    expect(moveWidget(HOME_DEFAULT, "pulse", -1).widgets.map((w) => w.id).slice(0, 2)).toEqual(["pulse", "next"]);
    expect(moveWidget(HOME_DEFAULT, "next", -1)).toEqual(HOME_DEFAULT);
    expect(moveWidget(HOME_DEFAULT, "done", 1)).toEqual(HOME_DEFAULT);
  });
  it("dragging puts a block before another", () => {
    expect(moveBefore(HOME_DEFAULT, "done", "pulse").widgets.map((w) => w.id)).toEqual(["next", "done", "pulse", "waiting", "running", "projects"]);
    expect(moveBefore(HOME_DEFAULT, "done", "done")).toEqual(HOME_DEFAULT);
  });
  it("colour: auto is the block's state; a chosen colour is a theme token, never a free value", () => {
    expect(toneVar("waiting", "auto", state())).toBe("var(--warn)");
    expect(toneVar("waiting", "auto", state({ waiting: 0 }))).toBe("var(--idle)");
    expect(toneVar("running", "auto", state({ running: 1 }))).toBe("var(--info)");
    expect(toneVar("running", "auto", state())).toBe("var(--idle)");
    expect(toneVar("running", "coral", state())).toBe("var(--bad)");
    expect(toneVar("done", "cyan", state())).toBe("var(--ok)");
  });
});

// D-1053 (design concept "Дневник"): a block is a quiet panel; colour only where it says something.
describe("blockStyle (D-1053)", () => {
  it("a block with the automatic colour has no tint and no bar", () => {
    for (const id of ["waiting", "running", "projects", "done"] as const) expect(blockStyle(id, "auto", "var(--warn)")).toBeUndefined();
  });
  it("the next step has a bar on its left edge: it is the one call to act", () => {
    expect(blockStyle("next", "auto", "var(--warn)")).toEqual({ boxShadow: "inset 3px 0 0 var(--warn)" });
  });
  it("a colour the person chose shows as a line along the top", () => {
    expect(blockStyle("done", "coral", "var(--bad)")).toEqual({ boxShadow: "inset 0 2px 0 var(--bad)" });
  });
});
