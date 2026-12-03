import { describe, expect, it } from "vitest";
import { VISUAL_FENCE, VisualSpec, splitVisuals } from "@mandat/contract";
import { VISUAL_EXAMPLES, exampleReply } from "./visual-examples";

// D-901: the gallery's examples are what a model would send: each one passes the schema, and as a reply it is drawn.
describe("visual examples (D-901)", () => {
  it("every example is a valid visual, and every dynamic kind is shown", () => {
    for (const e of VISUAL_EXAMPLES) expect(VisualSpec.safeParse(e).success, e.title).toBe(true);
    expect(new Set(VISUAL_EXAMPLES.map((e) => e.kind))).toEqual(new Set(["diagram", "story", "doc", "html", "steps", "bars"]));
  });
  it("a reply with a fenced example splits back into words and the visual", () => {
    const first = VISUAL_EXAMPLES[0];
    if (!first) throw new Error("no example");
    const text = exampleReply(first);
    expect(text).toContain("```" + VISUAL_FENCE);
    const parts = splitVisuals(text);
    expect(parts.map((p) => p.kind)).toEqual(["text", "visual"]);
  });
});
