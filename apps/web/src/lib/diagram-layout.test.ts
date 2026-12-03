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

  it("a long chain wraps like a snake, four layers a row, and the turn goes down", () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const l = layoutDiagram(spec(ids.slice(1).map((id, i) => [ids[i] ?? "", id] as [string, string]), ids));
    const at = (id: string) => l.nodes.find((n) => n.id === id);
    expect(at("e")?.y).toBeGreaterThan(at("d")?.y ?? 0);
    expect(at("e")?.x).toBe(at("d")?.x);
    expect(at("h")?.x).toBe(at("a")?.x);
    expect(l.width).toBeLessThan(l.height * 4);
    // d → e goes from the bottom of d to the top of e
    const de = l.edges[3];
    expect(de?.d.startsWith(`M${(at("d")?.x ?? 0) + (at("d")?.w ?? 0) / 2} ${(at("d")?.y ?? 0) + (at("d")?.h ?? 0)}`)).toBe(true);
  });

  it("wrap sets the row length: the large panel takes two a row, so the boxes are drawn bigger", () => {
    const ids = ["a", "b", "c", "d", "e", "f"];
    const l = layoutDiagram({ ...spec(ids.slice(1).map((id, i) => [ids[i] ?? "", id] as [string, string]), ids), wrap: 2 });
    const at = (id: string) => l.nodes.find((n) => n.id === id);
    expect(at("c")?.y).toBeGreaterThan(at("b")?.y ?? 0);
    expect(at("c")?.x).toBe(at("b")?.x);
    expect(at("e")?.x).toBe(at("a")?.x);
    expect(l.width).toBeLessThan(l.height);
  });
});
