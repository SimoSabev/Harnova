"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { NOVA_STAGE_CONTEXT_BG, NOVA_STAGE_FIRST_MESSAGE_BG, STAGE_GO_AHEAD_BG, TOUR_ASK_TASK, TOUR_DEFAULT_PROMPT, TOUR_HEARD_REPLY, TOUR_INTERVIEW_ON, TOUR_LAUNCH_BY_STAGE, TOUR_LAUNCH_HELD, TOUR_QUESTION, TOUR_SLATE, TOUR_STEPS, TOUR_TYPED, jobSealed, jobStarted, proofLines, proofLinesAll, stageCue, tourLine, tourLinesAhead } from "@mandat/contract";
import type { StageFeed, StageProofKind, TourStep } from "@mandat/contract";
import { useT } from "../i18n/client";
import type { Key } from "../i18n/t";
import { desktopBridge } from "../lib/client/desktop";
import { CLAP_START, clapStep } from "../lib/stage-clap";
import type { ClapState } from "../lib/stage-clap";
import { fillNotes, keepDone, needsCopy, stageFeedOf, stagePreflight, tourStartPath } from "../lib/stage";
import { postJson } from "../lib/client/api";
import { typeVisibly } from "../lib/voice-dom";
import { LONG_QUIET_MS, VOICE_IDLE, QUIET_MS, lineState, markOf, quietFor, voiceStep } from "../lib/stage-say";
import type { LineMark, LineState, VoiceTrack } from "../lib/stage-say";
import { scrollBlock, settled } from "../lib/stage-spot";
import type { Box } from "../lib/stage-spot";
import { fakeNovaWanted, safeSession, stageTestLog } from "../lib/stage-fake-nova";
import { StageSpot } from "./stage-spot";
import { StageBadge, StageCard, StageClock, StageCursor, StageKicker } from "./stage-show";
import type { StageCardData } from "./stage-show";
import { StageProof } from "./stage-proof";
import { PROOF_STEP_MS, proofFacts, proofView } from "../lib/stage-proof";
import type { ProofJob, ProofTask, ProofView } from "../lib/stage-proof";
import { badgeKindOf, stageBadge } from "../lib/stage-badge";
import { browserSynth, browserVoiceSession } from "../lib/stage-browser-voice";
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
export interface StageHooks { onMode(m: "speaking" | "listening"): void; onHeard(text: string): void; onEnd(): void; onStuck?(step: NovaStep): void }
/** D-820: activity — the person is there (no re-engage in a silence); fake — the silent test Nova (?nova=fake) */
export interface StageSession { say(cue: string): void; mute(on: boolean): void; activity(): void; end(): Promise<void>; fake?: boolean }
/** D-821: listening — her ribbon back to listening after a line the stage played in her voice */
/** D-822: silent — connect her ahead (Arm) without her first message; the clap then goes straight to the greeting */
export interface NovaStageApi { start(h: StageHooks, context?: string, opts?: { silent?: boolean }): Promise<StageSession | null>; caption(text: string): void; idle(): void; listening(): void }

