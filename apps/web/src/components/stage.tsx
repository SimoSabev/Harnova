"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { NOVA_DEMO_CUE, novaDemoBrief } from "@mandat/contract";
import type { StageFeed } from "@mandat/contract";
import { useT } from "../i18n/client";
import type { Key } from "../i18n/t";
import { desktopBridge } from "../lib/client/desktop";
import { CLAP_START, clapStep } from "../lib/stage-clap";
import type { ClapState } from "../lib/stage-clap";
import { fillNotes, keepDone, needsCopy, stageFeedOf, stagePreflight } from "../lib/stage";
import { postJson } from "../lib/client/api";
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
export interface NovaStageApi { start(h: StageHooks, demo?: { brief: string; cue: string }): Promise<StageSession | null>; caption(text: string): void; idle(): void }

// D-816: template — the demo task each run copies (its spec and oracle); done is optional (one task on stage); autoArm —
// the stage prepares and arms itself when Harnova opens, so a clap is all that is left
interface Settings { live: string; done: string; task: string; project: string; wait: number; template: string; autoArm: boolean }
const EMPTY: Settings = { live: "", done: "", task: "", project: "", wait: 60, template: "", autoArm: false };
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

  // ---------- D-817: demo mode ----------
  // The clap wakes the same Nova as "Talk to Nova": her ElevenLabs voice with the person's own key (Settings → Voice; there
  // is no other voice) and her tools. The live task opens on the screen; she gets the demo plan (novaDemoBrief, from the
  // prepared task's numbers) as context and a cue to greet Simo; from then on she leads, by voice and with her tools — the
  // approval stays Simo's. Full screen comes only after her start (a macOS microphone prompt is never hidden, D-813). If
  // she cannot start, the reason stays on the screen. Esc ends her.
  const session = useRef<StageSession | null>(null);
  const end = useCallback(() => {
    void session.current?.end();
    session.current = null;
    setRunning(false);
    setArmed("off");
    woken.current = false;
  }, []);
  const run = useCallback(async (st: Settings) => {
    setRunning(true);
    setStuck(null);
    setFailed(false);
    const id = st.live.trim();
    const live = await readFeed(id);
    if (CID.test(id)) router.push(`/?chat=${id}`);
    const brief = novaDemoBrief({ task: st.task, project: st.project, criteria: live?.criteria ?? 0, tests: live?.tests ?? 0, waitSec: st.wait });
    const s = await nova.start({ onMode: () => undefined, onHeard: () => undefined, onEnd: end, onStuck: (step) => setStuck(step) }, { brief, cue: NOVA_DEMO_CUE });
    void desktopBridge()?.call("stageFront", {});
    session.current = s;
    if (!s) setFailed(true);
  }, [end, nova, router]);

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

  if (running) {
    return (
      <p className="pointer-events-none fixed bottom-2 left-3 z-50 text-[11px] text-faint">
        {t("stage.running")}
        {stuck && <span className="text-warn"> · {t(`voice.err.stuck.${stuck}`)}</span>}
        {failed && !stuck && <span className="text-warn"> · {t("stage.novaFailed")}</span>}
      </p>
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
