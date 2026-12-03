import { describe, expect, it } from "vitest";
import { layoutDiagram } from "./diagram-layout";

// D-901: a model gives boxes and arrows; the app places them itself (layers left → right or top → bottom).
const spec = (edges: [string, string][], ids = ["a", "b", "c", "d"], direction: "right" | "down" = "right") => ({
  direction,
  nodes: ids.map((id) => ({ id, label: id.toUpperCase() })),
  edges: edges.map(([from, to]) => ({ from, to })),
});

describe("layoutDiagram (D-901)", () => {
  it("a chain goes left to right, one layer per node", () => {
    const l = layoutDiagram(spec([["a", "b"], ["b", "c"], ["c", "d"]]));
    const xs = ["a", "b", "c", "d"].map((id) => l.nodes.find((n) => n.id === id)?.x ?? -1);
    expect(xs).toEqual([...xs].sort((p, q) => p - q));
    expect(new Set(xs).size).toBe(4);
  });

  it("two children share a layer and do not overlap", () => {
    const l = layoutDiagram(spec([["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"]]));
    const b = l.nodes.find((n) => n.id === "b");
    const c = l.nodes.find((n) => n.id === "c");
    expect(b?.x).toBe(c?.x);
    expect(Math.abs((b?.y ?? 0) - (c?.y ?? 0))).toBeGreaterThanOrEqual(b?.h ?? 0);
    expect(l.nodes.find((n) => n.id === "d")?.x).toBeGreaterThan(b?.x ?? 0);
  });

  it("a cycle does not loop forever; the edge back is drawn around", () => {
    const l = layoutDiagram(spec([["a", "b"], ["b", "c"], ["c", "a"]], ["a", "b", "c"]));
    expect(l.nodes).toHaveLength(3);
    expect(l.edges).toHaveLength(3);
    expect(l.edges[2]?.back).toBe(true);
    expect(l.edges[0]?.back).toBe(false);
  });

  it("down: layers go top to bottom; everything fits in the box", () => {
    const l = layoutDiagram(spec([["a", "b"], ["b", "c"]], ["a", "b", "c"], "down"));
    const ys = ["a", "b", "c"].map((id) => l.nodes.find((n) => n.id === id)?.y ?? -1);
    expect(ys[0]).toBeLessThan(ys[1] ?? 0);
    expect(ys[1]).toBeLessThan(ys[2] ?? 0);
    for (const n of l.nodes) {
      expect(n.x + n.w).toBeLessThanOrEqual(l.width);
      expect(n.y + n.h).toBeLessThanOrEqual(l.height);
    }
  });

  it("every edge has a path from its source to its target", () => {
    const l = layoutDiagram(spec([["a", "b"]], ["a", "b"]));
    expect(l.edges[0]?.d).toMatch(/^M[\d.]+ [\d.]+ C/);
  });
});
