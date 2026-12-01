import type { FakeLog, FakeLine } from "./stage-fake-nova";

// D-821 (Simo 1.12.2026: "slow, and the voice is not natural"): the tour's lines in Nova's own voice, made ahead with
// the TTS (/api/voice/say — her voice id, her dictionary, the best model; no LLM turn, so no wait and nothing to cut her
// off) and played through the Web Audio API the moment their screen is ready. One at a time. A line that could not be
// made answers "failed" and the stage hands it to the live agent. The silent test player (?nova=fake) keeps the time a
// line takes and records each one — and any line started over another.

export type PlayResult = "done" | "failed" | "stopped";
export interface LinePlayer { readonly kind: "voice" | "fake"; prepare(lines: readonly string[]): void; play(line: string): Promise<PlayResult>; stop(): void }

const AHEAD = 3;
const END_MARGIN_MS = 2000;

export function voicePlayer(o: {
  fetchAudio(line: string): Promise<string | null>;
  decode(base64: string): Promise<AudioBuffer>;
  play(buf: AudioBuffer): { ended: Promise<void>; stop(): void };
  /** the audio can play now (a context that never started would never end a line) */
  ready?(): boolean;
  onStart?(line: string): void;
  onEnd?(line: string): void;
}): LinePlayer {
  const made = new Map<string, Promise<AudioBuffer | null>>();
  const queue: string[] = [];
  let running = 0;
  let current: { stop(): void } | null = null;
  let stopped = false;
  const make = (line: string): Promise<AudioBuffer | null> => {
    const have = made.get(line);
    if (have) return have;
    const p = o.fetchAudio(line).then((b) => (b ? o.decode(b) : null)).catch(() => null);
    made.set(line, p);
    return p;
  };
  const pump = () => {
    while (running < AHEAD && queue.length > 0) {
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
      const buf = await make(line);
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

export function fakePlayer(log: FakeLog, o: { caption(text: string): void; now?: () => number }): LinePlayer {
  const now = o.now ?? (() => Date.now());
  let current: { line: FakeLine; finish(r: PlayResult): void } | null = null;
  return {
    kind: "fake",
    prepare: () => undefined,
    play: (text) => new Promise<PlayResult>((resolve) => {
      if (current && current.line.end === null) {
        log.cut.push({ line: current.line.text, by: text });
        current.finish("stopped");
      }
      const line: FakeLine = { text, sent: now(), start: null, end: null };
      log.lines.push(line);
      const dur = (text.split(/\s+/).filter(Boolean).length / WORDS_PER_SEC) * 1000 + 300;
      const timers = [
        setTimeout(() => {
          line.start = now();
          o.caption(text);
        }, LEAD_MS),
        setTimeout(() => finish("done"), LEAD_MS + dur),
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
