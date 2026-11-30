// D-807 (Simo 30.11.2026): the double clap that wakes Nova on stage, pure. The browser (components/stage.tsx) feeds 10 ms
// windows of the microphone; this decides. A clap is a burst well above the room's noise that is over within 120 ms; two
// claps 150–800 ms apart, then 600 ms of no third, wake her once; a third clap in the row (applause) spoils the row.
export interface ClapFrame { t: number; peak: number; rms: number }
export interface ClapState {
  noise: number;
  burst: { start: number; threshold: number } | null;
  claps: number[];
  spoiled: boolean;
  restUntil: number;
  /** after a long loud stretch: no new burst until the room is quiet again (the tail of speech is not a clap) */
  loud: boolean;
}

export const CLAP_START: ClapState = { noise: 0.02, burst: null, claps: [], spoiled: false, restUntil: 0, loud: false };

const MIN_PEAK = 0.25;
const OVER_NOISE = 6;
const BURST_MAX_MS = 120;
const GAP_MIN_MS = 150;
const GAP_MAX_MS = 800;
const CONFIRM_MS = 600;
const REST_MS = 3000;
const NOISE_KEEP = 0.98;

function addClap(s: ClapState, t: number): ClapState {
  const last = s.claps[s.claps.length - 1];
  if (last === undefined || t - last > GAP_MAX_MS) return { ...s, claps: [t], spoiled: false };
  return { ...s, claps: [...s.claps, t], spoiled: s.spoiled || s.claps.length >= 2 };
}

export function clapStep(s: ClapState, f: ClapFrame): { state: ClapState; fired: boolean } {
  // the room's level follows every frame (slowly): a clap is too short to move it, a loud room raises it
  let next: ClapState = { ...s, noise: s.noise * NOISE_KEEP + f.rms * (1 - NOISE_KEEP) };
  if (next.burst) {
    if (f.peak >= next.burst.threshold * 0.5) {
      // still loud: a burst longer than a clap is speech or a knock, never a clap; it breaks the row
      // (and the burst ends, so the bar is measured again against the room as it is now)
      if (f.t - next.burst.start > BURST_MAX_MS) next = { ...next, burst: null, claps: [], spoiled: false, loud: true };
      return { state: next, fired: false };
    }
    const start = next.burst.start;
    const short = f.t - start <= BURST_MAX_MS;
    next = { ...next, burst: null };
    if (short && next.claps.length > 0 && next.claps[next.claps.length - 1] === start) return { state: next, fired: false };
    if (short) next = addClap(next, start);
    return { state: next, fired: false };
  }
  const threshold = Math.max(MIN_PEAK, next.noise * OVER_NOISE);
  if (next.loud) {
    if (f.peak >= threshold * 0.5) return { state: next, fired: false };
    next = { ...next, loud: false };
  }
  if (f.peak >= threshold) return { state: { ...next, burst: { start: f.t, threshold } }, fired: false };
  const n = next.claps.length;
  const last = next.claps[n - 1];
  if (last === undefined || f.t - last < CONFIRM_MS) return { state: next, fired: false };
  const prev = next.claps[n - 2];
  const gap = prev === undefined ? -1 : last - prev;
  const double = n === 2 && !next.spoiled && gap >= GAP_MIN_MS && gap <= GAP_MAX_MS;
  if (double && f.t >= next.restUntil) return { state: { ...next, claps: [], spoiled: false, restUntil: f.t + REST_MS }, fired: true };
  if (f.t - last > GAP_MAX_MS) next = { ...next, claps: [], spoiled: false };
  return { state: next, fired: false };
}
