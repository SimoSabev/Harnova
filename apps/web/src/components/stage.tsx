"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { TOUR_DEFAULT_PROMPT, jobStarted, stageCue } from "@mandat/contract";
import type { StageFeed, StageProofKind } from "@mandat/contract";
import { useT } from "../i18n/client";
import type { Key } from "../i18n/t";
import { desktopBridge } from "../lib/client/desktop";
import { CLAP_START, clapStep } from "../lib/stage-clap";
import type { ClapState } from "../lib/stage-clap";
import { ARM_LIVE_MS, GREETING_WAIT_MS, fillNotes, keepDone, liveSource, needsCopy, stageFeedOf, stagePreflight, tourStartPath } from "../lib/stage";
import { postJson } from "../lib/client/api";
import { typeVisibly } from "../lib/voice-dom";
import { VOICE_IDLE, lineState, markOf, voiceStep } from "../lib/stage-say";
import type { LineMark, LineState, VoiceTrack } from "../lib/stage-say";
import { scrollBlock, settled } from "../lib/stage-spot";
import type { Box } from "../lib/stage-spot";
import { fakeNovaWanted, safeSession, stageTestLog } from "../lib/stage-fake-nova";
import { StageSpot } from "./stage-spot";
import { StageBadge, StageClock, StageCursor } from "./stage-show";
import { proofView } from "../lib/stage-proof";
import type { ProofJob, ProofTask, ProofView } from "../lib/stage-proof";
import { NO_DEADLINE, clipMs, deadlineIn, expired } from "../lib/stage-budget";
import type { Deadline } from "../lib/stage-budget";
import { RUN_BACK_MS, RUN_MORE_MS, RUN_QUIET_MS, STAGE_PROMPT, TOUR, TOUR_ASK, TOUR_FIRST_LINES, TOUR_GO_AHEAD, TOUR_HEARD, TOUR_HELLO, TOUR_LIVE_READY, TOUR_STARTED, TOUR_TYPED, hopMs, resultOf, runEnd, runEndSay, runMoreSay, runSay, sayText, tourBudgetMs, tourLine, tourLinesAhead, tourSay, verdictFacts } from "../lib/stage-tour";
import type { TourData, TourStep, VerdictFacts } from "../lib/stage-tour";
import { badgeKindOf, stageBadge } from "../lib/stage-badge";
import { muteSession } from "../lib/stage-mute-session";
import { GATE_SHUT, OPEN_AFTER_CUE_MS, pingDue } from "../lib/stage-gate";
import type { Gate } from "../lib/stage-gate";
import { lineCache } from "../lib/stage-line-cache";
import { fakePlayer, voicePlayer } from "../lib/stage-voice";
import type { LinePlayer } from "../lib/stage-voice";
import { stageSound } from "../lib/stage-sound";
import type { StageSound } from "../lib/stage-sound";
import { DRIFT, IDENTITY, cameraFor, unproject } from "../lib/stage-camera";
import type { Camera } from "../lib/stage-camera";
import { audioContext, decodeMp3, playBuffer } from "../lib/voice-audio";
import type { NovaStep } from "../lib/nova-start";
import type { ConversationFeed } from "../lib/conversation-types";
import { btn, input, label } from "./ui";

// D-807 (Simo 30.11.2026): Nova on stage at NETIT 2026. Before the show Simo opens this panel (⌥⇧S, or ?stage=1), names the
// live task (plan approved, oracle ready, not started) and a finished VERIFIED one, checks and arms it, and switches to the
// slides. A double clap (lib/stage-clap.ts), ⌥⌘N (the desktop's stage shortcut) or the clicker wakes Nova: the window
// comes forward full screen, Nova greets Simo with her stage greeting, answers his go-ahead, and from then on this
// director moves the screens and hands her the script's lines (packages/contract stage.ts) — her microphone is muted so
// the hall cannot cut her off. The approval stays Simo's: she asks him to press it and waits. If her voice stalls, the
// browser's Bulgarian voice said the rest. D-817 replaced the director: the clap wakes the real Nova in demo mode (below).

/** D-813: onStuck — her start passed its limit at this step; the stage goes on with the browser's voice and says why */
/** D-869: closed — the live agent may not be heard now (her words are not shown either); onStray — what she said then */
export interface StageHooks { onMode(m: "speaking" | "listening"): void; onHeard(text: string): void; onEnd(): void; onStuck?(step: NovaStep): void; closed(): boolean; onStray(text: string): void }
/** D-820: activity — the person is there (no re-engage in a silence); fake — the silent test Nova (?nova=fake) */
/** D-869: volume — the live agent's sound (0: nothing of hers is heard); deaf — no live agent at all (lib/stage-mute-session.ts) */
export interface StageSession { say(cue: string): void; mute(on: boolean): void; volume(v: number): void; activity(): void; end(): Promise<void>; fake?: boolean; deaf?: true }
/** D-821: listening — her ribbon back to listening after a line the stage played in her voice */
/** D-822: silent — connect her ahead (Arm) without her first message; the clap then goes straight to the greeting */
export interface NovaStageApi { start(h: StageHooks, context?: string, opts?: { silent?: boolean }): Promise<StageSession | null>; caption(text: string): void; idle(): void; listening(): void }

// D-868 (Simo 3.12.2026, after the rehearsal in the installed app: "much less talk, no slideshow, show it on the real
// screens, fast; at one point it froze — never again; zoom only slightly"): the tour is a quick walk through the real app
// (lib/stage-tour.ts) — no dark cards, no big words, no made-for-stage view, no slate. Every step has a hard budget
// (lib/stage-budget.ts): each of its waits — a screen, a module, a line, a feed — is clipped to what is left of it, so
// no step can hold the tour; what did not come in time is left out and logged.
//
// D-870 (Simo 3.12.2026, after the rehearsal of D-869: "it is good, but you cannot understand how one task works"): the
// tour is a quick pass through every page, then one task run by her — she takes it from Simo, asks him to approve the
// start (his press, never hers: a person approves, never the assistant), waits for the real job and says a line at each
// real change of it — with a quarter of a minute on a task the check caught while the agent writes — then shows its
// result and asks Simo for the merge, which she never presses.
// Nothing is sped up or played back, and nothing is waited for in silence (Simo, after the rehearsal with a real run):
// right after the start she names where the agent is and leaves its screen — the caught task, then the walk through the
// same task finished earlier, said as such — and only then is back on the live run: sealed, she says so and shows its
// verdict; else she names its new states, is silent there for RUN_QUIET_MS at most (RUN_BACK_MS in all), says that it
// still works and hands over.

// D-816: template — the demo task each run copies (its spec and oracle); done is optional (one task on stage); autoArm —
// the stage prepares and arms itself when Harnova opens, so a clap is all that is left
// D-869: no music — the bed of D-821 (sawtooth pad made in code) was the "buzzing" of the rehearsal
// D-836 / D-870: caught — the task the final check caught (FAILED while its agent said "passed"), shown on its own page
// while the live task's agent works; optional
interface Settings { live: string; done: string; caught: string; task: string; project: string; wait: number; template: string; autoArm: boolean }
const EMPTY: Settings = { live: "", done: "", caught: "", task: "", project: "", wait: 60, template: "", autoArm: false };
/** her greeting, and her reply to his answer: each at most this long */
const HELLO_BUDGET_MS = 12_000;
const NAV_WAIT_MS = 5000;
const SETTLE_MS = 200;
const FADE_MS = 140;
const FOCUS_WAIT_MS = 1500;
const SCROLL_WAIT_MS = 800;
/** a feed read inside a step */
const FEED_WAIT_MS = 2500;
/** a ready-made line may never play longer than this */
const LINE_MAX_MS = 15_000;
/** D-843: "Approve anyway" next to a held "Approve and start" (C's marker, else the button right before it) */
const ANYWAY = "oracle-anyway|css:button:has(+ button[data-stage='oracle-start']:disabled)";
/** the interview's first question is looked at only if it is already there */
const QUESTION_LOOK_MS = 600;
/** D-835: Simo tells her the task: the microphone is open this long for it; a second breath may follow */
const ASK_WAIT_MS = 9000;
const TASK_MORE_MS = 1200;
const TASK_MORE_MAX_MS = 4000;
const TASK_MAX_CHARS = 400;
/** the new conversation after the send */
const SEND_WAIT_MS = 6000;
/** D-870: Simo's own press on the approval of the start (the stage never presses it); after this she says that it was
 * not started and goes on */
