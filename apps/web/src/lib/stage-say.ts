// D-820 (Simo 1.12.2026: "she does not finish her sentences"): when a line of Nova's is really over. ElevenLabs reports
// "listening" whenever its playback buffer runs dry — also mid-line, when the speech streams in slower than it plays —
// and a new message sent then cuts her off. Pure: the stage feeds the mode events and asks; a line is over after a real
// pause once she has spoken long enough for its words, or after a long silence; a cue she never answers, or a line that
// never ends, lets the tour go on.

export type VoiceMode = "speaking" | "listening";
/** since: when the mode last changed; spokenMs: speech in finished spans (the running one is added by spokenAt) */
export interface VoiceTrack { mode: VoiceMode; since: number; starts: number; spokenMs: number }
export interface LineMark { at: number; starts: number; spoken: number }
export type LineState = "wait" | "done" | "silent" | "over";

export const VOICE_IDLE: VoiceTrack = { mode: "listening", since: Number.NEGATIVE_INFINITY, starts: 0, spokenMs: 0 };
/** a pause this long after enough speech ends the line */
// D-822 (Simo: "long pauses lose the whole idea"): shorter, still past a dry buffer (a few hundred ms)
export const QUIET_MS = 700;
/** a pause this long ends any line */
export const LONG_QUIET_MS = 1500;
/** D-867 (Simo 3.12.2026, slow internet: she stopped mid-line and the tour went on): a pause this long ends a line she has
 * said too little of — a stall of a slow network is not its end, and the next cue would cut the rest of it off */
export const STALL_MS = 3000;
/** no speech this long after the cue: she is not saying it */
export const START_LIMIT_MS = 6000;
/** Bulgarian at her speed (tts.speed 1.1): about three words a second */
const WORDS_PER_SEC = 3;
const ENOUGH = 0.7;

const words = (line: string): number => line.split(/\s+/).filter(Boolean).length;
const expectedMs = (line: string): number => (words(line) / WORDS_PER_SEC) * 1000;
/** D-868 (Simo 3.12.2026: "it froze"): the longest a line may hold the tour, by its own length — it was 30 s and more */
export const lineCapMs = (line: string): number => Math.max(8000, Math.round(expectedMs(line) * 2) + 5000);

export function voiceStep(t: VoiceTrack, mode: VoiceMode, at: number): VoiceTrack {
  if (mode === t.mode) return t;
  if (mode === "speaking") return { mode, since: at, starts: t.starts + 1, spokenMs: t.spokenMs };
  return { mode, since: at, starts: t.starts, spokenMs: t.spokenMs + Math.max(0, at - t.since) };
}

const spokenAt = (t: VoiceTrack, now: number): number => t.spokenMs + (t.mode === "speaking" ? Math.max(0, now - t.since) : 0);

/** how long she has been silent; 0 while she speaks */
export const quietFor = (t: VoiceTrack, now: number): number => (t.mode === "speaking" ? 0 : now - t.since);

/** the moment a cue is sent: what was said before it does not count for it */
export const markOf = (t: VoiceTrack, at: number): LineMark => ({ at, starts: t.starts, spoken: spokenAt(t, at) });

export function lineState(t: VoiceTrack, m: LineMark, line: string, now: number): LineState {
  const elapsed = now - m.at;
  if (t.starts <= m.starts) return elapsed > START_LIMIT_MS ? "silent" : "wait";
  if (elapsed > lineCapMs(line)) return "over";
  if (t.mode === "speaking") return "wait";
  const q = quietFor(t, now);
  const spoken = spokenAt(t, now) - m.spoken;
  const enough = spoken >= ENOUGH * expectedMs(line);
  return (enough && q >= QUIET_MS) || (q >= (enough ? LONG_QUIET_MS : STALL_MS)) ? "done" : "wait";
}
