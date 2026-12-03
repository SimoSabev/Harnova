// D-868 (Simo 3.12.2026, after the rehearsal: "at one point it froze — this must never happen"): a step's hard budget,
// pure. The tour (components/stage.tsx) gives every step a deadline and clips every wait inside it — for a screen, a
// module, a line, a feed — to what is left; a wait that runs out marks the step as over, the step ends and the tour goes
// on (the step is logged). Before, one line could hold the tour for 20 s of waiting for silence and 30 s more of its
// own limit, and a ready-made line waited for its audio without any limit.

export interface Deadline { until: number; over: boolean }

export const deadlineIn = (ms: number, now: number): Deadline => ({ until: now + ms, over: false });
export const NO_DEADLINE = (): Deadline => ({ until: Number.POSITIVE_INFINITY, over: false });

/** how long a wait of `ms` may take now */
export const clipMs = (d: Deadline, ms: number, now: number): number => Math.max(0, Math.min(ms, d.until - now));

/** the step's time is up (remembered on the deadline) */
export function expired(d: Deadline, now: number): boolean {
  if (now >= d.until) d.over = true;
  return d.over;
}