const LAUNCH_WAIT_MS = 12_000;
/** D-870: how often the working job is looked at */
const RUN_POLL_MS = 1200;
/** D-870: the sealed task's result is read a few times (its last facts may come a moment after the seal) */
const OWN_READ_TRIES = 4;
const OWN_READ_GAP_MS = 700;
/** D-870: Simo's press on the merge of the live task's own result; the stage never presses it — after this she goes on */
const APPROVE_WAIT_MS = 6000;
/** after his press, a look at what it did */
const APPROVE_LOOK_MS = 1800;
/** after his press, a moment for the job to show (the tour goes on either way; the badge says LIVE only once it runs) */
const PERSON_START_WAIT_MS = 2000;
/** D-869: without a live Nova nobody hears Simo — the stage goes on after its greeting */
const DEAF_REPLY_MS = 1500;
const TYPE_PROMPT_MS = 1400;
/** D-869: how often the stage looks whether a presence signal is due (lib/stage-gate.ts pingDue: every three seconds) */
const PING_TICK_MS = 500;
// D-868: the show's timing — quick moves
const CURSOR_GLIDE_MS = 420;
const CURSOR_LINGER_MS = 600;
const CAMERA_GLIDE_MS = 400;
/** the shortest look at a module (after her line has ended; the interview's first question, when it is already there) */
const HOP_MS = 900;
const clockText = (ms: number): string => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/** D-820: one run of the tour — its voice track, Simo's answer, whether a line is out and how the last one ended */
/** D-835: asking — the microphone is open for Simo's task: what he says goes to words; taskKey — T pressed (type the prepared task) */
/** D-868: d — the deadline of the step that runs now: every wait is clipped to it */
/** D-869: gate — whether the live agent may be heard now (only while the stage waits for a line it handed her) */
/** D-870: waiting — she waits for the agent or for Simo's press; skip — the clicker moved her on */
interface Run { aborted: boolean; track: VoiceTrack; heard: LineMark | null; touring: boolean; asking: boolean; words: string[]; lastWord: number; taskKey: boolean; d: Deadline; gate: Gate; waiting: boolean; skip: boolean }
const newRun = (): Run => ({ aborted: false, track: VOICE_IDLE, heard: null, touring: false, asking: false, words: [], lastWord: 0, taskKey: false, d: NO_DEADLINE(), gate: { ...GATE_SHUT }, waiting: false, skip: false });
/** D-869: the audio of the stage's lines, kept for the tab (made at Arm; a second rehearsal asks for nothing again) */
const LINES = lineCache(async (line) => {
  const r = await postJson("/api/voice/say", { text: line }).catch(() => null);
  return r && r.status === 200 && typeof r.body.audio === "string" ? r.body.audio : null;
});
const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
const STORE = "harnova.stage";
const CID = /^c_[a-z0-9_]{1,40}$/;
const TID = /^t_[a-z0-9_]{1,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const where = (): string => `${window.location.pathname}${window.location.search}`;
const FRAME_MS = 10;

// 10 ms windows of the microphone: the loudest sample and the rms (an AudioWorklet runs even while the window is behind
// the slides; the CSP allows blob: scripts for Nova's own worklets, D-580)
const METER = "class M extends AudioWorkletProcessor{constructor(){super();this.n=0;this.p=0;this.q=0;this.s=Math.round(sampleRate/100)}process(i){const c=i[0]&&i[0][0];if(c){for(let k=0;k<c.length;k++){const v=c[k];const a=v<0?-v:v;if(a>this.p)this.p=a;this.q+=v*v;this.n++;if(this.n>=this.s){this.port.postMessage([this.p,Math.sqrt(this.q/this.n)]);this.n=0;this.p=0;this.q=0}}}return true}}registerProcessor('stage-meter',M)";

function load(): Settings {
  try {
    const v = JSON.parse(window.localStorage.getItem(STORE) ?? "null") as Partial<Settings> | null;
    return { ...EMPTY, ...(v ?? {}) };
  } catch {
    return EMPTY;
  }
}
function save(s: Settings): void {
  try {
    window.localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    // only a convenience
  }
}

/** one look at a conversation: the first feed of its stream (no turns), then closed */
function readFeed(id: string): Promise<StageFeed | null> {
  return readConversation(id, stageFeedOf);
}
/** D-836: a task's proof — its job (units, gates, seal) from the conversation, its reasons and time from the final task */
async function readProof(id: string, kind: StageProofKind): Promise<ProofView | null> {
  const job = await readConversation(id, (f) => f.job ?? null);
  if (!job) return null;
  const tid = job.final_task_id;
  const task = tid && TID.test(tid)
    ? await fetch(`/api/tasks/${tid}`, { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(4000) }).then((r) => (r.ok ? (r.json() as Promise<{ task?: ProofTask }>) : null)).then((x) => x?.task ?? null).catch(() => null)
    : null;
  const pj: ProofJob = { units: job.units, gates: job.gates, seal: job.seal ? { verdict: job.seal.verdict, policy: job.seal.policy } : null };
  return proofView(kind, pj, task ? { last_result: task.last_result ?? null, reasons: Array.isArray(task.reasons) ? task.reasons : [], decided_at: task.decided_at ?? null } : null);
}
/** after: the turns after this seq (999999: none; -1: all of them) */
function readConversation<T>(id: string, view: (f: ConversationFeed) => T, after = 999999): Promise<T | null> {
  if (!CID.test(id)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const es = new EventSource(`/api/conversations/${id}/stream?after=${after}`);
    const done = (v: T | null) => {
      es.close();
      window.clearTimeout(timer);
      resolve(v);
    };
    const timer = window.setTimeout(() => done(null), 6000);
    es.addEventListener("feed", (ev) => {
      try {
        done(view(JSON.parse((ev as MessageEvent<string>).data) as ConversationFeed));
      } catch {
        done(null);
      }
    });
    es.onerror = () => done(null);
  });
}



