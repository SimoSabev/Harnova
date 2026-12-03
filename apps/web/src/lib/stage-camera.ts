// D-821 (Simo 1.12.2026: "boring — like those AI OS demo videos"): the stage's virtual camera, pure. The page (<main>)
// zooms into a small module so the hall can read it, the module brought towards the middle (D-868: only up and down); a module that already fills
// much of the screen is shown as it is. The zoomed page always covers its own box, so no empty space shows. Boxes are in
// the page's own (untransformed) coordinates; `unproject` turns a box seen through the camera back into them.

export interface Rect { top: number; left: number; width: number; height: number }
export interface Camera { scale: number; tx: number; ty: number }
export const IDENTITY: Camera = { scale: 1, tx: 0, ty: 0 };
// D-868 (Simo 3.12.2026: "zoom only slightly, much less than now"): the closest look was 1.45; now a slight push-in.
// At 1.04 the page closes in by 2% from each side — its own margin — so no text is ever cut at an edge (the critic saw
// the left column of a list cut off when the camera went to a row on the right).
export const CAMERA_MAX = 1.04;
/** a module too big to zoom into still gets a slow push (unless the beat asks for none) */
export const DRIFT = 1.02;
/** the module fills at most this share of the screen after the zoom */
const FILL = 0.8;
const MIN_ZOOM = 1.03;

export function cameraFor(target: Rect, main: Rect, view: { width: number; height: number }, o: { drift?: boolean } = {}): Camera {
  let raw = Math.min(CAMERA_MAX, (FILL * view.width) / Math.max(1, target.width), (FILL * view.height) / Math.max(1, target.height));
  if (raw < MIN_ZOOM) {
    if (o.drift === false) return IDENTITY;
    raw = DRIFT;
  }
  const s = Math.round(raw * 100) / 100;
  const cy = target.top + target.height / 2;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  // sideways the page closes in evenly from left and right, whatever side the module is on; up and down it goes to it
  const tx = -((s - 1) * main.width) / 2;
  const ty = clamp(view.height / 2 - main.top - s * (cy - main.top), -(s - 1) * main.height, 0);
  return { scale: s, tx: Math.round(tx), ty: Math.round(ty) };
}

export function unproject(seen: Rect, main: Rect, c: Camera): Rect {
  return {
    top: main.top + (seen.top - main.top - c.ty) / c.scale,
    left: main.left + (seen.left - main.left - c.tx) / c.scale,
    width: seen.width / c.scale,
    height: seen.height / c.scale,
  };
}
