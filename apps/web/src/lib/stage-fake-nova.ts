import { NOVA_FIRST_MESSAGE_BG, TOUR_TEST_ANSWER, TOUR_TEST_TASK, stageLineOf } from "@mandat/contract";
import type { VoiceMode } from "./stage-say";
import { translate } from "../i18n/t";
import { TOUR_GO_AHEAD, TOUR_HEARD } from "./stage-tour";

// D-820: a silent Nova for tests (the e2e and a visual run without ElevenLabs). She makes no sound — there is no other
// voice (D-817): her line is a caption, and she emits the mode events a real session does, with realistic durations and
// a dry playback buffer in the middle of every line (the cause of "she does not finish her sentences"). Every line is
// recorded, and any line a new cue cut off. Only with ?nova=fake in the address (kept for the tab); the stage says so
// while it runs.
//
// D-869: she behaves like the real agent where it hurt on stage. When the microphone opens "Simo" speaks (his go-ahead
// first, then the task) and she answers by herself, as an LLM turn does. After seven seconds without a turn and without
// the stage's presence signal she "re-engages" with words of her own (FAKE_STRAY). Each of her lines records whether it
// could be heard (her output volume); a line said with the volume at 0 goes to onStray, never to the caption. chatty — an
// agent that re-engages every 2.5 s whatever the stage signals (the test that nothing of hers is ever heard or shown).

export interface FakeHooks { onMode(m: VoiceMode): void; onHeard(text: string): void; onEnd(): void; onStray?(text: string): void }
/** loud — it could be heard; via — the live agent or a ready-made line of the stage; own — her own words, not a cue's */
export interface FakeLine { text: string; sent: number; start: number | null; end: number | null; loud: boolean; via: "live" | "ready"; own: boolean }
export interface FakeLog { lines: FakeLine[]; cut: { line: string; by: string }[]; muted: boolean; ended: boolean; activity: number; volume: number }
export interface FakeSession { say(cue: string): void; mute(on: boolean): void; volume(v: number): void; activity(): void; end(): Promise<void> }

export const FAKE_SIMO = TOUR_TEST_ANSWER;
export const FAKE_REPLY = TOUR_GO_AHEAD;
/** D-835: what "Simo" says when she asks for the task and the microphone opens */
export const FAKE_TASK = TOUR_TEST_TASK;
/** D-869: what the real agent said by herself in the rehearsal's pauses */
export const FAKE_STRAY = translate("bg", "stage.fakeStray");
const LATENCY_MS = 600;
const WORDS_PER_SEC = 3;
const DRY_MS = 350;
const ANSWER_MS = 900;
/** the platform's turn_timeout (7 s by default); a chatty agent's */
const TURN_MS = 7000;
const CHATTY_MS = 2500;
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

/** D-822: silent — connected ahead (Arm), she says nothing until the stage hands her a line. D-835: quiet — "Simo"
 * never says the task (the test of the key T; a page sets window.__harnovaFakeSimoQuiet). D-869: chatty — see above (a
 * page sets window.__harnovaFakeChatty) */
