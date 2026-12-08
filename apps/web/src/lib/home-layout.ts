import type { HomeDensity, HomeLayout, HomeWidget, HomeWidgetColor, HomeWidgetId, HomeWidgetSize } from "@mandat/contract";

// D-827 (Simo 2.12.2026): Home places its blocks by the state, pure. The most urgent block is the largest (what needs
// you over what runs), an empty block folds into one quiet line at the bottom (it used to keep half the screen), a row
// is never left half empty (its last auto block grows), and a size the person chose is kept. Editing shows every block,
// the hidden ones too, in its order, so it can be shown, moved, sized and coloured.
export interface HomeState { steps: number; waiting: number; running: number; done: number; projects: number; noBrief: number }
export interface Placed { id: HomeWidgetId; span: number; empty: boolean; show: boolean; auto: boolean }

const COLS = 12;
const FIXED: Record<Exclude<HomeWidgetSize, "auto">, number> = { s: 4, m: 6, l: 12 };

export function emptyOf(id: HomeWidgetId, s: HomeState): boolean {
  switch (id) {
    case "next": return s.steps === 0;
    case "pulse": return false;
    case "waiting": return s.waiting === 0;
    case "running": return s.running === 0;
    case "projects": return s.projects === 0;
    case "done": return s.done === 0;
  }
}

function autoSpan(id: HomeWidgetId, s: HomeState, on: (id: HomeWidgetId) => boolean): number {
  if (id === "waiting") return on("running") ? 8 : 12;
  if (id === "running") return on("waiting") ? 4 : 12;
  if (id === "projects" || id === "done") return 6;
  return 12;
}

export function homeGrid(l: HomeLayout, s: HomeState, o: { editing: boolean }): { blocks: Placed[]; quiet: HomeWidgetId[] } {
  const fold = (w: HomeWidget) => !o.editing && l.fold && emptyOf(w.id, s);
  const shown = l.widgets.filter((w) => o.editing || w.show);
  const quiet = shown.filter(fold).map((w) => w.id);
  const live = shown.filter((w) => !fold(w));
  // a block is "on" when it stands on the page with something in it
  const on = (id: HomeWidgetId) => live.some((w) => w.id === id && w.show && !emptyOf(id, s));
  const blocks: Placed[] = live.map((w) => ({ id: w.id, span: w.size === "auto" ? autoSpan(w.id, s, on) : FIXED[w.size], empty: emptyOf(w.id, s), show: w.show, auto: w.size === "auto" }));
  // fill each row: the last auto block of a row that is not full grows to its end
  let row: Placed[] = [];
  let sum = 0;
  const close = () => {
    const last = row.findLast((b) => b.auto);
    if (last && sum < COLS) last.span += COLS - sum;
    row = [];
    sum = 0;
  };
  for (const b of blocks) {
    if (sum + b.span > COLS) close();
    row.push(b);
    sum += b.span;
  }
  close();
  return { blocks, quiet };
}

/** the colour of a block: auto is its state's; a chosen one is a theme token (never a free CSS value) */
const PALETTE: Record<Exclude<HomeWidgetColor, "auto">, string> = { accent: "var(--accent)", amber: "var(--warn)", blue: "var(--info)", cyan: "var(--ok)", coral: "var(--bad)", slate: "var(--idle)" };
export function toneVar(id: HomeWidgetId, c: HomeWidgetColor, s: HomeState): string {
  if (c !== "auto") return PALETTE[c];
  switch (id) {
    case "next": return s.steps > 0 ? "var(--warn)" : "var(--accent)";
    case "pulse": return "var(--line-strong)";
    case "waiting": return s.waiting > 0 ? "var(--warn)" : "var(--idle)";
    case "running": return s.running > 0 ? "var(--info)" : "var(--idle)";
    case "projects": return s.noBrief > 0 ? "var(--warn)" : "var(--accent)";
    case "done": return "var(--ok)";
  }
}
/** D-1053: a block is a quiet panel. Colour only where it says something: the bar of the next step (the one call to
 *  act) and a line along the top for a colour the person chose in Customize. */
export function blockStyle(id: HomeWidgetId, color: HomeWidgetColor, tone: string): { boxShadow: string } | undefined {
  if (id === "next") return { boxShadow: `inset 3px 0 0 ${tone}` };
  return color === "auto" ? undefined : { boxShadow: `inset 0 2px 0 ${tone}` };
}
export const SWATCH: Record<HomeWidgetColor, string> = { auto: "conic-gradient(var(--warn), var(--info), var(--ok), var(--accent), var(--warn))", ...PALETTE };

const custom = (l: HomeLayout, widgets: HomeWidget[]): HomeLayout => ({ ...l, preset: "custom", widgets });
export function setWidget(l: HomeLayout, id: HomeWidgetId, patch: Partial<Omit<HomeWidget, "id">>): HomeLayout {
  return custom(l, l.widgets.map((w) => (w.id === id ? { ...w, ...patch } : w)));
}
export function moveWidget(l: HomeLayout, id: HomeWidgetId, dir: -1 | 1): HomeLayout {
  const i = l.widgets.findIndex((w) => w.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= l.widgets.length) return l;
  const next = [...l.widgets];
  [next[i], next[j]] = [next[j] as HomeWidget, next[i] as HomeWidget];
  return custom(l, next);
}
export function moveBefore(l: HomeLayout, id: HomeWidgetId, target: HomeWidgetId): HomeLayout {
  const w = l.widgets.find((x) => x.id === id);
  if (!w || id === target) return l;
  const rest = l.widgets.filter((x) => x.id !== id);
  const at = rest.findIndex((x) => x.id === target);
  return custom(l, [...rest.slice(0, at), w, ...rest.slice(at)]);
}

/** how close Home sits: the gaps, the padding of a block, the height of a row and how many rows a list shows */
export const DENSITY: Record<HomeDensity, { gap: string; pad: string; row: string; rows: number; num: string }> = {
  compact: { gap: "gap-2.5", pad: "p-2.5", row: "py-1.5", rows: 7, num: "text-2xl" },
  cozy: { gap: "gap-4", pad: "p-3.5", row: "py-2.5", rows: 5, num: "text-[28px]" },
  roomy: { gap: "gap-6", pad: "p-5", row: "py-3", rows: 4, num: "text-4xl" },
};
/** md:col-span-N spelled out, so Tailwind sees every class */
export const SPAN: Record<number, string> = { 1: "md:col-span-1", 2: "md:col-span-2", 3: "md:col-span-3", 4: "md:col-span-4", 5: "md:col-span-5", 6: "md:col-span-6", 7: "md:col-span-7", 8: "md:col-span-8", 9: "md:col-span-9", 10: "md:col-span-10", 11: "md:col-span-11", 12: "md:col-span-12" };
