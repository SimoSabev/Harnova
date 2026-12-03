import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { VisualSpec } from "@mandat/contract";
import { translator } from "../i18n/t";
import { VisualCard } from "./artifacts";
import { DiagramView, DocView, HtmlFrame, StoryView, htmlFrameDoc } from "./visual-live";

// D-901: the dynamic visuals a model sends, drawn and played by the app's own parts.
const t = translator("en");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]): string => renderToStaticMarkup(el);

const diagram: Extract<VisualSpec, { kind: "diagram" }> = {
  kind: "diagram", title: "How the check works",
  nodes: [{ id: "task", label: "Task" }, { id: "agent", label: "Agent", tone: "info" }, { id: "verdict", label: "Verdict", tone: "ok", note: "VERIFIED / FAILED" }],
  edges: [{ from: "task", to: "agent" }, { from: "agent", to: "verdict", label: "checks" }],
  steps: [{ note: "You give a task", nodes: ["task"] }, { note: "The agent works", nodes: ["agent"], edges: [0] }],
};
const story: Extract<VisualSpec, { kind: "story" }> = {
  kind: "story", title: "Opening the browser",
  frames: [
    { caption: "I open the shop", browser: { url: "http://localhost:5173/", title: "Shop", blocks: [{ type: "heading", text: "Tea shop" }, { type: "button", text: "Add to cart" }], cursor: 1 } },
    { caption: "The cart has one item" },
  ],
};

describe("DiagramView (D-901)", () => {
  it("draws every box and arrow, and plays the steps with a line under them", () => {
    const h = html(createElement(DiagramView, { spec: diagram, t }));
    expect(h.match(/data-node=/g)?.length).toBe(3);
    expect(h.match(/data-edge=/g)?.length).toBe(2);
    expect(h).toContain("Step 1 of 2");
    expect(h).toContain("You give a task");
    expect(h).toContain("checks");
    expect(h).toContain("<title>VERIFIED / FAILED</title>");
    expect(h).toContain('aria-label="Pause"');
  });
  it("without steps the arrows just flow, no player", () => {
    const h = html(createElement(DiagramView, { spec: { ...diagram, steps: undefined }, t }));
    expect(h).not.toContain("Step 1 of");
    expect(h).toContain("<animate");
  });
});

describe("StoryView (D-901)", () => {
  it("shows the first screen as a browser: the address, the page, the cursor's target and the caption", () => {
    const h = html(createElement(StoryView, { spec: story, t }));
    expect(h).toContain("http://localhost:5173/");
    expect(h).toContain("Tea shop");
    expect(h).toContain("Add to cart");
    expect(h).toContain('data-cursor-target="true"');
    expect(h).toContain("I open the shop");
    expect(h).toContain("1 / 2");
  });
});

describe("DocView (D-901)", () => {
  it("a document is the app's markdown, never raw html", () => {
    const h = html(createElement(DocView, { spec: { kind: "doc", title: "Plan", markdown: "# The plan\n\n<script>x</script>" }, t }));
    expect(h).toContain("The plan");
    expect(h).not.toContain("<script>");
  });
});

describe("HtmlFrame (D-901): live html only in a closed frame", () => {
  it("the frame may run scripts but has no origin of its own: no same-origin, no forms, popups or top navigation", () => {
    const h = html(createElement(HtmlFrame, { spec: { kind: "html", title: "Counter", html: "<button>0</button>" }, t }));
    expect(h).toContain('sandbox="allow-scripts"');
    expect(h).not.toContain("allow-same-origin");
  });
  it("its CSP lets nothing load from the network", () => {
    const doc = htmlFrameDoc("<p>hi</p>");
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("<p>hi</p>"));
    for (const d of ["default-src 'none'", "connect-src 'none'", "form-action 'none'", "base-uri 'none'", "frame-src 'none'"]) expect(doc).toContain(d);
  });
});

describe("VisualCard with a dynamic kind (D-901)", () => {
  it("offers to open it large", () => {
    expect(html(createElement(VisualCard, { spec: diagram, t }))).toContain("Open large");
    expect(html(createElement(VisualCard, { spec: { kind: "metrics", title: "x", items: [{ label: "a", value: "1" }] }, t }))).not.toContain("Open large");
  });
});
