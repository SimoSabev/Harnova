import { NOVA_FIRST_MESSAGE_BG, STAGE_GO_AHEAD_BG, TOUR_ASK_TASK, TOUR_HEARD_REPLY, TOUR_TEST_ANSWER, TOUR_TEST_TASK, stageLineOf } from "@mandat/contract";
import type { VoiceMode } from "./stage-say";
import { TOUR_HELLO } from "./stage-tour";

// D-820: a silent Nova for tests (the e2e and a visual run without ElevenLabs). She makes no sound — there is no other
// voice (D-817): her line is a caption, and she emits the mode events a real session does, with realistic durations and
// a dry playback buffer in the middle of every line (the cause of "she does not finish her sentences"). After her stage
// greeting "Simo" answers and she replies by herself, as the real agent does. Every line is recorded, and any line a
// new cue cut off. Only with ?nova=fake in the address (kept for the tab); the stage says so while it runs.

export interface FakeHooks { onMode(m: VoiceMode): void; onHeard(text: string): void; onEnd(): void }
export interface FakeLine { text: string; sent: number; start: number | null; end: number | null }
export interface FakeLog { lines: FakeLine[]; cut: { line: string; by: string }[]; muted: boolean; ended: boolean; activity: number }
export interface FakeSession { say(cue: string): void; mute(on: boolean): void; activity(): void; end(): Promise<void> }

export const FAKE_SIMO = TOUR_TEST_ANSWER;
export const FAKE_REPLY = STAGE_GO_AHEAD_BG;
/** D-835: what "Simo" says when she asks for the task and the microphone opens */
export const FAKE_TASK = TOUR_TEST_TASK;
const LATENCY_MS = 600;
const WORDS_PER_SEC = 3;
const DRY_MS = 350;
const ANSWER_MS = 900;
const KEY = "harnova.stage.nova";

interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }

/** the tab's storage, or null where the browser blocks it */
export function safeSession(): Store | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** ?nova=fake turns it on for the tab, ?nova=real off; nothing in the address keeps what the tab had */
export function fakeNovaWanted(search: string, store: Store | null): boolean {
  const q = new URLSearchParams(search).get("nova");
  try {
    if (q === "fake" || q === "real") store?.setItem(KEY, q);
    return (q ?? store?.getItem(KEY)) === "fake";
  } catch {
    return q === "fake";
  }
}

/** D-822: silent — connected ahead (Arm), she says nothing until the stage hands her the greeting. D-835: quiet — "Simo"
 * never says the task (the test of the key T; a page sets window.__harnovaFakeSimoQuiet) */
export function fakeNova(h: FakeHooks, o: { scale: number; caption(text: string): void; now?: () => number; silent?: boolean; quiet?: boolean }): { session: FakeSession; log: FakeLog } {
  const quiet = o.quiet ?? (typeof window !== "undefined" && (window as unknown as { __harnovaFakeSimoQuiet?: boolean }).__harnovaFakeSimoQuiet === true);
  let asked = false;
  const now = o.now ?? (() => Date.now());
  const log: FakeLog = { lines: [], cut: [], muted: false, ended: false, activity: 0 };
  let timers: ReturnType<typeof setTimeout>[] = [];
  let current: FakeLine | null = null;
  let mode: VoiceMode = "listening";
  const later = (ms: number, f: () => void) => {
    timers.push(setTimeout(() => {
      if (!log.ended) f();
    }, ms * o.scale));
  };
  const setMode = (m: VoiceMode) => {
    if (m === mode) return;
    mode = m;
    h.onMode(m);
  };
  const speak = (text: string, latency = LATENCY_MS) => {
    if (current && current.end === null) {
      log.cut.push({ line: current.text, by: text });
      timers.forEach(clearTimeout);
      timers = [];
      setMode("listening");
    }
    const line: FakeLine = { text, sent: now(), start: null, end: null };
    current = line;
    log.lines.push(line);
    const dur = (text.split(/\s+/).filter(Boolean).length / WORDS_PER_SEC) * 1000 + 300;
    later(latency, () => {
      line.start = now();
      o.caption(text);
      setMode("speaking");
    });
    // the buffer runs dry in the middle of the line and fills again
    later(latency + dur * 0.45, () => setMode("listening"));
    later(latency + dur * 0.45 + DRY_MS, () => setMode("speaking"));
    later(latency + dur + DRY_MS, () => {
      line.end = now();
      setMode("listening");
      if (text === TOUR_HELLO && !log.muted) {
        later(ANSWER_MS, () => {
          h.onHeard(FAKE_SIMO);
          speak(FAKE_REPLY);
        });
      }
    });
  };
  if (!o.silent) speak(NOVA_FIRST_MESSAGE_BG, 400);
  return {
    log,
    session: {
      say: (cue) => {
        const line = stageLineOf(cue);
        asked = line === TOUR_ASK_TASK;
        speak(line);
      },
      mute: (on) => {
        log.muted = on;
        // D-835: the microphone opens after she asked for the task: Simo says it, she answers with her one short line
        if (!on && asked && !quiet) {
          asked = false;
          later(ANSWER_MS, () => {
            h.onHeard(FAKE_TASK);
            speak(TOUR_HEARD_REPLY);
          });
        }
      },
      activity: () => {
        log.activity += 1;
      },
      end: async () => {
        log.ended = true;
        timers.forEach(clearTimeout);
        timers = [];
      },
    },
  };
}

/** D-820: what the e2e reads after a run of the fake Nova — her lines and the stage's steps; null otherwise */
/** D-821: shows — what the show put on the screen (hook, slate, kicker:<word>, cursor, click, zoom, clock), in order */
/** D-835: wokeAt — the wake; spokenEnd — the end of her last line (the hand-over); byPerson — Simo started the agent */
/** D-868: ms — how long the step took; shows also has budget:<step> (it ran out of its time), skip:<step> (its screen
 * or module was not there), line:<late|cut|skipped|silent|over> (a line that could not be said in time) and hop:<module> */
export interface StageTestLog { fake: FakeLog; steps: { id: string; path: string; mark: string | null; at: number; ms?: number }[]; approved: number; byPerson: number; done: boolean; shows: string[]; wokeAt: number; spokenEnd: number }
export function stageTestLog(): StageTestLog | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { __harnovaStage?: StageTestLog }).__harnovaStage ?? null;
}
export function setStageTestLog(fake: FakeLog): StageTestLog {
  const log: StageTestLog = { fake, steps: [], approved: 0, byPerson: 0, done: false, shows: [], wokeAt: 0, spokenEnd: 0 };
  (window as unknown as { __harnovaStage?: StageTestLog }).__harnovaStage = log;
  return log;
}
