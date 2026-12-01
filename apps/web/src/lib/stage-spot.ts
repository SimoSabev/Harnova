// D-820 (Simo 1.12.2026: "the showing is choppy, the outline does not go away"): the geometry of the stage's outline,
// pure. The outline follows its module every animation frame and glides to the next one (an exponential approach, so a
// slow frame never overshoots); the blur is a single layer with a rounded hole cut out by an even-odd path.

export interface Box { top: number; left: number; width: number; height: number }
/** the room between the module and its outline */
export const SPOT_PAD = 8;
/** the outline keeps this far from the screen's edges (a projector clips them) */
export const SPOT_EDGE = 20;
/** …and this far from the bottom: the stage line and Nova's caption live there */
export const SPOT_BOTTOM = 96;
const RADIUS = 14;
const RADIUS_MAX = 40;
/** the glide's time constant: ~95% of the way in 3 × TAU */
const TAU_MS = 70;
const SNAP_PX = 0.5;

export function glide(cur: Box, to: Box, dtMs: number): Box {
  const k = 1 - Math.exp(-Math.max(0, dtMs) / TAU_MS);
  const step = (a: number, b: number) => {
    const v = a + (b - a) * k;
    return Math.abs(b - v) < SNAP_PX ? b : v;
  };
  return { top: step(cur.top, to.top), left: step(cur.left, to.left), width: step(cur.width, to.width), height: step(cur.height, to.height) };
}

/** the whole screen minus a rounded box around the module (fill-rule evenodd) */
export function holePath(vw: number, vh: number, b: Box, radius = RADIUS): string {
  const x = b.left - SPOT_PAD;
  const y = b.top - SPOT_PAD;
  const w = b.width + 2 * SPOT_PAD;
  const h = b.height + 2 * SPOT_PAD;
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const n = (v: number) => Math.round(v * 10) / 10;
  return `M0 0H${vw}V${vh}H0Z M${n(x + r)} ${n(y)}H${n(x + w - r)}A${r} ${r} 0 0 1 ${n(x + w)} ${n(y + r)}V${n(y + h - r)}A${r} ${r} 0 0 1 ${n(x + w - r)} ${n(y + h)}H${n(x + r)}A${r} ${r} 0 0 1 ${n(x)} ${n(y + h - r)}V${n(y + r)}A${r} ${r} 0 0 1 ${n(x + r)} ${n(y)}Z`;
}

/** a module taller than most of the screen shows its start; a shorter one sits in the middle */
export const scrollBlock = (height: number, viewport: number): ScrollLogicalPosition => (height > viewport * 0.75 ? "start" : "center");

/** the module stood still since the last look (its scrolling is over) */
export const settled = (a: Box | null, b: Box): boolean =>
  a !== null && Math.abs(a.top - b.top) < 1 && Math.abs(a.left - b.left) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;

/** the part of the module the outline can show: inside the screen, SPOT_EDGE from its edges with the ring's room */
export function inView(b: Box, vw: number, vh: number): Box {
  const m = SPOT_EDGE + SPOT_PAD;
  const top = Math.max(b.top, m);
  const left = Math.max(b.left, m);
  const bottom = Math.min(b.top + b.height, vh - SPOT_BOTTOM - SPOT_PAD);
  const right = Math.min(b.left + b.width, vw - m);
  return { top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/** the ring's corner radius from the module's own (CSS border-radius), with the room around it; a pill stays round-ish */
export function ringRadius(css: string): number {
  const v = Number.parseFloat(css);
  return Number.isFinite(v) ? Math.min(RADIUS_MAX, v + SPOT_PAD) : RADIUS;
}
