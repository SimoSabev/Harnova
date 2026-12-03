import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VISUAL_FENCE } from "@mandat/contract";
import { VisualTry } from "./visual-try";

// D-902: paste a model's whole reply (its words with fenced blocks) and see it as the thread would draw it.
describe("VisualTry (D-902)", () => {
  it("has a labelled box and draws the pasted reply: the words and the drawing", () => {
    const reply = `First the diagram.\n\n\`\`\`${VISUAL_FENCE}\n{"kind":"diagram","title":"Cart","nodes":[{"id":"a","label":"Products"},{"id":"b","label":"Cart"}],"edges":[{"from":"a","to":"b"}]}\n\`\`\`\n\nNow my questions.`;
    const h = renderToStaticMarkup(createElement(VisualTry, { initial: reply }));
    expect(h).toContain("<textarea");
    expect(h).toContain("Paste a model");
    expect(h).toContain("First the diagram.");
    expect(h.match(/data-node=/g)?.length).toBe(2);
    expect(h).toContain("Now my questions.");
  });
  it("empty: only the box", () => {
    const h = renderToStaticMarkup(createElement(VisualTry, {}));
    expect(h).toContain("<textarea");
    expect(h).not.toContain("data-node=");
  });
});