export function fakeNova(h: FakeHooks, o: { scale: number; caption(text: string): void; now?: () => number; silent?: boolean; quiet?: boolean; chatty?: boolean }): { session: FakeSession; log: FakeLog } {
  const flag = (name: string): boolean => typeof window !== "undefined" && (window as unknown as Record<string, unknown>)[name] === true;
  const quiet = o.quiet ?? flag("__harnovaFakeSimoQuiet");
  const chatty = o.chatty ?? flag("__harnovaFakeChatty");
  let greeted = false;
  let tasked = false;
  const now = o.now ?? (() => Date.now());
  const log: FakeLog = { lines: [], cut: [], muted: false, ended: false, activity: 0, volume: 1 };
  let timers: ReturnType<typeof setTimeout>[] = [];
  let current: FakeLine | null = null;
  let mode: VoiceMode = "listening";
  let turn: ReturnType<typeof setTimeout> | null = null;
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
  /** the turn timeout: nothing from the person for this long, and she is asked to re-engage */
  const rearm = () => {
    if (turn !== null) clearTimeout(turn);
    turn = null;
    if (log.ended) return;
    turn = setTimeout(() => {
      turn = null;
      if (!log.ended && !(current && current.end === null)) speak(FAKE_STRAY, LATENCY_MS, true);
    }, (chatty ? CHATTY_MS : TURN_MS) * o.scale);
  };
  const speak = (text: string, latency = LATENCY_MS, own = false) => {
    if (turn !== null) clearTimeout(turn);
    turn = null;
    if (current && current.end === null) {
      // only a line that could be heard is a line cut off (her own unheard words are cut by every cue, as they should be)
      if (current.loud) log.cut.push({ line: current.text, by: text });
      current.end = now();
      timers.forEach(clearTimeout);
      timers = [];
      setMode("listening");
    }
    const line: FakeLine = { text, sent: now(), start: null, end: null, loud: false, via: "live", own };
    current = line;
    log.lines.push(line);
    const dur = (text.split(/\s+/).filter(Boolean).length / WORDS_PER_SEC) * 1000 + 300;
    later(latency, () => {
      line.start = now();
      if (log.volume > 0) {
        line.loud = true;
        o.caption(text);
      } else h.onStray?.(text);
      setMode("speaking");
    });
    // the buffer runs dry in the middle of the line and fills again
    later(latency + dur * 0.45, () => setMode("listening"));
    later(latency + dur * 0.45 + DRY_MS, () => setMode("speaking"));
    later(latency + dur + DRY_MS, () => {
      line.end = now();
      setMode("listening");
      rearm();
    });
  };
  if (!o.silent) speak(NOVA_FIRST_MESSAGE_BG, 400);
  else rearm();
  return {
    log,
    session: {
      say: (cue) => speak(stageLineOf(cue)),
      mute: (on) => {
        log.muted = on;
        if (on) return;
        // the microphone opens: "Simo" speaks — his go-ahead the first time, the task the second — and she answers by
        // herself, as an LLM turn does (the stage says those lines itself; hers are heard only if her sound is on)
        if (!greeted) {
          greeted = true;
          later(ANSWER_MS, () => {
            h.onHeard(FAKE_SIMO);
            speak(FAKE_REPLY, LATENCY_MS, true);
          });
        } else if (!tasked && !quiet) {
          tasked = true;
          later(ANSWER_MS, () => {
            h.onHeard(FAKE_TASK);
            speak(TOUR_HEARD, LATENCY_MS, true);
          });
        }
      },
      volume: (v) => {
        log.volume = v;
        // sound that comes on in the middle of a line of hers: the rest of it is heard
        if (v > 0 && current && current.start !== null && current.end === null) current.loud = true;
      },
      activity: () => {
        log.activity += 1;
        if (!chatty && !(current && current.end === null)) rearm();
      },
      end: async () => {
        log.ended = true;
        timers.forEach(clearTimeout);
        timers = [];
        if (turn !== null) clearTimeout(turn);
        turn = null;
      },
    },
  };
}

/** D-820: what the e2e reads after a run of the fake Nova — her lines and the stage's steps; null otherwise */
/** D-821: shows — what the show put on the screen (hook, slate, kicker:<word>, cursor, click, zoom, clock), in order */
/** D-835: wokeAt — the wake; spokenEnd — the end of her last line (the hand-over); byPerson — Simo started the agent */
/** D-869: stray — what the live agent said by herself while her sound was off (never heard, never shown) */
/** D-868: ms — how long the step took; shows also has budget:<step> (it ran out of its time), skip:<step> (its screen
 * or module was not there), line:<late|cut|skipped|silent|over> (a line that could not be said in time) and hop:<module> */
export interface StageTestLog { fake: FakeLog; steps: { id: string; path: string; mark: string | null; at: number; ms?: number }[]; approved: number; byPerson: number; done: boolean; shows: string[]; wokeAt: number; spokenEnd: number; stray: string[] }
export function stageTestLog(): StageTestLog | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { __harnovaStage?: StageTestLog }).__harnovaStage ?? null;
}
export function setStageTestLog(fake: FakeLog): StageTestLog {
  const log: StageTestLog = { fake, steps: [], approved: 0, byPerson: 0, done: false, shows: [], wokeAt: 0, spokenEnd: 0, stray: [] };
  (window as unknown as { __harnovaStage?: StageTestLog }).__harnovaStage = log;
  return log;
}
