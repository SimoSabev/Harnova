import type { FakeLog, FakeLine } from "./stage-fake-nova";

// D-821 (Simo 1.12.2026: "slow, and the voice is not natural"): the tour's lines in Nova's own voice, made ahead with
// the TTS (/api/voice/say — her voice id, her dictionary, the best model; no LLM turn, so no wait and nothing to cut her
// off) and played through the Web Audio API the moment their screen is ready. One at a time. A line that could not be
// made answers "failed" and the stage hands it to the live agent. The silent test player (?nova=fake) keeps the time a
// line takes and records each one — and any line started over another.

export type PlayResult = "done" | "failed" | "stopped";
export interface LinePlayer { readonly kind: "voice" | "fake"; prepare(lines: readonly string[]): void; play(line: string): Promise<PlayResult>; stop(): void }

const AHEAD = 2;
const END_MARGIN_MS = 2000;
/** D-868 (Simo 3.12.2026: "it froze"): a line's audio that is not there this soon after its screen is ready is not
 * waited for (the request had no limit of its own; the proxy's is 30 s) — the live agent says the line instead.
 * D-904 (critics, 4.12.2026): 1.5 → 3 s. The voice makes a line in 1.1–2.8 s on a good link (measured), and the live
 * agent's stand-in (a model turn, then its own speech) is slower than the wait it saves */
export const LINE_READY_MS = 3000;
/** this many lines in a row that could not be made: the voice is not asked again in this run */
const OFF_AFTER = 2;

export function voicePlayer(o: {
  fetchAudio(line: string): Promise<string | null>;
  decode(base64: string): Promise<AudioBuffer>;
  play(buf: AudioBuffer): { ended: Promise<void>; stop(): void };
  /** the audio can play now (a context that never started would never end a line) */
  ready?(): boolean;
  onStart?(line: string): void;
  onEnd?(line: string): void;
  /** how long play waits for a line's audio (LINE_READY_MS) */
  readyMs?: number;
}): LinePlayer {
  const made = new Map<string, Promise<AudioBuffer | null>>();
  const queue: string[] = [];
  let running = 0;
  let current: { stop(): void } | null = null;
  let stopped = false;
  // D-868: a voice that cannot make lines (a plan without the TTS, a dead network) is found out with one request, not
  // with one per line: the first line is made alone; a line that failed before any succeeded, or two in a row, turn it off
  let good = 0;
  let bad = 0;
  let off = false;
  const make = (line: string): Promise<AudioBuffer | null> => {
    const have = made.get(line);
    if (have) return have;
    if (off) return Promise.resolve(null);
    const p = o.fetchAudio(line).then((b) => (b ? o.decode(b) : null)).catch(() => null).then((buf) => {
      if (buf) {
        good += 1;
        bad = 0;
      } else {
        bad += 1;
        if (good === 0 || bad >= OFF_AFTER) {
          off = true;
          queue.length = 0;
        }
      }
      return buf;
    });
    made.set(line, p);
    return p;
  };
  const pump = () => {
    while (!off && running < (good > 0 ? AHEAD : 1) && queue.length > 0) {
      const line = queue.shift() as string;
      running += 1;
      void make(line).finally(() => {
        running -= 1;
        pump();
      });
    }
  };
  return {
    kind: "voice",
    prepare: (lines) => {
      for (const l of lines) if (!made.has(l) && !queue.includes(l)) queue.push(l);
      pump();
    },
    play: async (line) => {
      stopped = false;
      let late: ReturnType<typeof setTimeout> | undefined;
      const buf = await Promise.race([make(line), new Promise<null>((r) => {
        late = setTimeout(() => r(null), o.readyMs ?? LINE_READY_MS);
      })]);
      clearTimeout(late);
      if (!buf || (o.ready && !o.ready())) return "failed";
      if (stopped) return "stopped";
      const p = o.play(buf);
      current = p;
      o.onStart?.(line);
      // a line ends by itself; if the audio never says so, its own length (and a margin) ends it
      const duration = typeof buf.duration === "number" ? buf.duration * 1000 + END_MARGIN_MS : Number.POSITIVE_INFINITY;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([p.ended, new Promise<void>((r) => {
        if (Number.isFinite(duration)) timer = setTimeout(r, duration);
      })]);
      clearTimeout(timer);
      current = null;
      if (stopped) return "stopped";
      o.onEnd?.(line);
      return "done";
    },
    stop: () => {
      stopped = true;
      current?.stop();
    },
  };
}

const WORDS_PER_SEC = 3;
const LEAD_MS = 150;

/** D-868: hang — a line that holds this text never ends by itself (the test of the step budget); "" or absent: none */
/** D-869: fail — the voice cannot make lines at all (every line answers "failed": the live agent says it) */
export function fakePlayer(log: FakeLog, o: { caption(text: string): void; now?: () => number; hang?: () => string; fail?: () => boolean }): LinePlayer {
  const now = o.now ?? (() => Date.now());
  let current: { line: FakeLine; finish(r: PlayResult): void } | null = null;
  return {
    kind: "fake",
    prepare: () => undefined,
    play: (text) => new Promise<PlayResult>((resolve) => {
      if (o.fail?.()) {
        resolve("failed");
        return;
      }
      if (current && current.line.end === null) {
        log.cut.push({ line: current.line.text, by: text });
        current.finish("stopped");
      }
      const line: FakeLine = { text, sent: now(), start: null, end: null, loud: true, via: "ready", own: false };
      log.lines.push(line);
      const dur = (text.split(/\s+/).filter(Boolean).length / WORDS_PER_SEC) * 1000 + 300;
      const timers = [
        setTimeout(() => {
          line.start = now();
          o.caption(text);
        }, LEAD_MS),
        ...(o.hang?.() && text.includes(o.hang()) ? [] : [setTimeout(() => finish("done"), LEAD_MS + dur)]),
      ];
      const finish = (r: PlayResult) => {
        timers.forEach(clearTimeout);
        if (line.end === null) line.end = now();
        if (current?.line === line) current = null;
        resolve(r);
      };
      current = { line, finish };
    }),
    stop: () => current?.finish("stopped"),
  };
}
