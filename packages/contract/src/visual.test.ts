import { describe, expect, it } from "vitest";
import { CHAT_SAY_MAX } from "./conversation.js";
import { VISUAL_FENCE, VISUAL_HTML_MAX, VISUAL_SVG_MAX, VisualSpec, splitVisuals, visualPromptHint } from "./visual.js";

// D-900: a visual object is data — a model (the agent, Nova) or the app describes it, the app draws it with its own parts.
describe("VisualSpec (D-900)", () => {
  it("accepts each kind the app draws", () => {
    const specs: unknown[] = [
      { kind: "steps", title: "Flow", steps: [{ label: "Interview", state: "done" }, { label: "Spec", state: "now", note: "3 criteria" }, { label: "Tests", state: "next" }] },
      { kind: "bars", title: "Tests", unit: "tests", bars: [{ label: "before", value: 0, max: 9, tone: "bad" }, { label: "after", value: 9, max: 9, tone: "ok" }] },
      { kind: "timeline", title: "Agent", spans: [{ lane: "read", label: "src/a.ts", start_s: 0, end_s: 2.5 }, { lane: "edit", label: "src/a.ts", start_s: 2.5, end_s: 4, tone: "info" }] },
      { kind: "grid", title: "Verdict", cells: [{ label: "D1", tone: "ok", note: "9/9" }, { label: "D2", tone: "warn" }] },
      { kind: "metrics", title: "Cost", items: [{ label: "Tokens", value: "12 400" }, { label: "Cost", value: "$0.12", hint: "budget $2" }] },
      { kind: "svg", title: "Sketch", svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>' },
    ];
    for (const s of specs) expect(VisualSpec.safeParse(s).success, JSON.stringify(s)).toBe(true);
  });

  it("refuses an unknown kind, extra keys, bad numbers and too much", () => {
    expect(VisualSpec.safeParse({ kind: "video", title: "x", src: "a.mp4" }).success).toBe(false);
    expect(VisualSpec.safeParse({ kind: "metrics", title: "x", items: [{ label: "a", value: "1" }], onclick: "x" }).success).toBe(false);
    expect(VisualSpec.safeParse({ kind: "bars", title: "x", bars: [{ label: "a", value: -1 }] }).success).toBe(false);
    expect(VisualSpec.safeParse({ kind: "bars", title: "x", bars: [{ label: "a", value: Number.NaN }] }).success).toBe(false);
    expect(VisualSpec.safeParse({ kind: "timeline", title: "x", spans: [{ lane: "a", label: "b", start_s: 3, end_s: 1 }] }).success).toBe(false);
    expect(VisualSpec.safeParse({ kind: "steps", title: "x", steps: [] }).success).toBe(false);
    expect(VisualSpec.safeParse({ kind: "grid", title: "x".repeat(200), cells: [{ label: "a", tone: "ok" }] }).success).toBe(false);
    expect(VisualSpec.safeParse({ kind: "svg", title: "x", svg: `<svg>${"a".repeat(VISUAL_SVG_MAX)}</svg>` }).success).toBe(false);
  });

  it("an svg must be one svg element, never a page", () => {
    expect(VisualSpec.safeParse({ kind: "svg", title: "x", svg: "<html><body><svg></svg></body></html>" }).success).toBe(false);
    expect(VisualSpec.safeParse({ kind: "svg", title: "x", svg: "<p>hi</p>" }).success).toBe(false);
  });
});

describe("splitVisuals (D-900)", () => {
  const fence = (body: string): string => "```" + VISUAL_FENCE + "\n" + body + "\n```";

  it("text without a fence stays one text part", () => {
    expect(splitVisuals("plain words")).toEqual([{ kind: "text", text: "plain words" }]);
  });

  it("cuts a fenced visual out of the text, in order", () => {
    const spec = { kind: "metrics", title: "Cost", items: [{ label: "Tokens", value: "10" }] };
    const parts = splitVisuals(`Before\n${fence(JSON.stringify(spec))}\nAfter`);
    expect(parts).toEqual([
      { kind: "text", text: "Before\n" },
      { kind: "visual", spec },
      { kind: "text", text: "\nAfter" },
    ]);
  });

  it("a fence that is not a valid visual is a bad part (shown as such), never drawn", () => {
    const parts = splitVisuals(fence('{"kind":"video","title":"x"}'));
    expect(parts).toHaveLength(1);
    expect(parts[0]?.kind).toBe("bad");
    expect(splitVisuals(fence("not json"))[0]?.kind).toBe("bad");
  });

  it("an unclosed fence (the model still writing) is left as text", () => {
    const text = "Look:\n```" + VISUAL_FENCE + '\n{"kind":"metrics"';
    expect(splitVisuals(text)).toEqual([{ kind: "text", text }]);
  });

  it("other code fences are untouched", () => {
    const text = "```ts\nconst a = 1;\n```";
    expect(splitVisuals(text)).toEqual([{ kind: "text", text }]);
  });
});

// D-901: dynamic visuals — a document, a diagram played step by step, a story of screens (a browser), live HTML
describe("dynamic VisualSpec kinds (D-901)", () => {
  const diagram = {
    kind: "diagram", title: "How the check works", direction: "right",
    nodes: [{ id: "task", label: "Task" }, { id: "agent", label: "Agent in sandbox", tone: "info" }, { id: "check", label: "Hidden tests", tone: "warn" }, { id: "verdict", label: "Verdict", tone: "ok" }],
    edges: [{ from: "task", to: "agent" }, { from: "agent", to: "check", label: "diff" }, { from: "check", to: "verdict" }],
    steps: [{ note: "You give a task", nodes: ["task"] }, { note: "The agent works", nodes: ["agent"], edges: [0] }],
  };
  const story = {
    kind: "story", title: "Opening the browser",
    frames: [
      { caption: "I open the shop", browser: { url: "http://localhost:5173/", title: "Shop", blocks: [{ type: "heading", text: "Shop" }, { type: "input", text: "Search" }, { type: "button", text: "Add to cart" }], cursor: 2 } },
      { caption: "The cart has one item" },
    ],
  };
  it("accepts a document, a diagram, a story and html", () => {
    for (const s of [
      { kind: "doc", title: "Plan", markdown: "# Plan\n\n- one\n- two" },
      diagram,
      story,
      { kind: "html", title: "Counter", html: "<button onclick=\"this.textContent++\">0</button>" },
    ]) expect(VisualSpec.safeParse(s).success, JSON.stringify(s).slice(0, 80)).toBe(true);
  });
  it("a diagram's edges and steps name nodes that exist", () => {
    expect(VisualSpec.safeParse({ ...diagram, edges: [{ from: "task", to: "nowhere" }] }).success).toBe(false);
    expect(VisualSpec.safeParse({ ...diagram, steps: [{ note: "x", nodes: ["ghost"] }] }).success).toBe(false);
    expect(VisualSpec.safeParse({ ...diagram, steps: [{ note: "x", nodes: [], edges: [9] }] }).success).toBe(false);
    expect(VisualSpec.safeParse({ ...diagram, nodes: [...diagram.nodes, { id: "task", label: "again" }] }).success).toBe(false);
  });
  it("a story's cursor points at a block of its frame", () => {
    const bad = { ...story, frames: [{ caption: "x", browser: { url: "http://a/", blocks: [{ type: "text", text: "a" }], cursor: 3 } }] };
    expect(VisualSpec.safeParse(bad).success).toBe(false);
  });
  it("refuses an empty document and html that is too long", () => {
    expect(VisualSpec.safeParse({ kind: "doc", title: "x", markdown: "" }).success).toBe(false);
    expect(VisualSpec.safeParse({ kind: "html", title: "x", html: "a".repeat(VISUAL_HTML_MAX + 1) }).success).toBe(false);
  });
});

describe("visualPromptHint (D-901)", () => {
  it("names the fence and every kind, so a model knows what it may draw", () => {
    const h = visualPromptHint();
    expect(h).toContain(VISUAL_FENCE);
    for (const k of ["steps", "bars", "timeline", "grid", "metrics", "svg", "doc", "diagram", "story", "html"]) expect(h).toContain(`"${k}"`);
  });
  // D-903 (live test 3.12.2026): the ready kinds cannot cover everything — for the rest the model builds its own widget
  it("offers html as the model's own container for anything no ready kind covers, with its limits", () => {
    const h = visualPromptHint();
    expect(h).not.toMatch(/Prefer diagram\/story\/doc over svg\/html/);
    expect(h).toMatch(/anything else[^.]*build your own[^.]*"html"/i);
    expect(h).toMatch(/no network/i);
    expect(h).toContain(String(CHAT_SAY_MAX));
  });
});
