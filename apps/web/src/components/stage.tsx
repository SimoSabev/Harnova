"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { NOVA_STAGE_CONTEXT_BG, NOVA_STAGE_FIRST_MESSAGE_BG, STAGE_GO_AHEAD_BG, TOUR_APPROVE_BY_PERSON, TOUR_DEFAULT_PROMPT, TOUR_FILLERS, TOUR_RESEARCH_QUESTION, TOUR_STEPS, jobSealed, jobStarted, sayTimeoutMs, stageCue, tourLine } from "@mandat/contract";
import type { StageFeed, TourStep } from "@mandat/contract";
import { useT } from "../i18n/client";
import type { Key } from "../i18n/t";
import { desktopBridge } from "../lib/client/desktop";
import { CLAP_START, clapStep } from "../lib/stage-clap";
import type { ClapState } from "../lib/stage-clap";
import { fillNotes, keepDone, needsCopy, stageFeedOf, stagePreflight } from "../lib/stage";
import { postJson } from "../lib/client/api";
import { domUi } from "../lib/voice-dom";
import { promptField } from "../lib/voice-controls";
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
export interface StageSession { say(cue: string): void; mute(on: boolean): void; end(): Promise<void> }
export interface NovaStageApi { start(h: StageHooks, context?: string): Promise<StageSession | null>; caption(text: string): void; idle(): void }