export function Stage({ nova }: { nova: NovaStageApi }) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [s, setS] = useState<Settings>(EMPTY);
  const [problems, setProblems] = useState<Key[] | null>(null);
  const [armed, setArmed] = useState<"off" | "mic" | "keys">("off");
  const [running, setRunning] = useState(false);
  // D-827: while the tour runs, Home shows its stage layout (the tiles and the next step she outlines), whatever the
  // person arranged for themself
  useEffect(() => {
    if (!running) return;
    document.body.dataset.stageTour = "";
    return () => {
      delete document.body.dataset.stageTour;
    };
  }, [running]);
  const [stuck, setStuck] = useState<NovaStep | null>(null);
  const [failed, setFailed] = useState(false);
  const mic = useRef<{ stop(): void } | null>(null);
  const woken = useRef(false);

  useEffect(() => {
    setS(load());
    if (new URLSearchParams(window.location.search).get("stage") === "1") setOpen(true);
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && e.code === "KeyS") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const update = (p: Partial<Settings>) => setS((x) => {
    const n = { ...x, ...p };
    save(n);
    return n;
  });

  const openChat = (): string => new URLSearchParams(window.location.search).get("chat") ?? "";

  const voice = useRef<boolean | undefined>(undefined);
  const check = async (st: Settings = s): Promise<boolean> => {
    const [live, done] = await Promise.all([readFeed(st.live.trim()), readFeed(st.done.trim())]);
    const p = stagePreflight({ task: st.task, live, done, single: !st.done.trim(), ...(voice.current !== undefined ? { voice: voice.current } : {}) });
    setProblems(p);
    return p.length === 0;
  };

  // D-814 / D-816: Prepare — the live task stays while it is unused; otherwise the newest unused one, otherwise a fresh copy
  // of the template (the demo task: its spec and oracle); the template, the finished task (optional) and the task in words
  // are taken from what was found when empty; then the check. Anything missing stays as it was and is said.
  const [filling, setFilling] = useState(false);
  const [notes, setNotes] = useState<Key[]>([]);
  // D-820: one Prepare at a time (?stage=1 and autoArm both prepare on open; two would copy the template twice)
  const preparing = useRef<Promise<boolean> | null>(null);
  const prepare = (): Promise<boolean> => (preparing.current ??= prepareOnce().finally(() => {
    preparing.current = null;
  }));
  const prepareOnce = async (): Promise<boolean> => {
    setFilling(true);
    try {
      const r = await fetch("/api/stage", { credentials: "same-origin", cache: "no-store" }).then((x) => (x.ok ? (x.json() as Promise<{ live: string | null; done: string | null; task: string; template: string | null; voice?: boolean }>) : null)).catch(() => null);
      if (typeof r?.voice === "boolean") voice.current = r.voice;
      const cur = load();
      const next: Settings = { ...cur };
      if (!next.template.trim() && r?.template) next.template = r.template;
      const out: Key[] = [];
      // D-904: a fresh copy of the demo task set in the panel; the server's newest unused task only without one
      let copied = false;
      if (needsCopy(next.live.trim() ? await readFeed(next.live.trim()) : null)) {
        // the template as the person left it (one Prepare filled in just now is only the server's newest guess)
        const from = liveSource({ template: cur.template, serverLive: r?.live ?? null });
        if (from === "server" && r?.live) next.live = r.live;
        else if (from === "copy" || next.template.trim()) {
          const c = await postJson("/api/stage/copy", { id: (from === "copy" ? cur.template : next.template).trim() }).catch(() => null);
          if (c && c.status === 201 && typeof c.body.id === "string") {
            next.live = c.body.id;
            copied = true;
          } else out.push("stage.fill.copyFailed");
        }
      }
      if (next.done.trim() && !keepDone(await readFeed(next.done.trim()))) next.done = "";
      if (!next.done.trim() && r?.done) next.done = r.done;
      // a new live task brings its own words (the template's goal); words typed for the same task stay. D-904: a copy's
      // words are its own — asked again once it exists (the first answer named another task)
      const words = copied
        ? await fetch("/api/stage", { credentials: "same-origin", cache: "no-store" }).then((x) => (x.ok ? (x.json() as Promise<{ live: string | null; task: string }>) : null)).then((x) => (x?.live === next.live ? x.task : null)).catch(() => null)
        : r?.task ?? null;
      if (words && (next.live !== cur.live || !next.task.trim())) next.task = words;
      setNotes([...fillNotes(r ? { live: next.live.trim() || null } : null), ...out]);
      update(next);
      return await check(next);
    } finally {
      setFilling(false);
    }
  };
  useEffect(() => {
    if (!open) return;
    void prepare();
  }, [open]);

  const stopMic = () => {
    mic.current?.stop();
    mic.current = null;
  };

  // ---------- D-819 / D-820: the tour ----------
  // The clap wakes the same Nova as "Talk to Nova" (her voice, the person's key; there is no other voice). She gets the
  // stage's rules as context (lines word for word, no tools during the tour), greets Simo, answers his go-ahead by
  // herself, and from then on the app shows Harnova quickly: it opens each screen, blurs the page around the module it
  // outlines, types and presses like a person, and hands her one short line at a time. D-820: a line is handed over only
  // while she is silent, and the next step comes only once she has really finished it (lib/stage-say.ts) — a dry
  // playback buffer mid-line is not its end; the outline fades out before a screen changes, glides between modules and
  // is gone at the end and on Esc. D-868: only Simo presses "Approve and start"; the stage never does.
  const session = useRef<StageSession | null>(null);
  // D-820: one control object per run — a late answer of an old run (its start, its session's end) never touches a new one
  const ctl = useRef<Run>(newRun());
  const [mark, setMarkNow] = useState<string | null>(null);
  const setMark = setMarkNow;
  const [onAir, setOnAir] = useState(false);
  const [fake, setFake] = useState(false);
  // D-821 / D-868: the show over the app — only the cursor (typing, pressing) and the agent's real time
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [clicks, setClicks] = useState(0);
  // D-837: the LIVE / PREPARED badge; away — another task's page is on the screen (the live agent's clock is not shown over it)
  const [badge, setBadge] = useState<{ kind: "live" | "prepared"; text: string } | null>(null);
  const [away, setAway] = useState(false);
  // D-870: the task Simo is to say, small in the corner while she waits for it (his reminder, not the hall's)
  const [hint, setHint] = useState(false);
  /** D-835: the signal to the rest of the app (a clean screen while the tour runs, and while its slate stays) */
  const presenting = useCallback((on: boolean) => {
    const el = document.documentElement;
    if (on === (el.dataset.presenting === "1")) return;
    if (on) el.dataset.presenting = "1";
    else delete el.dataset.presenting;
    window.dispatchEvent(new CustomEvent("harnova:presenting", { detail: on }));
  }, []);
  const [clock, setClock] = useState<string | null>(null);
  const clockTimer = useRef<number | null>(null);
  const stopClock = useCallback(() => {
    if (clockTimer.current !== null) window.clearInterval(clockTimer.current);
    clockTimer.current = null;
    setClock(null);
  }, []);
  const show = useRef<{ player: LinePlayer; sound: StageSound } | null>(null);
  const cam = useRef<Camera>(IDENTITY);
  /** the camera on <main> (identity: none) */
  const camAt = useRef(0);
  const camera = useCallback((c2: Camera) => {
    const was = cam.current;
    if (was.scale !== c2.scale || was.tx !== c2.tx || was.ty !== c2.ty) camAt.current = Date.now();
    cam.current = c2;
    const m = document.querySelector<HTMLElement>("main");
    if (m) m.style.transform = c2.scale === 1 && c2.tx === 0 && c2.ty === 0 ? "" : `translate(${c2.tx}px, ${c2.ty}px) scale(${c2.scale})`;
  }, []);
  /** the camera comes closer to a small module (the page's own coordinates, whatever the camera shows now); true: it zoomed */
  const aimCamera = useCallback((el: Element, drift = true): boolean => {
    const m = document.querySelector<HTMLElement>("main");
    if (!m) return false;
    const cur = cam.current;
    const seenMain = m.getBoundingClientRect();
    const main = { top: seenMain.top - cur.ty, left: seenMain.left - cur.tx, width: seenMain.width / cur.scale, height: seenMain.height / cur.scale };
    const r = el.getBoundingClientRect();
    const next = cameraFor(unproject({ top: r.top, left: r.left, width: r.width, height: r.height }, main, cur), main, { width: window.innerWidth, height: window.innerHeight }, { drift });
    camera(next);
    return next.scale > DRIFT;
  }, [camera]);
  // D-820: the silent test Nova is said in the panel before anyone arms (a rehearsal's ?nova=fake stays for the tab)
  const [fakeWanted, setFakeWanted] = useState(false);
  useEffect(() => {
    if (open) setFakeWanted(fakeNovaWanted(window.location.search, safeSession()));
  }, [open]);
  // D-822: a session's events go to the run that uses it (the one made at Arm has no run yet); an old one's end ends nothing
  const liveToken = useRef<object | null>(null);
  const ahead = useRef<{ p: Promise<StageSession | null>; token: object; timer: number } | null>(null);
  const dropAhead = useCallback((endIt: boolean) => {
    const a = ahead.current;
    ahead.current = null;
    if (!a) return;
    window.clearTimeout(a.timer);
    if (endIt) void a.p.then((x) => x?.end());
  }, []);
  const endRef = useRef<() => void>(() => undefined);
  const relay = useCallback((token: object): StageHooks => ({
    onMode: (m) => {
      if (liveToken.current !== token) return;
      const c = ctl.current;
      // D-869: what she says by herself with her sound off does not hold the tour
      if (!c.gate.open) return;
      c.track = voiceStep(c.track, m, Date.now());
    },
    closed: () => liveToken.current !== token || !ctl.current.gate.open,
    onStray: (text) => {
      if (liveToken.current === token) stageTestLog()?.stray.push(text);
    },
    onHeard: (text) => {
      if (liveToken.current !== token) return;
      const c = ctl.current;
      c.heard ??= markOf(c.track, Date.now());
      // D-835: only while the microphone is open for the task (never the hall, never her own words)
      if (c.asking && text.trim()) {
        c.words.push(text.trim());
        c.lastWord = Date.now();
      }
    },
    onEnd: () => {
      if (ahead.current?.token === token) {
        dropAhead(false);
        return;
      }
      if (liveToken.current === token && session.current !== null) endRef.current();
    },
    onStuck: (step) => setStuck(step),
  }), [dropAhead]);
  const end = useCallback(() => {
    ctl.current.aborted = true;
    show.current?.player.stop();
    show.current?.sound.close();
    show.current = null;
    const m = document.querySelector<HTMLElement>("main");
    if (m) m.style.transform = "";
    cam.current = IDENTITY;
    setCursor(null);
    setBadge(null);
    setAway(false);
    setHint(false);
    presenting(false);
    if (clockTimer.current !== null) window.clearInterval(clockTimer.current);
    clockTimer.current = null;
    setClock(null);
    const s0 = session.current;
    session.current = null;
    void s0?.end();
    setMark(null);
    setRunning(false);
    setOnAir(false);
    setArmed("off");
    woken.current = false;
  }, [presenting]);

  // "a|b": the first of them on the screen (D-820: a project without a brief opens its own interview, not a task's)
  useEffect(() => {
    endRef.current = end;
  }, [end]);

  const target = useCallback((name: string): HTMLElement | null => {
    // D-868: a module with nothing in it yet (no height) gives way to the next of the step's that has something to show
    let empty: HTMLElement | null = null;
    for (const one of name.split("|")) {
      const el = one.startsWith("css:") ? document.querySelector<HTMLElement>(one.slice(4)) : Array.from(document.querySelectorAll<HTMLElement>(`[data-stage="${one}"]`)).at(-1) ?? null;
      if (el && el.getBoundingClientRect().height > 0) return el;
      empty ??= el;
    }
    return empty;
  }, []);

  const waitFor = useCallback(async (c: Run, cond: () => boolean | Promise<boolean>, ms: number, every = 150): Promise<boolean> => {
    // D-868: never past the deadline of the step that runs now
    const until = Date.now() + clipMs(c.d, ms, Date.now());
    while (!c.aborted && Date.now() < until) {
      if (await cond()) return true;
      await sleep(Math.max(0, Math.min(every, until - Date.now())));
    }
    expired(c.d, Date.now());
    return false;
  }, []);

  /** D-869: the live agent says the line — only when its audio could not be made (the stage's lines are played
   * ready-made, lib/stage-voice.ts). Her sound opens for this one line and shuts again when she has really finished it
   * (lib/stage-say.ts); whatever she was saying by herself is cut by the cue first. */
  const say = useCallback(async (c: Run, line: string): Promise<LineState | "aborted"> => {
    const s0 = session.current;
    if (c.aborted || !s0 || !line.trim() || expired(c.d, Date.now())) return "aborted";
    // nothing of hers before the cue counts for it: the track starts quiet
    c.track = { ...c.track, mode: "listening", since: Number.NEGATIVE_INFINITY };
    c.gate = { ...c.gate, open: true };
    const m = markOf(c.track, Date.now());
    s0.say(stageCue(line));
    const opened = window.setTimeout(() => {
      if (c.gate.open && session.current === s0) s0.volume(1);
    }, OPEN_AFTER_CUE_MS);
    let st: LineState = "wait";
    while (!c.aborted && (st = lineState(c.track, m, line, Date.now())) === "wait") {
      // D-868: the step's deadline ends the wait for her (the line itself has its own cap, lineCapMs)
      if (expired(c.d, Date.now())) {
        st = "over";
        break;
      }
      await sleep(60);
    }
    window.clearTimeout(opened);
    s0.volume(0);
    c.gate = { ...c.gate, open: false, cueEnd: Date.now() };
    return c.aborted ? "aborted" : st;
  }, []);

  /** the module is outlined and scrolled smoothly into view; done when it stands still */
  const focus = useCallback(async (c: Run, name: string | null): Promise<HTMLElement | null> => {
    // an old run (ended while it waited) never touches the outline of a new one
    const setMark = (v: string | null) => {
      if (ctl.current === c) setMarkNow(v);
    };
    if (!name) {
      setMark(null);
      return null;
    }
    let el: HTMLElement | null = null;
    await waitFor(c, () => (el = target(name)) !== null, FOCUS_WAIT_MS, 100);
    const found = el as HTMLElement | null;
    if (!found || c.aborted) {
      setMark(null);
      return null;
    }
    if (found instanceof HTMLDetailsElement) found.open = true;
    found.scrollIntoView({ behavior: "smooth", block: scrollBlock(found.getBoundingClientRect().height, window.innerHeight) });
    setMark(name);
    let prev: Box | null = null;
    await waitFor(c, () => {
      const r = found.getBoundingClientRect();
      const b = { top: r.top, left: r.left, width: r.width, height: r.height };
      const still = settled(prev, b);
      prev = b;
      return still;
    }, SCROLL_WAIT_MS, 120);
    return found;
  }, [target, waitFor]);

  // D-869: while Nova is on stage and her sound is off, the stage tells ElevenLabs the person is there every three
  // seconds, so she is never asked to re-engage in a silence (turn_timeout, 7 s) — not only in a long wait, as D-820 had
  // it: with ready-made lines she is silent for the whole tour. Never around a line she says herself.
  useEffect(() => {
    if (!onAir) return;
    const id = window.setInterval(() => {
      const c = ctl.current;
      const now = Date.now();
      if (c.aborted || !session.current || !pingDue(c.gate, now)) return;
      c.gate = { ...c.gate, lastPing: now };
      session.current.activity();
    }, PING_TICK_MS);
    return () => window.clearInterval(id);
  }, [onAir]);

  const run = useCallback(async (st: Settings) => {
    ctl.current.aborted = true;
    const c = newRun();
    ctl.current = c;
    // nothing of a run before
    show.current?.player.stop();
    show.current?.sound.close();
    show.current = null;
    setCursor(null);
    setClicks(0);
    setBadge(null);
    setAway(false);
    setHint(false);
    stopClock();
    setRunning(true);
    setStuck(null);
    setFailed(false);
    setMark(null);
    presenting(true);
    const wokeAt = Date.now();
    // D-904: the window comes in front of the slides at the clap, not after her connection (up to 20 s when Arm ran out)
    void desktopBridge()?.call("stageFront", {});
    // D-822: the session made at Arm (silent, already connected) — the clap goes straight to the greeting; else a new one,
    // silent as well (D-868: one greeting, the stage's short one — never her everyday first words before it)
    const pre = ahead.current;
    ahead.current = null;
    if (pre) window.clearTimeout(pre.timer);
    let s0: StageSession | null = pre ? await pre.p : null;
    if (!s0) {
      const token = {};
      liveToken.current = token;
      s0 = await nova.start(relay(token), STAGE_PROMPT, { silent: true });
      // D-869: the live Nova is dead — no other voice stands in (D-838's browser voice is gone). The stage's lines still
      // play in her voice when they can be made; else they are her captions only. No microphone: the task comes from T
      if (!s0 && !c.aborted && ctl.current === c) {
        const hooks = relay(token);
        s0 = muteSession({ onMode: hooks.onMode, onEnd: hooks.onEnd }, { caption: (text) => nova.caption(text) });
      }
    } else if (pre) {
      liveToken.current = pre.token;
    }
    if (c.aborted || ctl.current !== c) {
      void s0?.end();
      return;
    }
    if (!s0) {
      // she did not start: the panel opens with the reason, and a clap or the button can try again
      end();
      setFailed(true);
      setOpen(true);
      return;
    }
    const deaf = s0.deaf === true;
    // D-869: from the first moment nothing of the live agent is heard and she hears nothing
    s0.volume(0);
    s0.mute(true);
    session.current = s0;
    setOnAir(true);
    setFake(s0.fake === true);
    const log = stageTestLog();
    if (log) log.wokeAt = wokeAt;
    const shown = (what: string) => log?.shows.push(what);
    const nap = (ms: number) => sleep(clipMs(c.d, ms, Date.now()));
    /** a promise that may not hold the step: its value, or the fallback when the step's time (or `ms`) is up */
    const within = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> => new Promise<T>((resolve) => {
      const timer = window.setTimeout(() => {
        expired(c.d, Date.now());
        resolve(fallback);
      }, clipMs(c.d, ms, Date.now()));
      void p.then((v) => {
        window.clearTimeout(timer);
        resolve(v);
      }, () => {
        window.clearTimeout(timer);
        resolve(fallback);
      });
    });
    const liveId = st.live.trim();
    const doneId = st.done.trim();
    const caughtId = (st.caught ?? "").trim();
    const idle: StageFeed = { criteria: 0, tests: 0, job: null };
    // D-870: the same task finished earlier, read once — shown only if the live one gives no result in time
    const doneP: Promise<ProofView | null> = CID.test(doneId) && doneId !== liveId ? readProof(doneId, "done") : Promise.resolve(null);
    // D-836: the task the check caught, read once (a missing one: its steps are skipped)
    const caughtP: Promise<ProofView | null> = CID.test(caughtId) && caughtId !== liveId && caughtId !== doneId ? readProof(caughtId, "caught") : Promise.resolve(null);
    // D-821: her lines in her own voice, made ahead; the effects on the same audio context (D-869: no music)
    const ctx = audioContext();
    const sound = stageSound(ctx);
    const player: LinePlayer = s0.fake && log
      ? fakePlayer(log.fake, { caption: (text) => nova.caption(text), hang: () => (window as unknown as { __harnovaFakeHang?: string }).__harnovaFakeHang ?? "", fail: () => (window as unknown as { __harnovaFakeNoReady?: boolean }).__harnovaFakeNoReady === true })
      : voicePlayer({
          fetchAudio: (line) => LINES.get(line),
          decode: (b) => decodeMp3(ctx, b),
          play: (buf) => playBuffer(ctx, buf, sound.voice),
          ready: () => ctx.state === "running",
          onStart: (line) => nova.caption(line),
          onEnd: () => nova.listening(),
        });
    show.current = { player, sound };
    // the greeting and the lines around Simo's task first (made at Arm already; else now, before anything else)
    player.prepare(TOUR_FIRST_LINES);
    // D-824 / D-835: the task is said in the live task's own project, with its agent (the box otherwise opens on the first project)
    const liveConvP = readConversation(liveId, (f) => ({ repo: f.conversation.repo ?? null, agent: f.conversation.agent ?? null }));
    const preparedAtP = readConversation(liveId, (f) => f.turns.at(-1)?.at ?? null, -1);
    let lastLive: StageFeed = idle;
    const readLive = async (): Promise<StageFeed | null> => {
      const f = await within(readFeed(liveId), FEED_WAIT_MS, null);
      if (f) lastLive = f;
      return f;
    };
    void Promise.all([readFeed(liveId), doneP, caughtP]).then(([f, pd, pc]) => {
      if (c.aborted) return;
      player.prepare(tourLinesAhead({ live: f ?? idle, own: null, done: verdictFacts(pd), caught: verdictFacts(pc) }));
    });
    /** a line in her voice — made ahead and played now; if its audio is not there, the live agent says it (her sound
     * opens for that one line, D-869). Never past the step's deadline: a line that cannot be said in time is left out
     * and logged */
    const speak = async (line: string): Promise<void> => {
      if (c.aborted || !line.trim()) return;
      if (expired(c.d, Date.now())) {
        shown("line:late");
        return;
      }
      let timer: number | undefined;
      const r = await Promise.race([player.play(line), new Promise<"late">((resolve) => {
        timer = window.setTimeout(() => resolve("late"), clipMs(c.d, LINE_MAX_MS, Date.now()));
      })]);
      window.clearTimeout(timer);
      if (r === "late") {
        player.stop();
        expired(c.d, Date.now());
        shown("line:cut");
      }
      if (r === "failed" && !c.aborted) {
        shown("line:live");
        const how = await say(c, line);
        if (how !== "done" && how !== "aborted") shown(`line:${how}`);
      }
    };
    const conv = await within(liveConvP, FEED_WAIT_MS, null);
    const startAt = tourStartPath(conv?.repo ?? null, conv?.agent ?? null);
    // Home waits under her greeting (the tour's first screen, D-870)
    router.push("/home");
    // D-869: her short greeting, Simo's answer, her reply — each the stage's own line, in its one voice. The live agent
    // only listens: her microphone is open just while the stage waits for Simo's words (never while a line plays, so
    // she does not hear her own voice), and whatever she answers by herself is not heard
    c.heard = null;
    c.d = deadlineIn(HELLO_BUDGET_MS, Date.now());
    await speak(TOUR_HELLO);
    if (c.aborted) return;
    c.heard = null;
    s0.mute(false);
    shown("mic:open");
    c.d = deadlineIn(GREETING_WAIT_MS, Date.now());
    await waitFor(c, () => c.heard !== null, deaf ? DEAF_REPLY_MS : GREETING_WAIT_MS);
    s0.mute(true);
    shown("mic:closed");
    if (c.aborted) return;
    c.d = deadlineIn(HELLO_BUDGET_MS, Date.now());
    await speak(TOUR_GO_AHEAD);
    if (c.aborted) return;
    c.touring = true;
    c.d = NO_DEADLINE();

    let path = where();
    let newChat: string | null = null;
    // a line already started for the next step (the interview's, said while the page moves on: no silence)
    let saidAhead: Promise<void> | null = null;
    const doneView = await within(doneP, FEED_WAIT_MS, null);
    const done = verdictFacts(doneView);
    const caughtView = await within(caughtP, FEED_WAIT_MS, null);
    const caught = verdictFacts(caughtView);
    // D-870: the live task's own result (read once it is sealed); ranHere — its agent was started in this show;
    // earlier — it was started before the show (said as such, never as started or finished now)
    let ownView: ProofView | null = null;
    let own: VerdictFacts | null = null;
    let ranHere = false;
    let earlier = false;
    // the result the walk-through shows, chosen once at its first step
    let walked: "live" | "done" | null | undefined;
    const dataNow = (o: Partial<TourData> = {}): TourData => ({ live: lastLive, own, done, caught, earlier, ...(walked !== undefined ? { walked } : {}), ...o });
    const readOwn = async (): Promise<void> => {
      for (let i = 0; i < OWN_READ_TRIES && !own && !c.aborted; i += 1) {
        ownView = await within(readProof(liveId, "done"), FEED_WAIT_MS, null);
        own = verdictFacts(ownView);
        if (!own) await nap(OWN_READ_GAP_MS);
      }
      // her lines about its numbers are made now, while she says that it is done
      if (own) player.prepare(tourLinesAhead(dataNow()));
      else shown("own:none");
    };
    const preparedAt = await within(preparedAtP, FEED_WAIT_MS, null);
    let clicks = 0;
    let cursorGen = 0;
    /** the cursor leaves a moment after its action (it is shown only for typing and pressing) */
    const cursorAway = () => {
      const gen = cursorGen;
      window.setTimeout(() => {
        if (!c.aborted && gen === cursorGen && ctl.current === c) setCursor(null);
      }, CURSOR_LINGER_MS);
    };
    /** the agent's real time on the screen from the start of its work (nothing is sped up) */
    const startClock = () => {
      if (clockTimer.current !== null || c.aborted) return;
      const since = Date.now();
      const tick = () => setClock(clockText(Date.now() - since));
      tick();
      shown("clock");
      clockTimer.current = window.setInterval(tick, 1000);
    };
    const go = async (to: string) => {
      if (to === path && where() === to) return;
      if (ctl.current === c) setMark(null);
      camera(IDENTITY);
      sound.whoosh();
      await nap(FADE_MS);
      if (c.aborted) return;
      router.push(to);
      path = to;
      if (!(await waitFor(c, () => where() === to, NAV_WAIT_MS, 60))) shown("nav:late");
      await nap(SETTLE_MS);
    };
    const repo = conv?.repo && UUID.test(conv.repo) ? conv.repo : null;
    const livePath = CID.test(liveId) ? `/?chat=${liveId}` : null;
    const pathOf = (step: TourStep): string | null => {
      switch (step.path) {
        case "home":
          return "/home";
        case "research":
          return "/research";
        case "projects":
          return repo ? `/harness?repo=${repo}` : "/harness";
        case "memory":
          return "/memory";
        case "settings":
          return "/settings";
        case "start":
          return startAt;
        case "new_chat":
          return newChat ? `/?chat=${newChat}` : null;
        case "live":
          return livePath;
        case "caught":
          return caught ? `/?chat=${caughtId}` : null;
        case "result":
          // the live task's own result on its own page; else the same task finished earlier; else where she is
          return (walked !== undefined ? walked : resultOf(dataNow())?.from) === "done" ? `/?chat=${doneId}` : livePath;
        case "here":
          return where();
        default:
          return null;
      }
    };
    /** the next screen is asked for while this one is shown: its data is warm when the tour gets there */
    const warmed = new Set<string>();
    const warm = (to: string | null) => {
      if (!to || warmed.has(to) || to === where()) return;
      warmed.add(to);
      router.prefetch(to);
      void fetch(to, { credentials: "same-origin" }).then((r) => r.text()).catch(() => undefined);
    };
    /** "{repo}" in a focus is the live task's project; without one, those alternatives drop out */
    const focusOf = (name: string): string | null => name.split("|").filter((x) => repo || !x.includes("{repo}")).map((x) => x.replaceAll("{repo}", repo ?? "")).join("|") || null;
    const started = async () => {
      const f = await readLive();
      return f !== null && jobStarted(f);
    };
    const badgeFor = (kind: "live" | "prepared" | null, at: string | null) => {
      if (ctl.current !== c) return;
      if (!kind) {
        setBadge(null);
        return;
      }
      const b = stageBadge({ kind, at, now: new Date() });
      setBadge({ kind: b.kind, text: t(b.key, b.vars) });
      shown(`badge:${b.kind}`);
    };
    let pointed: Element | null = null;
    /** the cursor glides to the control and stops on it (already there: nothing to wait for) */
    const point = async (el: Element | null) => {
      if (!el || c.aborted) return;
      if (el === pointed && Date.now() - camAt.current > CAMERA_GLIDE_MS) return;
      pointed = el;
      cursorGen += 1;
      // the camera's glide first: the box is where the hall sees it only when the page stands still
      const settle = camAt.current + CAMERA_GLIDE_MS - Date.now();
      if (settle > 0) await nap(settle);
      if (c.aborted) return;
      const r = el.getBoundingClientRect();
      setCursor((at) => at ?? { x: window.innerWidth - 120, y: window.innerHeight - 140 });
      await nap(30);
      setCursor({ x: r.left + Math.min(r.width * 0.5, 60), y: r.top + r.height * 0.55 });
      shown("cursor");
      await nap(CURSOR_GLIDE_MS);
    };
    /** the button as it is now (the feed may have drawn it again while she spoke), pointed at and clicked */
    const press = async (name: string | null): Promise<boolean> => {
      const b = name && !c.aborted ? target(name) : null;
      if (!(b instanceof HTMLButtonElement) || b.disabled) return false;
      await point(b);
      const now = name ? target(name) : null;
      if (c.aborted || !(now instanceof HTMLButtonElement) || now.disabled) return false;
      sound.click();
      clicks += 1;
      setClicks(clicks);
      shown("click");
      now.click();
      (document.activeElement as HTMLElement | null)?.blur();
      cursorAway();
      return true;
    };
    const typing = async (el: HTMLElement | null, text: string, ms: number) => {
      await point(el);
      const ok = await typeVisibly(el, text, ms, () => c.aborted, () => sound.tick());
      cursorAway();
      return ok;
    };
    interface Rec { id: string; path: string; mark: string | null; at: number; ms?: number }
    const cur: { rec: Rec | null } = { rec: null };
    /** the line is said while the outline moves over the step's other modules — quickly, one after another */
    const speakOver = async (line: string, hops: readonly string[], rec: Rec) => {
      const talking = speak(line);
      // the outline moves with her words: each module gets its share of the line's time (lib/stage-tour.ts hopMs)
      const each = hopMs(line, hops.length + 1);
      // …but once she has finished the line, a module is looked at only for a moment: no silence at the end of a step
      const look = async () => {
        const from = Date.now();
        await Promise.race([nap(each), talking]);
        const left = HOP_MS - (Date.now() - from);
        if (left > 0) await nap(left);
      };
      let on: Element | null = target(rec.mark ?? "");
      if (hops.length > 0) await look();
      for (const h of hops) {
        if (c.aborted || expired(c.d, Date.now())) break;
        // not on this screen, or the module already outlined: nothing to move to
        const next = target(h);
        if (!next || next === on) continue;
        const e = await focus(c, h);
        if (!e) continue;
        on = e;
        aimCamera(e);
        rec.mark = h;
        shown(`hop:${h.split("|")[0] ?? h}`);
        await look();
      }
      await talking;
    };

    // D-870: the live run, looked at twice (right after its start, and again after the walk-through): the states
    // already said ("end": how it stands without a result), and its seal, read once
    const saidFor = new Set<string>();
    let sealSeen = false;
    const sealed = async (): Promise<void> => {
      if (sealSeen) return;
      sealSeen = true;
      stopClock();
      shown("run:sealed");
      await readOwn();
    };
    const stepOf = async (step: TourStep): Promise<void> => {
      // the caught task is shown only while the live one still works: a fresh look at it before each of its steps
      if (step.action === "aside" && caught) await readLive();
      // the walk-through's result is chosen once, at its first step: the live task's own if it is sealed by now (a
      // fresh look at it), else the same task finished earlier
      if (step.action === "ready" && walked === undefined) {
        const f = jobStarted(lastLive) ? await readLive() : null;
        if (f && runEnd(f) === "sealed") await sealed();
        walked = resultOf(dataNow())?.from ?? null;
      }
      // back on the live run only when there is one to come back to (its result was not the one walked through, and
      // it did not already stop)
      if (step.action === "run_on" && (walked === "live" || !jobStarted(lastLive) || saidFor.has("end"))) {
        shown(`skip:${step.id}`);
        return;
      }
      // D-870: a step of the result with nothing to say (no result to show, nothing that failed) is left out before its
      // screen is opened; so is the caught task when there is none or the live one no longer works
      if ((step.action === "ready" || step.action === "verdict" || step.action === "approve" || step.action === "aside" || step.action === "live_verdict") && tourSay(step, dataNow()) === null) {
        shown(`skip:${step.id}`);
        return;
      }
      const to = pathOf(step);
      // a line started ahead for a screen that is not there is heard out first (never two lines at once)
      if (saidAhead && !(step.action === "wait_turn" && to !== null)) {
        await saidAhead;
        saidAhead = null;
      }
      if (to === null) {
        shown(`skip:${step.id}`);
        return;
      }
      await go(to);
      if (c.aborted) return;
      const at = TOUR.indexOf(step);
      const next = TOUR[at + 1];
      for (const n of [next, TOUR[at + 2]]) warm(n ? pathOf(n) : null);
      const live = step.path === "live" ? await readLive() : null;
      // another task's page (the one finished earlier): PREPARED with its time, and the live agent's clock is not shown over it
      const fromDone = step.path === "result" && walked === "done";
      // the hand-over stays on the screen she is on: its badge and clock are left as they are
      if (step.path !== "here") {
        setAway(fromDone || step.path === "caught");
        const mine = ranHere && !fromDone && (step.path === "live" || step.path === "result");
        badgeFor(badgeKindOf({ path: step.path, ranHere: mine }), step.path === "caught" ? (caughtView?.at ?? null) : fromDone ? (doneView?.at ?? null) : step.path === "result" ? (ownView?.at ?? preparedAt) : step.path === "live" ? preparedAt : null);
      }
      const names = step.focus.map(focusOf).filter((x): x is string => x !== null);
      const first = names[0] ?? null;
      const el = await focus(c, first);
      if (c.aborted) return;
      // a line about a module that is not on this screen is not said at nothing; steps that act still go on
      if (first && !el && (!step.action || step.action === "verdict" || step.action === "approve" || step.action === "aside" || step.action === "live_verdict")) {
        shown(`skip:${step.id}`);
        return;
      }
      const rec: Rec = { id: step.id, path: where(), mark: el ? first : null, at: Date.now() };
      cur.rec = rec;
      log?.steps.push(rec);
      if (el && aimCamera(el, step.path !== "new_chat")) shown("zoom");
      const data: TourData = dataNow(live ? { live } : {});
      const line = tourLine(step, data);

      if (step.action === "ask_task") {
        // D-835: she asks; the microphone opens only for Simo's answer; T (or no words in time) types the prepared task.
        // D-870: the task he is to say stands small in the corner from her question until his words are in
        if (ctl.current === c) setHint(true);
        await speak(TOUR_ASK);
        if (c.aborted) return;
        c.words = [];
        c.taskKey = false;
        c.asking = true;
        c.heard = null;
        s0.mute(false);
        shown("mic:open");
        const got = await waitFor(c, () => c.taskKey || c.words.length > 0, deaf ? 0 : ASK_WAIT_MS, 100);
        // he may say it in two breaths: a moment more for the rest
        if (got && !c.taskKey) await waitFor(c, () => c.taskKey || Date.now() - c.lastWord > TASK_MORE_MS, TASK_MORE_MAX_MS, 100);
        c.asking = false;
        s0.mute(true);
        shown("mic:closed");
        if (ctl.current === c) setHint(false);
        if (c.aborted) return;
        const said = c.taskKey ? "" : c.words.join(" ").replace(/\s+/g, " ").trim();
        const words = said.split(/\s+/).filter(Boolean).length >= 3 ? said.slice(0, TASK_MAX_CHARS) : "";
        const box = el?.querySelector<HTMLElement>("textarea") ?? null;
        if (words) {
          shown("task:voice");
          // D-869: "starting it" is the stage's line (the live agent's own answer is not heard)
          await Promise.all([typing(box, words, TYPE_PROMPT_MS), speak(TOUR_HEARD)]);
        } else {
          shown("task:typed");
          await Promise.all([speak(TOUR_TYPED), typing(box, TOUR_DEFAULT_PROMPT, TYPE_PROMPT_MS)]);
        }
        if (c.aborted) return;
        await press("send");
        if (next?.action === "wait_turn") saidAhead = speak(tourLine(next, data));
        await waitFor(c, () => /[?&]chat=c_/.test(window.location.search), SEND_WAIT_MS, 100);
        newChat = new URLSearchParams(window.location.search).get("chat");
        path = where();
        return;
      }
      if (step.action === "wait_turn") {
        await (saidAhead ?? speak(line));
        saidAhead = null;
        // the first real question, if it is already there: a look at it, never a wait for it
        if (!c.aborted && (await waitFor(c, () => target("questions") !== null, QUESTION_LOOK_MS, 150))) {
          const qe = await focus(c, "questions");
          if (qe) {
            aimCamera(qe);
            rec.mark = "questions";
            shown("questions");
            await nap(HOP_MS);
          }
        }
        return;
      }
      if (step.action === "launch") {
        if (live && jobStarted(live)) {
          // started before the show (a rehearsal's run, a Prepare that was skipped): said as it is, never started twice
          if (!ranHere) earlier = true;
          shown("start:earlier");
          await speak(tourLine(step, dataNow({ live })));
          return;
        }
        // D-870 (Simo): the approval of the start is a person's press, never the stage's — she outlines the button, asks
        // and waits for Simo's own press. D-843: when the second reader's note holds "Approve and start", the way on is
        // "Approve anyway" — the outline moves to it and she says that it is his call
        const startBtn = target(first ?? "oracle-start");
        const held = startBtn instanceof HTMLButtonElement && startBtn.disabled;
        const startName = held ? ANYWAY : (first ?? "oracle-start");
        if (held) {
          const a = await focus(c, ANYWAY);
          if (a) aimCamera(a);
          shown("start:held");
        }
        let byHand = false;
        const onClick = (e: MouseEvent) => {
          const b = target(startName);
          if (e.isTrusted && b && e.target instanceof Node && b.contains(e.target)) byHand = true;
        };
        document.addEventListener("click", onClick, true);
        await speak(tourLine(step, dataNow({ ...(live ? { live } : {}), held })));
        let ok = await waitFor(c, async () => byHand || (await started()), LAUNCH_WAIT_MS, 400);
        if (byHand) ok = (await waitFor(c, started, PERSON_START_WAIT_MS, 400)) || ok;
        document.removeEventListener("click", onClick, true);
        if (byHand && log) log.byPerson += 1;
        // the clock and the badge LIVE only once the job really runs (never from a press alone)
        const running = ok && jobStarted(lastLive);
        if (running) {
          ranHere = true;
          startClock();
          shown("start:person");
        } else shown("start:none");
        badgeFor(running ? "live" : "prepared", running ? null : preparedAt);
        // only now does she say that she starts: the job is there
        if (running && !c.aborted) await speak(TOUR_STARTED);
        return;
      }
      if (step.action === "run") {
        // D-870: the agent has really started. One line for where it is now (the screen's own state) — and on: its
        // screen is not watched in silence (the caught task and the earlier result are shown meanwhile)
        const end = runEnd(live ?? lastLive);
        if (end === "running") {
          warm(caught ? `/?chat=${caughtId}` : CID.test(doneId) && doneId !== liveId ? `/?chat=${doneId}` : null);
          const status = lastLive.job?.status ?? "";
          const s1 = runSay(status);
          saidFor.add(status);
          if (s1) {
            shown(`run:${status}`);
            await speak(sayText(s1));
          }
          return;
        }
        if (end === "sealed") {
          // started and finished before the show: its own result is the one walked through
          await sealed();
          return;
        }
        // not started (or it stopped at once): said as it is, on its own screen
        saidFor.add("end");
        shown(`run:${end}`);
        const s2 = runEndSay(end);
        if (s2) await speak(sayText(s2));
        return;
      }
      if (step.action === "run_on") {
        // D-870: back on the live run. Sealed: she says so (its verdict is the next step). Else one line at each state
        // it has reached since (and one more for a state that lasts), never more than RUN_QUIET_MS of silence and RUN_BACK_MS in all (Simo's clicker ends
        // it at once) — then how it stands, and she hands over: the live result is a bonus, not a wait
        let end = runEnd(live ?? lastLive);
        if (end === "running") {
          const until = Date.now() + RUN_BACK_MS;
          let spoke = Date.now();
          c.skip = false;
          c.waiting = true;
          while (!c.aborted && end === "running" && !c.skip && Date.now() < Math.min(until, spoke + RUN_QUIET_MS)) {
            const status = lastLive.job?.status ?? "";
            // the state's line; a state that lasts: its one more line, before the silence runs out
            const more = saidFor.has(status) && !saidFor.has(`${status}+`) && Date.now() - spoke >= RUN_MORE_MS;
            const s1 = !saidFor.has(status) ? runSay(status) : more ? runMoreSay(status) : null;
            saidFor.add(more ? `${status}+` : status);
            if (s1) {
              // the outline follows what the screen shows now (the parts appear once the work is split)
              const e = await focus(c, first);
              if (e) {
                aimCamera(e);
                rec.mark = first;
              }
              shown(`run:${status}${more ? "+" : ""}`);
              await speak(sayText(s1));
              spoke = Date.now();
            } else await nap(RUN_POLL_MS);
            const f = await readLive();
            if (f) end = runEnd(f);
          }
          c.waiting = false;
        }
        if (c.aborted) return;
        if (end === "sealed") {
          await sealed();
          const e = await focus(c, first);
          if (e) {
            aimCamera(e);
            rec.mark = first;
          }
          await speak(TOUR_LIVE_READY);
          return;
        }
        saidFor.add("end");
        shown(c.skip ? "run:skipped" : `run:${end === "running" ? "late" : end}`);
        const s2 = runEndSay(end);
        if (s2) await speak(sayText(s2));
        return;
      }
      if (step.action === "approve") {
        // D-870: the merge is a person's. The bar is outlined and named; the stage never presses it. On the live
        // task's own result she asks Simo and waits a moment for his press (the clicker moves her on at once); on the
        // earlier task nothing is asked and nothing is waited for
        if (walked !== "live") {
          await speakOver(line, names.slice(1), rec);
          shown("approve:shown");
          return;
        }
        let byHand = false;
        const onClick = (e: MouseEvent) => {
          const bar = first ? target(first) : null;
          if (e.isTrusted && bar && e.target instanceof Element && bar.contains(e.target) && e.target.closest("button")) byHand = true;
        };
        document.addEventListener("click", onClick, true);
        await speak(line);
        c.skip = false;
        c.waiting = true;
        await waitFor(c, () => byHand || c.skip, APPROVE_WAIT_MS, 150);
        c.waiting = false;
        document.removeEventListener("click", onClick, true);
        if (byHand) {
          if (log) log.byPerson += 1;
          shown("approve:person");
          await nap(APPROVE_LOOK_MS);
        } else shown("approve:none");
        return;
      }
      await speakOver(line, names.slice(1), rec);
      if (step.action === "end" && log) log.spokenEnd = Date.now();
    };

    for (const step of TOUR) {
      if (c.aborted) break;
      const t0 = Date.now();
      c.d = deadlineIn(tourBudgetMs(step), t0);
      await stepOf(step);
      if (c.aborted) break;
      // D-868: a step that ran out of its time is left as it is and logged; the tour goes on
      if (expired(c.d, Date.now())) shown(`budget:${step.id}`);
      if (cur.rec?.id === step.id) cur.rec.ms = Date.now() - t0;
    }
    c.d = NO_DEADLINE();
    if (c.aborted) return;
    // the tour is over: the outline fades out and the app stays as it is until Esc. D-869: Nova stays connected but
    // silent and with her microphone off — in the hall Simo goes on talking, and she must not answer him or the room
    setMark(null);
    camera(IDENTITY);
    setCursor(null);
    setBadge(null);
    setAway(false);
    setHint(false);
    stopClock();
    await sleep(FADE_MS);
    if (c.aborted) return;
    c.touring = false;
    if (log) log.done = true;
    setRunning(false);
    setArmed("off");
    woken.current = false;
  }, [aimCamera, camera, end, focus, nova, presenting, relay, router, say, stopClock, t, target, waitFor]);

  const wake = useCallback(() => {
    if (woken.current) return;
    woken.current = true;
    stopMic();
    setOpen(false);
    void run(load());
  }, [run]);

  // keys: armed → the clicker (→ / PageDown / space) wakes; on stage Esc ends Nova
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const next = e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ";
      if (onAir || running) {
        if (e.key === "Escape") end();
        // D-835: the voice did not bring the task — T types the prepared one (only while she waits for it)
        else if ((e.key === "t" || e.key === "T") && !e.metaKey && !e.ctrlKey && !e.altKey && ctl.current.asking) {
          e.preventDefault();
          ctl.current.taskKey = true;
        } else if (next && ctl.current.waiting) {
          // D-870: while she waits for the agent (or for Simo's press), the clicker moves her on
          e.preventDefault();
          ctl.current.skip = true;
        }
        return;
      }
      if (armed !== "off" && next) {
        e.preventDefault();
        wake();
      }
    };
    const onWake = () => {
      if (armed !== "off") wake();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("harnova:stage-wake", onWake);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("harnova:stage-wake", onWake);
    };
  }, [armed, end, onAir, running, wake]);

  /** D-822: Arm connects her ahead — silent, microphone off; dropped after ARM_LIVE_MS (her minutes cost), the clap then connects as before */
  const connectAhead = () => {
    if (ahead.current || woken.current) return;
    const token = {};
    liveToken.current = token;
    const p = nova.start(relay(token), STAGE_PROMPT, { silent: true }).then((x) => {
      x?.mute(true);
      x?.volume(0);
      return x;
    });
    // D-869: the greeting and the lines around Simo's task are made now, minutes before the clap
    if (!fakeNovaWanted(window.location.search, safeSession())) void LINES.warm(TOUR_FIRST_LINES);
    const timer = window.setTimeout(() => dropAhead(true), ARM_LIVE_MS);
    ahead.current = { p, token, timer };
  };

  const arm = async () => {
    woken.current = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const ctx = new AudioContext();
      const url = URL.createObjectURL(new Blob([METER], { type: "text/javascript" }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(ctx, "stage-meter");
      ctx.createMediaStreamSource(stream).connect(node);
      let state: ClapState = CLAP_START;
      let n = 0;
      node.port.onmessage = (ev: MessageEvent<[number, number]>) => {
        n += 1;
        const r = clapStep(state, { t: n * FRAME_MS, peak: ev.data[0], rms: ev.data[1] });
        state = r.state;
        if (r.fired) wake();
      };
      mic.current = {
        stop: () => {
          node.port.onmessage = null;
          stream.getTracks().forEach((x) => x.stop());
          void ctx.close();
        },
      };
      setArmed("mic");
      connectAhead();
    } catch {
      setArmed("keys");
      connectAhead();
    }
  };

  // D-816: Arm prepares first (a fresh copy of the demo task when the last one was used), then listens
  const armReady = async (): Promise<void> => {
    // D-821: the audio context of her lines opens inside the person's gesture (a clap is not one)
    audioContext();
    await prepare();
    await arm();
  };
  const autoArmed = useRef(false);
  useEffect(() => {
    if (autoArmed.current || !load().autoArm) return;
    autoArmed.current = true;
    void armReady();
  }, []);

  const disarm = () => {
    stopMic();
    dropAhead(true);
    setArmed("off");
  };

  useEffect(() => () => {
    stopMic();
    dropAhead(true);
  }, [dropAhead]);
  // while armed and connected ahead: she is told someone is there, so she never speaks first
  useEffect(() => {
    if (armed === "off") return;
    const id = window.setInterval(() => void ahead.current?.p.then((x) => x?.activity()), 3000);
    return () => window.clearInterval(id);
  }, [armed]);

  // D-819 / D-820: the module she talks about is outlined; the rest of the page is blurred and dimmed (components/stage-spot)
  if (running) {
    return (
      <>
        <StageSpot mark={mark} find={target} />
        <StageCursor at={cursor} clicks={clicks} />
        <StageBadge badge={badge} />
        {clock && !away ? <StageClock label={t("stage.agentWorking")} time={clock} /> : null}
        <p className="pointer-events-none fixed bottom-2 left-3 z-50 text-[11px] text-faint">
          {hint ? t("stage.sayTask", { task: TOUR_DEFAULT_PROMPT }) : t("stage.running")}
          {fake && <span className="text-warn"> · {t("stage.fakeNova")}</span>}
          {stuck && <span className="text-warn"> · {t(`voice.err.stuck.${stuck}`)}</span>}
          {failed && !stuck && <span className="text-warn"> · {t("stage.novaFailed")}</span>}
        </p>
      </>
    );
  }
  if (!open) {
    return (
      <>
        {armed !== "off" && <button type="button" aria-label={t(armed === "mic" ? "stage.armed" : "stage.armedNoMic")} title={t(armed === "mic" ? "stage.armed" : "stage.armedNoMic")} onClick={() => setOpen(true)} className="fixed bottom-3 left-3 z-50 size-2.5 rounded-full bg-accent opacity-60" />}
      </>
    );
  }
  const field = (k: "template" | "live" | "done" | "caught") => (
    <div className="space-y-1">
      <label className={label} htmlFor={`stage-${k}`}>{t(k === "template" ? "stage.template" : k === "live" ? "stage.live" : k === "caught" ? "stage.caught" : "stage.done")}</label>
      <div className="flex gap-2">
        <input id={`stage-${k}`} className={input} value={s[k]} onChange={(e) => update({ [k]: e.target.value } as Partial<Settings>)} spellCheck={false} />
        <button type="button" className={btn.ghost} onClick={() => update({ [k]: openChat() } as Partial<Settings>)}>{t("stage.useOpen")}</button>
      </div>
    </div>
  );
  return (
    <>
    <section aria-label={t("stage.title")} className="fixed bottom-20 left-4 z-50 w-[min(34rem,calc(100vw-2rem))] space-y-3 rounded-[12px] border border-line-strong bg-panel p-5 text-sm shadow-xl">
      <h2 className="text-base font-semibold">{t("stage.title")}</h2>
      <p className="text-xs text-mute">{t("stage.hint")}</p>
      <p className="text-xs text-mute">{t("stage.keys")}</p>
      {field("template")}
      {field("live")}
      {field("done")}
      {field("caught")}
      <div className="space-y-1">
        <label className={label} htmlFor="stage-task">{t("stage.task")}</label>
        <input id="stage-task" className={input} value={s.task} onChange={(e) => update({ task: e.target.value })} />
      </div>
      <div className="space-y-1">
        <label className={label} htmlFor="stage-project">{t("stage.project")}</label>
        <input id="stage-project" className={input} value={s.project} onChange={(e) => update({ project: e.target.value })} />
      </div>
      {/* D-870: Simo's reminder — the task he says aloud when she asks for it (T types the same one) */}
      <p className="text-xs text-mute">{t("stage.sayTaskLabel")}: <span className="text-ink">{TOUR_DEFAULT_PROMPT}</span></p>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={s.autoArm} onChange={(e) => update({ autoArm: e.target.checked })} />
        {t("stage.autoArm")}
      </label>
      {fakeWanted && <p className="text-xs text-warn">{t("stage.fakeNova")}</p>}
      {(failed || stuck) && <p className="text-xs text-warn">{stuck ? t(`voice.err.stuck.${stuck}`) : t("stage.novaFailed")}</p>}
      {notes.length > 0 && <ul className="space-y-0.5 text-xs text-mute">{notes.map((k) => <li key={k}>{t(k)}</li>)}</ul>}
      {problems && (problems.length === 0 ? <p className="text-ok">{t("stage.ready")}</p> : <ul className="list-disc space-y-0.5 pl-5 text-warn">{problems.map((k) => <li key={k}>{t(k)}</li>)}</ul>)}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn.secondary} disabled={filling} onClick={() => void prepare()}>{t(filling ? "stage.filling" : "stage.fill")}</button>
        <button type="button" className={btn.secondary} onClick={() => void check()}>{t("stage.check")}</button>
        {armed === "off" ? <button type="button" className={btn.primary} onClick={() => void armReady()}>{t("stage.arm")}</button> : <button type="button" className={btn.secondary} onClick={disarm}>{t("stage.disarm")}</button>}
        {armed !== "off" && <button type="button" className={btn.secondary} onClick={() => (audioContext(), wake())}>{t("stage.wake")}</button>}
        <button type="button" className={btn.ghost} onClick={() => setOpen(false)}>{t("stage.close")}</button>
      </div>
      {armed !== "off" && <p className="text-xs text-accent">{t(armed === "mic" ? "stage.armed" : "stage.armedNoMic")}</p>}
    </section>
    </>
  );
}
