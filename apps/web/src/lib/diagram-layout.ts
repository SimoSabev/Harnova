// D-901: the layout of a diagram a model sends (boxes and arrows): layers by the longest path from a source, the edges
// that go back (a cycle) drawn around. Pure, so the browser and the tests share it; no library (AGENTS.md rule 8).

export interface DiagramInput {
  direction?: "right" | "down" | undefined;
  /** layers in one row before a long chain wraps (default 4; the large panel uses 2) */
  wrap?: number | undefined;
  nodes: readonly { id: string; label: string }[];
  edges: readonly { from: string; to: string }[];
}
export interface PlacedNode { id: string; x: number; y: number; w: number; h: number }
export interface PlacedEdge { d: string; back: boolean; mx: number; my: number }
export interface DiagramLayout { width: number; height: number; nodes: PlacedNode[]; edges: PlacedEdge[] }

const H = 44;
const PAD = 16;
const GAP_LAYER = 64;
const GAP_IN = 22;
/** layers in one row before a long chain wraps */
const WRAP_DEFAULT = 4;
const width = (label: string): number => Math.min(200, Math.max(96, Math.round(label.length * 7.2) + 28));
const r = (n: number): number => Math.round(n * 10) / 10;

export function layoutDiagram(s: DiagramInput): DiagramLayout {
  const ids = s.nodes.map((n) => n.id);
  const index = new Map(ids.map((id, i) => [id, i]));
  // the edges that close a cycle (found in a depth-first walk in the given order) do not set a layer
  const back = new Set<number>();
  const state = new Map<string, 1 | 2>();
  const out = new Map<string, number[]>();
  s.edges.forEach((e, i) => out.set(e.from, [...(out.get(e.from) ?? []), i]));
  const visit = (id: string): void => {
    state.set(id, 1);
    for (const i of out.get(id) ?? []) {
      const to = s.edges[i]?.to ?? "";
      const st = state.get(to);
      if (st === 1) back.add(i);
      else if (st === undefined) visit(to);
    }
    state.set(id, 2);
  };
  for (const id of ids) if (!state.has(id)) visit(id);

  // layer = the longest path from a source over the forward edges
  const layer = new Map<string, number>(ids.map((id) => [id, 0]));
  for (let pass = 0; pass < ids.length; pass++) {
    let moved = false;
    s.edges.forEach((e, i) => {
      if (back.has(i)) return;
      const want = (layer.get(e.from) ?? 0) + 1;
      if ((layer.get(e.to) ?? 0) < want) {
        layer.set(e.to, want);
        moved = true;
      }
    });
    if (!moved) break;
  }
  const layers: string[][] = [];
  for (const id of ids) (layers[layer.get(id) ?? 0] ??= []).push(id);
  const ls = layers.filter((l) => l !== undefined);

  const down = s.direction === "down";
  const widthOf = new Map(s.nodes.map((n) => [n.id, width(n.label)]));
  const placed = new Map<string, PlacedNode>();
  const WRAP = Math.max(1, s.wrap ?? WRAP_DEFAULT);
  if (!down && ls.length > WRAP) {
    // a long chain wraps like a snake: WRAP layers a row, every other row right to left, one column width for all
    const colW = Math.max(...s.nodes.map((n) => widthOf.get(n.id) ?? 96));
    const stack = (l: string[]): number => l.length * H + (l.length - 1) * GAP_IN;
    const rows: string[][][] = [];
    ls.forEach((l, li) => (rows[Math.floor(li / WRAP)] ??= []).push(l));
    let y = PAD;
    rows.forEach((row, ri) => {
      const rowH = Math.max(...row.map(stack));
      row.forEach((l, k) => {
        const col = ri % 2 === 0 ? k : WRAP - 1 - k;
        const x = PAD + col * (colW + GAP_LAYER);
        l.forEach((id, j) => {
          const w = widthOf.get(id) ?? 96;
          placed.set(id, { id, x: r(x + (colW - w) / 2), y: r(y + (rowH - stack(l)) / 2 + j * (H + GAP_IN)), w, h: H });
        });
      });
      y += rowH + GAP_LAYER;
    });
  } else if (!down) {
    const colW = ls.map((l) => Math.max(...l.map((id) => widthOf.get(id) ?? 96)));
    const tallest = Math.max(...ls.map((l) => l.length));
    const totalH = tallest * H + (tallest - 1) * GAP_IN;
    let x = PAD;
    ls.forEach((l, li) => {
      const h = l.length * H + (l.length - 1) * GAP_IN;
      l.forEach((id, k) => {
        const w = widthOf.get(id) ?? 96;
        placed.set(id, { id, x: r(x + ((colW[li] ?? w) - w) / 2), y: r(PAD + (totalH - h) / 2 + k * (H + GAP_IN)), w, h: H });
      });
      x += (colW[li] ?? 96) + GAP_LAYER;
    });
  } else {
    const rowW = ls.map((l) => l.reduce((a, id) => a + (widthOf.get(id) ?? 96), 0) + (l.length - 1) * GAP_IN);
    const widest = Math.max(...rowW);
    ls.forEach((l, li) => {
      let x = PAD + (widest - (rowW[li] ?? 0)) / 2;
      l.forEach((id) => {
        const w = widthOf.get(id) ?? 96;
        placed.set(id, { id, x: r(x), y: PAD + li * (H + GAP_LAYER), w, h: H });
        x += w + GAP_IN;
      });
    });
  }
  const nodes = ids.map((id) => placed.get(id)).filter((n): n is PlacedNode => n !== undefined);
  let maxX = Math.max(...nodes.map((n) => n.x + n.w));
  const Ht = Math.max(...nodes.map((n) => n.y + n.h)) + PAD + (back.size > 0 ? 24 : 0);
  /** the boxes (other than its ends) a straight vertical arrow from a to b would pass through */
  const blockers = (a: PlacedNode, b: PlacedNode, x: number): PlacedNode[] => {
    const top = Math.min(a.y, b.y) + H;
    const bottom = Math.max(a.y, b.y);
    return nodes.filter((n) => n !== a && n !== b && n.y < bottom && n.y + n.h > top && x > n.x && x < n.x + n.w);
  };

  const edges = s.edges.map((e, i): PlacedEdge => {
    const a = placed.get(e.from);
    const b = placed.get(e.to);
    if (!a || !b) return { d: "M0 0", back: false, mx: 0, my: 0 };
    const isBack = back.has(i) || (index.get(e.from) === index.get(e.to));
    if (isBack) {
      // around the outside: below the boxes (right) or to the right of them (down)
      if (!down) {
        const y = Math.max(a.y, b.y) + H + 20;
        const x1 = a.x + a.w / 2;
        const x2 = b.x + b.w / 2;
        return { d: `M${r(x1)} ${r(a.y + H)} C${r(x1)} ${r(y)} ${r(x2)} ${r(y)} ${r(x2)} ${r(b.y + H)}`, back: true, mx: r((x1 + x2) / 2), my: r(y - 2) };
      }
      const x = Math.max(a.x + a.w, b.x + b.w) + 20;
      return { d: `M${r(a.x + a.w)} ${r(a.y + H / 2)} C${r(x)} ${r(a.y + H / 2)} ${r(x)} ${r(b.y + H / 2)} ${r(b.x + b.w)} ${r(b.y + H / 2)}`, back: true, mx: r(x), my: r((a.y + b.y) / 2 + H / 2) };
    }
    // the side of each box faces the other one: across for a mostly sideways step, top/bottom for a step down or up
    const ax = a.x + a.w / 2;
    const ay = a.y + H / 2;
    const bx = b.x + b.w / 2;
    const by = b.y + H / 2;
    if (down || Math.abs(by - ay) > Math.abs(bx - ax)) {
      // D-902: a box in the way (two stacked in one layer) → out of a's right side, around, into b's right side
      const inWay = blockers(a, b, (ax + bx) / 2);
      if (inWay.length > 0) {
        const X = Math.max(a.x + a.w, b.x + b.w, ...inWay.map((n) => n.x + n.w)) + 28;
        maxX = Math.max(maxX, X);
        return { d: `M${r(a.x + a.w)} ${r(ay)} C${r(X)} ${r(ay)} ${r(X)} ${r(by)} ${r(b.x + b.w)} ${r(by)}`, back: false, mx: r(X + 4), my: r((ay + by) / 2) };
      }
      const dn = by >= ay;
      const y1 = dn ? a.y + H : a.y;
      const y2 = dn ? b.y : b.y + H;
      const c = (y2 - y1) / 2;
      return { d: `M${r(ax)} ${r(y1)} C${r(ax)} ${r(y1 + c)} ${r(bx)} ${r(y2 - c)} ${r(bx)} ${r(y2)}`, back: false, mx: r((ax + bx) / 2 + 6), my: r((y1 + y2) / 2) };
    }
    const right = bx >= ax;
    const x1 = right ? a.x + a.w : a.x;
    const x2 = right ? b.x : b.x + b.w;
    const c = (x2 - x1) / 2;
    return { d: `M${r(x1)} ${r(ay)} C${r(x1 + c)} ${r(ay)} ${r(x2 - c)} ${r(by)} ${r(x2)} ${r(by)}`, back: false, mx: r((x1 + x2) / 2), my: r((ay + by) / 2 - 6) };
  });
  return { width: Math.ceil(maxX + PAD), height: Math.ceil(Ht), nodes, edges };
}