// D-816: template — the demo task each run copies (its spec and oracle); done is optional (one task on stage); autoArm —
// the stage prepares and arms itself when Harnova opens, so a clap is all that is left
// D-819: autoStart — the stage presses "Approve and start" on the prepared demo task itself (Simo armed it for that)
interface Settings { live: string; done: string; task: string; project: string; wait: number; template: string; autoArm: boolean; autoStart: boolean }
const EMPTY: Settings = { live: "", done: "", task: "", project: "", wait: 60, template: "", autoArm: false, autoStart: true };
const GREETING_WAIT_MS = 15_000;
const NAV_WAIT_MS = 8000;
const SETTLE_MS = 600;
const FOCUS_WAIT_MS = 3000;
const TURN_WAIT_MS = 45_000;
const START_WAIT_MS = 60_000;
const FILLER_EVERY_MS = 20_000;
const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
const STORE = "harnova.stage";
const CID = /^c_[a-z0-9_]{1,40}$/;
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
  if (!CID.test(id)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const es = new EventSource(`/api/conversations/${id}/stream?after=999999`);
    const done = (v: StageFeed | null) => {
      es.close();
      window.clearTimeout(timer);
      resolve(v);
    };
    const timer = window.setTimeout(() => done(null), 6000);
    es.addEventListener("feed", (ev) => {
      try {
        done(stageFeedOf(JSON.parse((ev as MessageEvent<string>).data) as ConversationFeed));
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
  const prepare = async (): Promise<boolean> => {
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

  // ---------- D-819: the tour ----------
  // The clap wakes the same Nova as "Talk to Nova" (her voice, the person's key; there is no other voice). She gets the
  // stage's rules as context (lines word for word, no tools during the tour), greets Simo, answers his go-ahead, and from
  // then on the app shows Harnova quickly: it opens each screen, blurs the page around the module it outlines, types and
  // presses like a person, and hands her one short line at a time; the next step comes as soon as she has said it.
  // With autoStart the app presses "Approve and start" on the prepared demo task itself. Esc ends her.
  const session = useRef<StageSession | null>(null);
  const ctl = useRef({ aborted: false, starts: 0, ends: 0, heard: false, skip: null as null | (() => void) });
  const [mark, setMark] = useState<string | null>(null);
  const [box, setBox] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const end = useCallback(() => {
    ctl.current.aborted = true;
    ctl.current.skip?.();
    void session.current?.end();
    session.current = null;
    setMark(null);
    setRunning(false);
    setArmed("off");
    woken.current = false;
  }, []);

  const target = (name: string): HTMLElement | null =>
    name.startsWith("css:") ? document.querySelector<HTMLElement>(name.slice(4)) : Array.from(document.querySelectorAll<HTMLElement>(`[data-stage="${name}"]`)).at(-1) ?? null;

  /** she says the line in her own voice; done when she has finished it (or its time is up) */
  const say = useCallback(async (line: string): Promise<void> => {
    const c = ctl.current;
    const s0 = session.current;
    if (c.aborted || !s0 || !line.trim()) return;
    const before = c.ends;
    const started = c.starts;
    s0.say(stageCue(line));
    const until = Date.now() + sayTimeoutMs(line);
    const hard = until + 15_000;
    while (!c.aborted) {
      const speaking = c.starts > started && c.ends === before;
      if (c.ends > before || Date.now() > hard || (Date.now() > until && !speaking)) break;
      await sleep(100);
    }
  }, []);

  const waitFor = useCallback(async (cond: () => boolean | Promise<boolean>, ms: number, every = 150): Promise<boolean> => {
    const c = ctl.current;
    const until = Date.now() + ms;
    while (!c.aborted && Date.now() < until) {
      if (await cond()) return true;
      await sleep(every);
    }
    return false;
  }, []);

  const focus = useCallback(async (name: string | null): Promise<HTMLElement | null> => {
    setMark(null);
    if (!name) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return null;
    }
    let el: HTMLElement | null = null;
    await waitFor(() => (el = target(name)) !== null, FOCUS_WAIT_MS, 100);
    const found = el as HTMLElement | null;
    if (!found) return null;
    if (found instanceof HTMLDetailsElement) found.open = true;
    found.scrollIntoView({ behavior: "smooth", block: "center" });
    setMark(name);
    return found;
  }, [waitFor]);

  useEffect(() => {
    if (!mark) {
      setBox(null);
      return;
    }
    const follow = () => {
      const r = target(mark)?.getBoundingClientRect();
      setBox(r && r.width > 0 ? { top: r.top, left: r.left, width: r.width, height: r.height } : null);
    };
    follow();
    const id = window.setInterval(follow, 100);
    return () => window.clearInterval(id);
  }, [mark]);

  const typeInto = async (el: HTMLElement | null, text: string): Promise<void> => {
    const ui = domUi();
    const controls = ui.scan();
    const id = el?.dataset.voiceId ?? (el ? controls.find((x) => x.id === el.dataset.voiceId)?.id : undefined) ?? promptField(controls);
    if (id) await ui.type(id, text, "replace");
  };

  const run = useCallback(async (st: Settings) => {
    const c = ctl.current;
    Object.assign(c, { aborted: false, starts: 0, ends: 0, heard: false, skip: null });
    setRunning(true);
    setStuck(null);
    setFailed(false);
    let mode: "speaking" | "listening" = "listening";
    const s0 = await nova.start({
      onMode: (m) => {
        if (mode === "speaking" && m === "listening") c.ends += 1;
        if (mode === "listening" && m === "speaking") c.starts += 1;
        mode = m;
      },
      onHeard: () => {
        c.heard = true;
      },
      onEnd: end,
      onStuck: (step) => setStuck(step),
    }, NOVA_STAGE_CONTEXT_BG);
    void desktopBridge()?.call("stageFront", {});
    session.current = s0;
    if (!s0) {
      setFailed(true);
      return;
    }
    router.push("/home");
    // 1–2: her greeting, Simo's answer, her go-ahead; then her microphone is muted so the hall cannot cut her off
    await waitFor(() => c.ends > 0, 8000);
    await say(NOVA_STAGE_FIRST_MESSAGE_BG);
    await waitFor(() => c.heard, GREETING_WAIT_MS);
    await say(STAGE_GO_AHEAD_BG);
    s0.mute(true);

    let path = "/home";
    let newChat: string | null = null;
    let fillers = 0;
    const where = () => `${window.location.pathname}${window.location.search}`;
    const go = async (to: string) => {
      if (to === path) return;
      router.push(to);
      path = to;
      await waitFor(() => where() === to, NAV_WAIT_MS, 80);
      await sleep(SETTLE_MS);
    };
    const liveId = st.live.trim();
    const pathOf = (step: TourStep): string | null => (step.path === "live" ? (CID.test(liveId) ? `/?chat=${liveId}` : null) : step.path === "new_chat" ? (newChat ? `/?chat=${newChat}` : null) : step.path);

    for (const step of TOUR_STEPS) {
      if (c.aborted) break;
      const to = pathOf(step);
      if (to === null) continue;
      await go(to);
      const live = step.path === "live" ? await readFeed(liveId) : null;
      if (step.needs === "sealed" && !(live && jobSealed(live))) continue;
      if (step.id === "questions" && !target("questions")) continue;
      const el = await focus(step.focus);
      const data = { task: st.task, project: st.project, live: live ?? { criteria: 0, tests: 0, job: null }, done: { criteria: 0, tests: 0, job: null } };
      if (step.action === "approve") {
        if (live && jobStarted(live)) {
          await say(tourLine(step, data));
        } else if (st.autoStart && el instanceof HTMLButtonElement && !el.disabled) {
          await say(tourLine(step, data));
          el.click();
        } else {
          await say(TOUR_APPROVE_BY_PERSON);
        }
        await waitFor(async () => {
          const f = await readFeed(liveId);
          return f !== null && jobStarted(f);
        }, START_WAIT_MS, 1500);
        continue;
      }
      if (step.action === "type_prompt") {
        await Promise.all([say(tourLine(step, data)), typeInto(el?.querySelector<HTMLElement>("textarea") ?? null, st.task.trim() || TOUR_DEFAULT_PROMPT)]);
        continue;
      }
      if (step.action === "type_research") {
        await Promise.all([say(tourLine(step, data)), typeInto(el, TOUR_RESEARCH_QUESTION)]);
        continue;
      }
      if (step.action === "send") {
        await say(tourLine(step, data));
        if (el instanceof HTMLButtonElement && !el.disabled) el.click();
        await waitFor(() => /[?&]chat=c_/.test(window.location.search), 10_000, 100);
        newChat = new URLSearchParams(window.location.search).get("chat");
        path = where();
        continue;
      }
      if (step.action === "wait_turn") {
        await say(tourLine(step, data));
        await waitFor(() => target("questions") !== null, TURN_WAIT_MS, 500);
        continue;
      }
      if (step.action === "wait_sealed") {
        await say(tourLine(step, data));
        let next = Date.now() + FILLER_EVERY_MS;
        await waitFor(async () => {
          const f = await readFeed(liveId);
          if (f && jobSealed(f)) return true;
          if (Date.now() > next && fillers < TOUR_FILLERS.length) {
            await say(TOUR_FILLERS[fillers] ?? "");
            fillers += 1;
            next = Date.now() + FILLER_EVERY_MS;
          }
          return false;
        }, st.wait * 1000, 2000);
        const f = await readFeed(liveId);
        if (!(f && jobSealed(f))) await say(tourLine({ id: "verdict", path: "live", focus: null }, { ...data, live: f ?? data.live }));
        continue;
      }
      await say(tourLine(step, data));
    }
    setMark(null);
    // the tour is over: Nova stays, as herself, for Simo's questions; Esc ends her
    s0.mute(false);
    setRunning(false);
    setArmed("off");
    woken.current = false;
  }, [end, focus, nova, router, say, waitFor]);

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
      if (running) {
        if (e.key === "Escape") end();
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
  }, [armed, end, running, wake]);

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
    } catch {
      setArmed("keys");
    }
  };

  // D-816: Arm prepares first (a fresh copy of the demo task when the last one was used), then listens
  const armReady = async (): Promise<void> => {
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
    setArmed("off");
  };

  useEffect(() => () => stopMic(), []);

  // D-819: the module she talks about is outlined; the rest of the page is blurred and dimmed
  const spot = running && box ? (
    <>
      {[
        { top: 0, left: 0, width: "100vw", height: Math.max(0, box.top - 8) },
        { top: box.top + box.height + 8, left: 0, width: "100vw", height: `calc(100vh - ${box.top + box.height + 8}px)` },
        { top: Math.max(0, box.top - 8), left: 0, width: Math.max(0, box.left - 8), height: box.height + 16 },
        { top: Math.max(0, box.top - 8), left: box.left + box.width + 8, width: `calc(100vw - ${box.left + box.width + 8}px)`, height: box.height + 16 },
      ].map((r, k) => <div key={k} aria-hidden="true" className="pointer-events-none fixed z-40 bg-black/35 backdrop-blur-[3px] transition-all duration-300" style={r} />)}
      <div aria-hidden="true" className="clamp stage-spot pointer-events-none fixed z-40 rounded-[14px] ring-2 ring-accent transition-all duration-300" style={{ top: box.top - 8, left: box.left - 8, width: box.width + 16, height: box.height + 16 }} />
    </>
  ) : null;
  if (running) {
    return (
      <>
        {spot}
        <p className="pointer-events-none fixed bottom-2 left-3 z-50 text-[11px] text-faint">
          {t("stage.running")}
          {stuck && <span className="text-warn"> · {t(`voice.err.stuck.${stuck}`)}</span>}
          {failed && !stuck && <span className="text-warn"> · {t("stage.novaFailed")}</span>}
        </p>
      </>
    );
  }
  if (!open) {
    return armed === "off" ? null : (
      <button type="button" aria-label={t(armed === "mic" ? "stage.armed" : "stage.armedNoMic")} title={t(armed === "mic" ? "stage.armed" : "stage.armedNoMic")} onClick={() => setOpen(true)} className="fixed bottom-3 left-3 z-50 size-2.5 rounded-full bg-accent opacity-60" />
    );
  }
  const field = (k: "template" | "live" | "done") => (
    <div className="space-y-1">
      <label className={label} htmlFor={`stage-${k}`}>{t(k === "template" ? "stage.template" : k === "live" ? "stage.live" : "stage.done")}</label>
      <div className="flex gap-2">
        <input id={`stage-${k}`} className={input} value={s[k]} onChange={(e) => update({ [k]: e.target.value } as Partial<Settings>)} spellCheck={false} />
        <button type="button" className={btn.ghost} onClick={() => update({ [k]: openChat() } as Partial<Settings>)}>{t("stage.useOpen")}</button>
      </div>
    </div>
  );
  return (
    <section aria-label={t("stage.title")} className="fixed bottom-20 left-4 z-50 w-[min(34rem,calc(100vw-2rem))] space-y-3 rounded-[12px] border border-line-strong bg-panel p-5 text-sm shadow-xl">
      <h2 className="text-base font-semibold">{t("stage.title")}</h2>
      <p className="text-xs text-mute">{t("stage.hint")}</p>
      {field("template")}
      {field("live")}
      {field("done")}
      <div className="space-y-1">
        <label className={label} htmlFor="stage-task">{t("stage.task")}</label>
        <input id="stage-task" className={input} value={s.task} onChange={(e) => update({ task: e.target.value })} />
      </div>
      <div className="grid grid-cols-[1fr_8rem] gap-3">
        <div className="space-y-1">
          <label className={label} htmlFor="stage-project">{t("stage.project")}</label>
          <input id="stage-project" className={input} value={s.project} onChange={(e) => update({ project: e.target.value })} />
        </div>
        <div className="space-y-1">
          <label className={label} htmlFor="stage-wait">{t("stage.wait")}</label>
          <input id="stage-wait" type="number" min={10} max={600} className={input} value={s.wait} onChange={(e) => update({ wait: Math.max(10, Math.min(600, Number(e.target.value) || 60)) })} />
        </div>
      </div>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={s.autoArm} onChange={(e) => update({ autoArm: e.target.checked })} />
        {t("stage.autoArm")}
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={s.autoStart} onChange={(e) => update({ autoStart: e.target.checked })} />
        {t("stage.autoStart")}
      </label>
      {notes.length > 0 && <ul className="space-y-0.5 text-xs text-mute">{notes.map((k) => <li key={k}>{t(k)}</li>)}</ul>}
      {problems && (problems.length === 0 ? <p className="text-ok">{t("stage.ready")}</p> : <ul className="list-disc space-y-0.5 pl-5 text-warn">{problems.map((k) => <li key={k}>{t(k)}</li>)}</ul>)}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn.secondary} disabled={filling} onClick={() => void prepare()}>{t(filling ? "stage.filling" : "stage.fill")}</button>
        <button type="button" className={btn.secondary} onClick={() => void check()}>{t("stage.check")}</button>
        {armed === "off" ? <button type="button" className={btn.primary} onClick={() => void armReady()}>{t("stage.arm")}</button> : <button type="button" className={btn.secondary} onClick={disarm}>{t("stage.disarm")}</button>}
        {armed !== "off" && <button type="button" className={btn.secondary} onClick={wake}>{t("stage.wake")}</button>}
        <button type="button" className={btn.ghost} onClick={() => setOpen(false)}>{t("stage.close")}</button>
      </div>
      {armed !== "off" && <p className="text-xs text-accent">{t(armed === "mic" ? "stage.armed" : "stage.armedNoMic")}</p>}
    </section>
  );
}