// D-816: template — the demo task each run copies (its spec and oracle); done is optional (one task on stage); autoArm —
// the stage prepares and arms itself when Harnova opens, so a clap is all that is left
// D-819: autoStart — the stage presses "Approve and start" on the prepared demo task itself (Simo armed it for that)
// D-821: music — the bed under the tour (made in the app; ducks under her voice)
// D-836: caught — the task the final check caught (FAILED while its agent said "passed"), shown as the climax; optional
interface Settings { live: string; done: string; caught: string; task: string; project: string; wait: number; template: string; autoArm: boolean; autoStart: boolean; music: boolean }
const EMPTY: Settings = { live: "", done: "", caught: "", task: "", project: "", wait: 60, template: "", autoArm: false, autoStart: true, music: true };
const GREETING_WAIT_MS = 15_000;
const FIRST_WAIT_MS = 8000;
const REPLY_WAIT_MS = 5000;
const NAV_WAIT_MS = 8000;
const SETTLE_MS = 350;
const FADE_MS = 280;
const FOCUS_WAIT_MS = 3000;
const SCROLL_WAIT_MS = 1500;
/** D-820: before a cue, at most this long for her to fall silent (a line of her own is never cut) */
const IDLE_WAIT_MS = 20_000;
/** D-835: the interview's first question, if it comes in about 8 s from the send; after her line, at most this much quiet */
const QUESTION_WAIT_MS = 8000;
/** D-843: "Approve anyway" next to a held "Approve and start" (C's marker, else the button right before it) */
const ANYWAY = "oracle-anyway|css:button:has(+ button[data-stage='oracle-start']:disabled)";
const QUESTION_TAIL_MS = 2500;
/** D-835: Simo tells her the task: the microphone is open this long for it; a second breath may follow */
const ASK_WAIT_MS = 9000;
const TASK_MORE_MS = 1200;
const TASK_MORE_MAX_MS = 4000;
const TASK_MAX_CHARS = 400;
/** D-835: Simo presses "Approve and start"; after this the stage presses (if allowed) */
const LAUNCH_WAIT_MS = 10_000;
/** after his press, a moment for the job to show (the tour goes on either way; the badge says LIVE only once it runs) */
const PERSON_START_WAIT_MS = 2000;
/** D-838: the browser's voice hears nothing — the stage goes on after its greeting */
const BROWSER_REPLY_MS = 1500;
/** after the stage's own press, a moment for the job to show — then on (never a long silence) */
const AUTO_START_WAIT_MS = 3000;
const TYPE_PROMPT_MS = 1800;
const ACTIVITY_EVERY_MS = 4000;
const ACTIVITY_QUIET_MS = 1500;
const ACTIVITY_AFTER_LINE_MS = 3000;
/** D-822: how long Nova stays connected ahead after Arm without a clap */
const ARM_LIVE_MS = 10 * 60_000;
// D-821: the show's timing
const IDEA_HOLD_MS = 450;
const SLATE_HOLD_MS = 1500;
const CURSOR_GLIDE_MS = 700;
const CURSOR_LINGER_MS = 900;
const KICK_LEAD_MS = 600;
const CAMERA_GLIDE_MS = 780;
const VERDICT_HUSH_MS = 800;
/** D-836: before the proof's stamp; after a failure, silence before she says it */
const PROOF_HUSH_MS = 400;
const PROOF_STAMP_MS = 700;
const FAILED_SILENCE_MS = 2000;
const clockText = (ms: number): string => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/** D-820: one run of the tour — its voice track, Simo's answer, whether a line is out and how the last one ended */
/** D-835: asking — the microphone is open for Simo's task: what he says goes to words; taskKey — T pressed (type the prepared task) */
interface Run { aborted: boolean; track: VoiceTrack; heard: LineMark | null; pending: boolean; lastDone: boolean; lineEnd: number; touring: boolean; asking: boolean; words: string[]; lastWord: number; taskKey: boolean }
const newRun = (): Run => ({ aborted: false, track: VOICE_IDLE, heard: null, pending: false, lastDone: false, lineEnd: 0, touring: false, asking: false, words: [], lastWord: 0, taskKey: false });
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
    ? await fetch(`/api/tasks/${tid}`, { credentials: "same-origin", cache: "no-store" }).then((r) => (r.ok ? (r.json() as Promise<{ task?: ProofTask }>) : null)).then((x) => x?.task ?? null).catch(() => null)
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
      if (needsCopy(next.live.trim() ? await readFeed(next.live.trim()) : null)) {
        if (r?.live) next.live = r.live;
        else if (next.template.trim()) {
          const c = await postJson("/api/stage/copy", { id: next.template.trim() }).catch(() => null);
          if (c && c.status === 201 && typeof c.body.id === "string") next.live = c.body.id;
          else out.push("stage.fill.copyFailed");
        }
      }
      if (next.done.trim() && !keepDone(await readFeed(next.done.trim()))) next.done = "";
      if (!next.done.trim() && r?.done) next.done = r.done;
      // a new live task brings its own words (the template's goal); words typed for the same task stay
      if (r?.task && (next.live !== cur.live || !next.task.trim())) next.task = r.task;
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
  // is gone at the end and on Esc. With autoStart the app presses "Approve and start" on the prepared demo task itself.
  const session = useRef<StageSession | null>(null);
  // D-820: one control object per run — a late answer of an old run (its start, its session's end) never touches a new one
  const ctl = useRef<Run>(newRun());
  const [mark, setMarkNow] = useState<string | null>(null);
  const setMark = setMarkNow;
  const [onAir, setOnAir] = useState(false);
  const [fake, setFake] = useState(false);
  // D-821: the show over the app — the cursor, the big word, the hook and slate cards, the agent's real time
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [clicks, setClicks] = useState(0);
  const [kicker, setKicker] = useState<{ word: string; n: number } | null>(null);
  const [card, setCard] = useState<StageCardData | null>(null);
  // D-836: the Proof view (its checks lit so far, the stamp); D-837: the LIVE / PREPARED badge
  const [proof, setProof] = useState<{ view: ProofView; shown: number; stamp: boolean } | null>(null);
  const [badge, setBadge] = useState<{ kind: "live" | "prepared"; text: string } | null>(null);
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
  // the slate hides Nova's caption (the brand and its one line alone)
  useEffect(() => {
    if (card?.kind !== "slate") return;
    document.body.dataset.stageSlate = "";
    return () => {
      delete document.body.dataset.stageSlate;
    };
  }, [card]);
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
      c.track = voiceStep(c.track, m, Date.now());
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
    setKicker(null);
    setCard(null);
    setProof(null);
    setBadge(null);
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
    for (const one of name.split("|")) {
      const el = one.startsWith("css:") ? document.querySelector<HTMLElement>(one.slice(4)) : Array.from(document.querySelectorAll<HTMLElement>(`[data-stage="${one}"]`)).at(-1) ?? null;
      if (el) return el;
    }
    return null;
  }, []);

  const waitFor = useCallback(async (c: Run, cond: () => boolean | Promise<boolean>, ms: number, every = 150): Promise<boolean> => {
    const until = Date.now() + ms;
    while (!c.aborted && Date.now() < until) {
      if (await cond()) return true;
      await sleep(every);
    }
    return false;
  }, []);

  /** she says the line in her own voice: handed over only while she is silent; done when she has really finished it.
   * After a line she finished, a short pause is enough; after one she did not start in time, never ended, or her own
   * words, a long one (a late start or a dry buffer is never talked over). */
  const say = useCallback(async (c: Run, line: string): Promise<LineState | "aborted"> => {
    const s0 = session.current;
    if (c.aborted || !s0 || !line.trim()) return "aborted";
    const gap = c.lastDone ? QUIET_MS : LONG_QUIET_MS;
    c.pending = true;
    const quiet = await waitFor(c, () => quietFor(c.track, Date.now()) >= gap, IDLE_WAIT_MS, 60);
    // still talking after the limit (her own long answer): the line is left out rather than said over her
    if (c.aborted || (!quiet && c.track.mode === "speaking")) {
      c.pending = false;
      c.lastDone = false;
      return "aborted";
    }
    const m = markOf(c.track, Date.now());
    s0.say(stageCue(line));
    let st: LineState = "wait";
    while (!c.aborted && (st = lineState(c.track, m, line, Date.now())) === "wait") await sleep(60);
    c.pending = false;
    c.lastDone = st === "done";
    c.lineEnd = Date.now();
    return c.aborted ? "aborted" : st;
  }, [waitFor]);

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

  // while the tour runs her microphone is muted: the stage tells ElevenLabs the person is there, so she does not
  // re-engage with "are you there?" in a silence (turn_timeout, D-820) — only in a long wait, never around a line
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      const c = ctl.current;
      const now = Date.now();
      if (c.touring && !c.pending && now - c.lineEnd > ACTIVITY_AFTER_LINE_MS && quietFor(c.track, now) >= ACTIVITY_QUIET_MS) session.current?.activity();
    }, ACTIVITY_EVERY_MS);
    return () => window.clearInterval(id);
  }, [running]);

  const run = useCallback(async (st: Settings) => {
    ctl.current.aborted = true;
    const c = newRun();
    ctl.current = c;
    // nothing of a run before (a finished one leaves its slate and its sound)
    show.current?.player.stop();
    show.current?.sound.close();
    show.current = null;
    setCursor(null);
    setKicker(null);
    setClicks(0);
    setCard(null);
    setProof(null);
    setBadge(null);
    stopClock();
    setRunning(true);
    setStuck(null);
    setFailed(false);
    setMark(null);
    presenting(true);
    const wokeAt = Date.now();
    // D-822: the session made at Arm (silent, already connected) — the clap goes straight to the greeting; else a new one
    const pre = ahead.current;
    ahead.current = null;
    if (pre) window.clearTimeout(pre.timer);
    let s0: StageSession | null = pre ? await pre.p : null;
    let silentStart = s0 !== null;
    if (!s0) {
      const token = {};
      liveToken.current = token;
      s0 = await nova.start(relay(token), NOVA_STAGE_CONTEXT_BG);
      silentStart = false;
      // D-838: her voice is dead — the browser's Bulgarian voice says the tour (no microphone: the task comes from T)
      if (!s0 && !c.aborted && ctl.current === c) {
        const b = browserSynth();
        if (b) {
          const hooks = relay(token);
          s0 = browserVoiceSession({ onMode: hooks.onMode, onEnd: hooks.onEnd }, b);
          silentStart = true;
        }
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
    const browserVoice = "browser" in s0;
    void desktopBridge()?.call("stageFront", {});
    session.current = s0;
    setOnAir(true);
    setFake(s0.fake === true);
    const log = stageTestLog();
    if (log) log.wokeAt = wokeAt;
    const shown = (what: string) => log?.shows.push(what);
    const liveId = st.live.trim();
    const caughtId = st.caught.trim();
    const doneId = st.done.trim();
    // D-836: the proof of the caught task and of the finished one, read once (a missing one: its step is skipped)
    const proofsP = Promise.all([
      CID.test(caughtId) && caughtId !== liveId ? readProof(caughtId, "caught") : Promise.resolve(null),
      CID.test(doneId) && doneId !== liveId ? readProof(doneId, "done") : Promise.resolve(null),
    ]);
    // D-821: her lines in her own voice, made while she greets Simo; the music and the effects on one audio context
    const ctx = audioContext();
    const sound = stageSound(ctx);
    const player: LinePlayer = s0.fake && log
      ? fakePlayer(log.fake, { caption: (text) => nova.caption(text) })
      : voicePlayer({
          fetchAudio: async (line) => {
            const r = await postJson("/api/voice/say", { text: line }).catch(() => null);
            return r && r.status === 200 && typeof r.body.audio === "string" ? r.body.audio : null;
          },
          decode: (b) => decodeMp3(ctx, b),
          play: (buf) => playBuffer(ctx, buf, sound.voice),
          ready: () => ctx.state === "running",
          onStart: (line) => {
            nova.caption(line);
            sound.duck(true);
          },
          onEnd: () => {
            nova.listening();
            sound.duck(false);
          },
        });
    show.current = { player, sound };
    // D-824 / D-835: the task is said in the live task's own project, with its agent (the box otherwise opens on the first project)
    const liveConvP = readConversation(liveId, (f) => ({ repo: f.conversation.repo ?? null, agent: f.conversation.agent ?? null }));
    const preparedAtP = readConversation(liveId, (f) => f.turns.at(-1)?.at ?? null, -1);
    void Promise.all([readFeed(liveId), proofsP]).then(([f, [pc, pd]]) => {
      if (c.aborted) return;
      const ahead = { task: st.task, project: st.project, live: f ?? { criteria: 0, tests: 0, job: null }, done: { criteria: 0, tests: 0, job: null } };
      const now = new Date();
      player.prepare(tourLinesAhead(ahead, [pc, pd].flatMap((p) => (p ? proofLinesAll(proofFacts(p), now) : []))));
    });
    /** a line in her voice — made ahead and played now; if it could not be made, the live agent says it */
    const speak = async (line: string): Promise<void> => {
      if (c.aborted || !line.trim()) return;
      // never over the live agent (her own reply, a late or long line she was handed)
      if (!c.lastDone || c.track.mode === "speaking") await waitFor(c, () => quietFor(c.track, Date.now()) >= LONG_QUIET_MS, IDLE_WAIT_MS, 60);
      if (c.aborted) return;
      c.pending = true;
      const r = await player.play(line);
      c.pending = false;
      c.lineEnd = Date.now();
      if (r === "failed" && !c.aborted) await say(c, line);
      else c.lastDone = true;
    };
    const conv = await liveConvP;
    const startAt = tourStartPath(conv?.repo ?? null, conv?.agent ?? null);
    // the new-task box waits under the cards (the tour no longer visits Home)
    router.push(startAt);
    // 1–2: the stage greeting, Simo's answer, her reply (by herself; the cue only if she is silent); then her
    // microphone is muted so the hall cannot cut her off
    if (silentStart) s0.mute(false);
    else await waitFor(c, () => c.track.starts > 0 && quietFor(c.track, Date.now()) >= QUIET_MS, FIRST_WAIT_MS, 60);
    c.lastDone = true;
    c.heard = null;
    await say(c, NOVA_STAGE_FIRST_MESSAGE_BG);
    await waitFor(c, () => c.heard !== null, browserVoice ? BROWSER_REPLY_MS : GREETING_WAIT_MS);
    const heard = c.heard as LineMark | null;
    if (heard && (await waitFor(c, () => c.track.starts > heard.starts, REPLY_WAIT_MS, 60))) {
      await waitFor(c, () => lineState(c.track, heard, STAGE_GO_AHEAD_BG, Date.now()) !== "wait", 30_000, 60);
      c.lastDone = false;
    } else {
      await say(c, STAGE_GO_AHEAD_BG);
    }
    if (c.aborted) return;
    s0.mute(true);
    c.touring = true;
    // the agent is quiet from here on: wait until her reply has really ended before the first line in her voice
    await waitFor(c, () => quietFor(c.track, Date.now()) >= LONG_QUIET_MS, IDLE_WAIT_MS, 60);
    if (st.music) sound.musicStart();

    let path = where();
    let newChat: string | null = null;
    // a line already started for the next step (the interview's, said while the page moves on: no silence)
    let saidAhead: Promise<void> | null = null;
    const [caught, done] = await proofsP;
    const preparedAt = await preparedAtP;
    let kicks = 0;
    let clicks = 0;
    let cursorGen = 0;
    const ideas = TOUR_STEPS.filter((x) => x.path === "card").length;
    let idea = 0;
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
      await sleep(FADE_MS);
      if (c.aborted) return;
      router.push(to);
      path = to;
      await waitFor(c, () => where() === to, NAV_WAIT_MS, 60);
      await sleep(SETTLE_MS);
    };
    const repo = conv?.repo && UUID.test(conv.repo) ? conv.repo : null;
    const pathOf = (step: TourStep): string | null => {
      switch (step.path) {
        case "live":
          return CID.test(liveId) ? `/?chat=${liveId}` : null;
        case "new_chat":
          return newChat ? `/?chat=${newChat}` : null;
        case "start":
          return startAt;
        case "project":
          return repo ? `/harness?repo=${repo}` : "/harness";
        default:
          return null;
      }
    };
    /** "{repo}" in a focus is the live task's project; without one, those alternatives drop out */
    const focusOf = (name: string | null): string | null => (name ? name.split("|").filter((x) => repo || !x.includes("{repo}")).map((x) => x.replaceAll("{repo}", repo ?? "")).join("|") || null : null);
    const started = async () => {
      const f = await readFeed(liveId);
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
      if (settle > 0) await sleep(settle);
      if (c.aborted) return;
      const r = el.getBoundingClientRect();
      setCursor((at) => at ?? { x: window.innerWidth - 120, y: window.innerHeight - 140 });
      await sleep(30);
      setCursor({ x: r.left + Math.min(r.width * 0.5, 60), y: r.top + r.height * 0.55 });
      shown("cursor");
      await sleep(CURSOR_GLIDE_MS);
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
    const kick = async (word: string) => {
      kicks += 1;
      setKicker({ word, n: kicks });
      shown(`kicker:${word}`);
      await sleep(KICK_LEAD_MS);
    };
    /** D-836: the proof — what the agent says, then Harnova's checks lit one by one, then the stamp; Nova's lines with it */
    const proofOf = async (v: ProofView, step: TourStep) => {
      const lines = proofLines(proofFacts(v), new Date());
      setMark(null);
      camera(IDENTITY);
      if (step.kicker) await kick(step.kicker);
      if (c.aborted) return;
      setProof({ view: v, shown: 0, stamp: false });
      badgeFor("prepared", v.at);
      shown(`proof:${v.kind}`);
      await speak(lines.intro);
      await speak(lines.agent);
      // the checks light one by one while she says what Harnova does
      const lighting = (async () => {
        for (let i = 1; i <= v.rows.length && !c.aborted; i++) {
          setProof((p) => (p ? { ...p, shown: i } : p));
          const row = v.rows[i - 1];
          shown(`light:${row?.id ?? ""}:${row?.status ?? ""}`);
          if (row && row.status !== "pass") sound.hit();
          else sound.tick();
          await sleep(PROOF_STEP_MS);
        }
      })();
      await Promise.all([lighting, (async () => {
        await speak(lines.harness);
        await speak(lines.watch);
      })()]);
      if (c.aborted) return;
      // the stamp lands in a moment of quiet; after a failure, two seconds of silence before she says it
      await sound.hush(PROOF_HUSH_MS);
      if (c.aborted) return;
      setProof((p) => (p ? { ...p, stamp: true } : p));
      sound.hit();
      shown(`stamp:${v.verdict}`);
      await sleep(v.verdict === "VERIFIED" ? PROOF_STAMP_MS : FAILED_SILENCE_MS);
      await speak(lines.verdict);
      for (const w of lines.why) await speak(w);
      await speak(lines.close);
      if (st.music) sound.duck(false);
    };

    for (const step of TOUR_STEPS) {
      if (c.aborted) break;
      // D-835: what it is — one thought per dark card
      if (step.path === "card") {
        idea += 1;
        badgeFor(null, null);
        setCard({ kind: "idea", title: step.card ?? "", n: idea, of: ideas });
        shown(`idea:${step.id}`);
        log?.steps.push({ id: step.id, path: "card", mark: null, at: Date.now() });
        if (idea === 1) sound.hit();
        await speak(tourLine(step, { task: st.task, project: st.project, live: { criteria: 0, tests: 0, job: null }, done: { criteria: 0, tests: 0, job: null } }));
        await sleep(IDEA_HOLD_MS);
        if (idea === ideas) setCard(null);
        continue;
      }
      if (step.action === "proof") {
        const v = step.path === "caught" ? caught : done;
        if (!v) continue;
        log?.steps.push({ id: step.id, path: step.path, mark: null, at: Date.now() });
        await proofOf(v, step);
        continue;
      }
      if (step.path === "slate") {
        // the slate: the brand and the one line, then the music goes
        setProof(null);
        camera(IDENTITY);
        setMark(null);
        setCursor(null);
        stopClock();
        badgeFor(null, null);
        setCard({ kind: "slate", title: TOUR_SLATE.title, line: TOUR_SLATE.line });
        shown("slate");
        log?.steps.push({ id: step.id, path: "slate", mark: null, at: Date.now() });
        await speak(tourLine(step, { task: st.task, project: st.project, live: { criteria: 0, tests: 0, job: null }, done: { criteria: 0, tests: 0, job: null } }));
        if (log) log.spokenEnd = Date.now();
        sound.musicStop(2.5);
        await sleep(SLATE_HOLD_MS);
        // the slate stays while Nova answers Simo's questions; Esc ends her and it
        continue;
      }
      const to = pathOf(step);
      if (to === null) continue;
      // back from the proof: the app again
      setProof(null);
      await go(to);
      if (c.aborted) break;
      const live = step.path === "live" ? await readFeed(liveId) : null;
      badgeFor(badgeKindOf({ path: step.path, jobStarted: live !== null && jobStarted(live) }), step.path === "live" ? preparedAt : null);
      // the big word of the beat is its own short shot, before the outline lands
      const focusName = focusOf(step.focus);
      if (step.kicker && (!focusName || (await waitFor(c, () => target(focusName) !== null, FOCUS_WAIT_MS, 100)))) await kick(step.kicker);
      const el = await focus(c, focusName);
      if (c.aborted) break;
      // a line about a module that is not on this screen is not said at nothing; steps that act still go on
      if (focusName && !el && !step.action) continue;
      log?.steps.push({ id: step.id, path: where(), mark: el ? focusName : null, at: Date.now() });
      if (el && aimCamera(el, step.path !== "new_chat")) shown("zoom");
      const data = { task: st.task, project: st.project, live: live ?? { criteria: 0, tests: 0, job: null }, done: { criteria: 0, tests: 0, job: null } };
      const line = tourLine(step, data);

      if (step.action === "ask_task") {
        // D-835: she asks; the microphone opens only for Simo's answer; T (or no words in time) types the prepared task
        await say(c, TOUR_ASK_TASK);
        if (c.aborted) break;
        c.words = [];
        c.taskKey = false;
        c.asking = true;
        c.heard = null;
        if (!browserVoice) s0.mute(false);
        shown("mic:open");
        const got = await waitFor(c, () => c.taskKey || c.words.length > 0, browserVoice ? 0 : ASK_WAIT_MS, 100);
        // he may say it in two breaths: a moment more for the rest
        if (got && !c.taskKey) await waitFor(c, () => c.taskKey || Date.now() - c.lastWord > TASK_MORE_MS, TASK_MORE_MAX_MS, 100);
        c.asking = false;
        s0.mute(true);
        shown("mic:closed");
        if (c.aborted) break;
        const said = c.taskKey ? "" : c.words.join(" ").replace(/\s+/g, " ").trim();
        const words = said.split(/\s+/).filter(Boolean).length >= 3 ? said.slice(0, TASK_MAX_CHARS) : "";
        const box = el?.querySelector<HTMLElement>("textarea") ?? null;
        if (words) {
          shown("task:voice");
          const mark = c.heard as LineMark | null;
          await Promise.all([
            typing(box, words, TYPE_PROMPT_MS),
            (async () => {
              // her own short reply (TOUR_HEARD_REPLY; the stage says it only if she stays silent)
              if (mark && (await waitFor(c, () => c.track.starts > mark.starts, REPLY_WAIT_MS, 60))) {
                await waitFor(c, () => lineState(c.track, mark, TOUR_HEARD_REPLY, Date.now()) !== "wait", 15_000, 60);
                c.lastDone = false;
              } else await speak(TOUR_HEARD_REPLY);
            })(),
          ]);
        } else {
          shown("task:typed");
          await Promise.all([speak(TOUR_TYPED), typing(box, TOUR_DEFAULT_PROMPT, TYPE_PROMPT_MS)]);
        }
        if (c.aborted) break;
        await press("send");
        const next = TOUR_STEPS[TOUR_STEPS.indexOf(step) + 1];
        if (next?.action === "wait_turn") saidAhead = speak(tourLine(next, data));
        await waitFor(c, () => /[?&]chat=c_/.test(window.location.search), 10_000, 100);
        newChat = new URLSearchParams(window.location.search).get("chat");
        path = where();
        continue;
      }
      if (step.action === "wait_turn") {
        // the first real question, if it comes in about 8 s; otherwise at once, honestly — never a long silence
        const t0 = Date.now();
        await (saidAhead ?? speak(line));
        saidAhead = null;
        const q = await waitFor(c, () => target("questions") !== null, Math.max(0, Math.min(QUESTION_WAIT_MS - (Date.now() - t0), QUESTION_TAIL_MS)), 250);
        if (c.aborted) break;
        if (q) {
          const qe = await focus(c, "questions");
          log?.steps.push({ id: "questions", path: where(), mark: qe ? "questions" : null, at: Date.now() });
          if (qe) aimCamera(qe);
          await speak(TOUR_QUESTION);
        } else {
          shown("interview:on");
          await speak(TOUR_INTERVIEW_ON);
        }
        continue;
      }
      if (step.action === "launch") {
        if (live && jobStarted(live)) {
          await speak(line);
          startClock();
          continue;
        }
        // D-835: Simo starts it; if he does not in about 10 s, the stage presses (said as such) — only when allowed.
        // His own press is a trusted click on the button (the stage's own press is not)
        // D-843: when the second reader's note holds "Approve and start", the way on is "Approve anyway" — a person's
        // call over that note: the outline moves to it, and only Simo presses it (the stage never does)
        const own = target(focusName ?? "oracle-start");
        const held = own instanceof HTMLButtonElement && own.disabled;
        const startName = held ? ANYWAY : (focusName ?? "oracle-start");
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
        // D-864: over a held start she says why the person decides (the note is on the screen)
        await speak(held ? TOUR_LAUNCH_HELD : line);
        let ok = await waitFor(c, async () => byHand || (await started()), LAUNCH_WAIT_MS, 500);
        document.removeEventListener("click", onClick, true);
        if (byHand) {
          if (log) log.byPerson += 1;
          ok = (await waitFor(c, started, PERSON_START_WAIT_MS, 500)) || ok;
        }
        if (!ok && st.autoStart && !held && !c.aborted) {
          await speak(TOUR_LAUNCH_BY_STAGE);
          if ((await press(focusName ?? "oracle-start")) && log) log.approved += 1;
          ok = await waitFor(c, started, AUTO_START_WAIT_MS, 1000);
        }
        // otherwise on after the 10 s: the proof fills the time; Simo may still press it (the back step says which)
        // the clock and the badge LIVE only once the job really runs (never from a press alone)
        const running = ok && (await started());
        if (running) startClock();
        else shown("start:none");
        badgeFor(running ? "live" : "prepared", running ? null : preparedAt);
        continue;
      }
      if (step.action === "back") {
        const sealed = live !== null && jobSealed(live);
        // started late (by Simo, while the proof was on): the clock from now
        if (live !== null && jobStarted(live) && !sealed) startClock();
        if (sealed) {
          // the verdict lands in a moment of quiet; the agent's clock stops
          stopClock();
          player.prepare([line]);
          await sound.hush(VERDICT_HUSH_MS);
          if (c.aborted) break;
          sound.hit();
        }
        await speak(line);
        if (sealed && st.music) sound.duck(false);
        continue;
      }
      await speak(line);
    }
    if (c.aborted) return;
    // the tour is over: the outline fades out; Nova stays, as herself, for Simo's questions; Esc ends her
    setMark(null);
    camera(IDENTITY);
    setCursor(null);
    setProof(null);
    setBadge(null);
    stopClock();
    await sleep(FADE_MS);
    if (c.aborted) return;
    c.touring = false;
    sound.musicStop(1);
    if (!browserVoice) s0.mute(false);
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
    const p = nova.start(relay(token), NOVA_STAGE_CONTEXT_BG, { silent: true }).then((x) => {
      x?.mute(true);
      return x;
    });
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
    // D-821: the audio context of her lines and the music opens inside the person's gesture (a clap is not one)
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
    const id = window.setInterval(() => void ahead.current?.p.then((x) => x?.activity()), ACTIVITY_EVERY_MS);
    return () => window.clearInterval(id);
  }, [armed]);

  // D-819 / D-820: the module she talks about is outlined; the rest of the page is blurred and dimmed (components/stage-spot)
  // D-821: the card (the hook, the slate) keeps one place in the tree, so the slate does not fade in again when the tour ends
  const cardLayer = <StageCard card={card} />;
  if (running) {
    return (
      <>
        {cardLayer}
        <StageSpot mark={mark} find={target} />
        <StageCursor at={cursor} clicks={clicks} />
        <StageKicker word={kicker?.word ?? null} n={kicker?.n ?? 0} />
        <StageProof view={proof?.view ?? null} shown={proof?.shown ?? 0} stamp={proof?.stamp ?? false} t={t} />
        <StageBadge badge={badge} />
        {clock && !proof ? <StageClock label={t("stage.agentWorking")} time={clock} /> : null}
        <p className="pointer-events-none fixed bottom-2 left-3 z-50 text-[11px] text-faint">
          {t("stage.running")}
          {fake && <span className="text-warn"> · {t("stage.fakeNova")}</span>}
          {stuck && <span className="text-warn"> · {t(`voice.err.stuck.${stuck}`)}</span>}
          {failed && !stuck && <span className="text-warn"> · {t("stage.novaFailed")}</span>}
        </p>
      </>
    );
  }
  // D-821: after the tour the slate stays while Nova answers questions (Esc ends both)
  if (onAir && card) return <>{cardLayer}</>;
  if (!open) {
    return (
      <>
        {cardLayer}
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
    {cardLayer}
    <section aria-label={t("stage.title")} className="fixed bottom-20 left-4 z-50 w-[min(34rem,calc(100vw-2rem))] space-y-3 rounded-[12px] border border-line-strong bg-panel p-5 text-sm shadow-xl">
      <h2 className="text-base font-semibold">{t("stage.title")}</h2>
      <p className="text-xs text-mute">{t("stage.hint")}</p>
      <p className="text-xs text-mute">{t("stage.keys")}</p>
      {field("template")}
      {field("live")}
      {field("caught")}
      {field("done")}
      <div className="space-y-1">
        <label className={label} htmlFor="stage-task">{t("stage.task")}</label>
        <input id="stage-task" className={input} value={s.task} onChange={(e) => update({ task: e.target.value })} />
      </div>
      <div className="space-y-1">
        <label className={label} htmlFor="stage-project">{t("stage.project")}</label>
        <input id="stage-project" className={input} value={s.project} onChange={(e) => update({ project: e.target.value })} />
      </div>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={s.autoArm} onChange={(e) => update({ autoArm: e.target.checked })} />
        {t("stage.autoArm")}
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={s.autoStart} onChange={(e) => update({ autoStart: e.target.checked })} />
        {t("stage.autoStart")}
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={s.music} onChange={(e) => update({ music: e.target.checked })} />
        {t("stage.music")}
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
