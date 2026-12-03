"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { HOME_COLORS, HOME_DEFAULT, HOME_DENSITIES, HOME_PRESETS, HOME_SIZES, homePreset } from "@mandat/contract";
import type { HomeLayout, HomeWidget, HomeWidgetId } from "@mandat/contract";
import { useT } from "../i18n/client";
import { csrfToken, errorText, postJson } from "../lib/client/api";
import { DENSITY, SPAN, SWATCH, homeGrid, moveBefore, moveWidget, setWidget, toneVar } from "../lib/home-layout";
import type { HomeState, Placed } from "../lib/home-layout";
import { QUIET, WIDGET, WIDGET_NAME } from "./home-widgets";
import type { HomeView, WidgetCtx } from "./home-widgets";
import { btn } from "./ui";
import { usePresenting } from "../lib/client/presenting";
import { PresentingHome } from "./presenting-home";

export type { HomeView } from "./home-widgets";

// D-809 (Simo 30.11.2026): Home is the dashboard that used to sit over the task box. A new task is a clean chat.
// D-827 (Simo 2.12.2026): dynamic, easy to read at a glance, and fully customizable. The blocks are placed
// by the state (lib/home-layout.ts) and the person arranges them in "Customize": show or hide, move (arrows or drag),
// size, colour from the theme's palette, the density, whole-layout presets, reset. Saved per person on the server.

/** D-827: the stage tour sets data-stage-tour on <body> while it runs; Home then shows its stage layout */
function useStageTour(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = () => setOn(document.body.dataset.stageTour !== undefined);
    read();
    const m = new MutationObserver(read);
    m.observe(document.body, { attributes: true, attributeFilter: ["data-stage-tour"] });
    return () => m.disconnect();
  }, []);
  return on;
}

type Save = "idle" | "saving" | "saved" | "failed";

export function HomeDashboard({ home, agent, model, layout: saved = HOME_DEFAULT }: { home: HomeView; /** the default agent and model a project's interview starts with */ agent: string | null; model: string | null; /** D-827: the person's own layout */ layout?: HomeLayout }) {
  const t = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [layout, setLayout] = useState<HomeLayout>(saved);
  const [editing, setEditing] = useState(false);
  const [save, setSave] = useState<Save>("idle");
  const [drag, setDrag] = useState<HomeWidgetId | null>(null);
  const timer = useRef<number | null>(null);
  // D-846: while Harnova is shown to a room Home is in its stage layout too (the stage's tour or not)
  const presenting = usePresenting();
  const stage = useStageTour() || presenting;

  // D-600: "Get to know <project>" opens the project's interview — only for a project that has none (D-827)
  const onMeet = async (repo: string) => {
    if (!agent) return router.push("/welcome");
    setBusy(true);
    setError(null);
    const r = await postJson("/api/conversations", { text: t("home.meetText"), agent, ...(model ? { model } : {}), repo, purpose: "project" });
    if (r.status !== 201 || typeof r.body.id !== "string") {
      setBusy(false);
      return setError(errorText(t, r, {}, t("newTask.failed", { status: r.status })));
    }
    router.push(`/?chat=${r.body.id}`);
  };

  // D-827: saves go one after another (a reset is never overtaken by an earlier save); only the newest answer sets the
  // status; a change still waiting when the page goes is sent on the way out
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const seq = useRef(0);
  const pending = useRef<HomeLayout | null>(null);
  const send = (method: "PUT" | "DELETE", body: unknown) => {
    const n = ++seq.current;
    const done = (ok: boolean) => {
      if (n === seq.current) setSave(ok ? "saved" : "failed");
    };
    chain.current = chain.current.then(() => postJson("/api/home/layout", body, method)).then((r) => done(r.status === 200), () => done(false));
  };
  const flush = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    pending.current = null;
    if (next) send("PUT", next);
  };
  const persist = (next: HomeLayout) => {
    pending.current = next;
    setSave("saving");
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 350);
  };
  const change = (next: HomeLayout) => {
    setLayout(next);
    persist(next);
  };
  const reset = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    setLayout(homePreset("overview"));
    setSave("saving");
    send("DELETE", {});
  };
  useEffect(() => {
    const leave = () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      const next = pending.current;
      pending.current = null;
      if (next) void fetch("/api/home/layout", { method: "PUT", keepalive: true, credentials: "same-origin", headers: { "content-type": "application/json", "x-mandat-csrf": csrfToken() }, body: JSON.stringify(next) }).catch(() => undefined);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditing(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing]);

  const shown = stage ? homePreset("stage") : layout;
  const edit = editing && !stage;
  const { counts } = home.queue;
  const state: HomeState = { steps: home.steps.length, waiting: counts.waiting, running: counts.running, done: counts.done, projects: home.stats.projects, noBrief: home.stats.noBrief };
  const grid = homeGrid(shown, state, { editing: edit });
  const d = DENSITY[shown.density];
  const widgetOf = (id: HomeWidgetId) => shown.widgets.find((w) => w.id === id) as HomeWidget;

  const block = (b: Placed) => {
    const w = widgetOf(b.id);
    const tone = toneVar(b.id, w.color, state);
    const c: WidgetCtx = { t, home, density: shown.density, span: b.span, busy, onMeet: (repo) => void onMeet(repo) };
    const Body = WIDGET[b.id];
    const bare = b.id === "pulse" && !edit;
    const count = b.id === "waiting" ? counts.waiting : b.id === "running" ? counts.running : b.id === "done" ? counts.done : b.id === "projects" ? home.stats.projects : null;
    // the colour shows: a tinted border and ground, and a bar on the left edge
    const style = bare ? undefined : { borderColor: `color-mix(in oklab, ${tone} 45%, var(--line))`, background: `color-mix(in oklab, ${tone} 8%, var(--panel))`, boxShadow: `inset 3px 0 0 ${tone}, 0 1px 2px rgb(0 0 0 / 0.12)` };
    return (
      <section key={b.id} aria-label={t(WIDGET_NAME[b.id])} data-home-widget={b.id} {...(b.id === "next" && home.steps.length > 0 ? { "data-stage": "home-next" } : {})}
        style={style}
        className={`${SPAN[b.span]} relative flex min-w-0 flex-col ${bare ? "" : `rounded-[14px] border ${d.pad}`} ${edit ? "outline-1 outline-offset-2 outline-dashed outline-line-strong" : ""} ${drag === b.id ? "opacity-40" : ""} transition-[opacity,background-color,border-color] duration-200`}
        draggable={edit}
        onDragStart={edit ? (e) => { setDrag(b.id); e.dataTransfer.effectAllowed = "move"; } : undefined}
        onDragEnd={edit ? () => setDrag(null) : undefined}
        onDragOver={edit ? (e) => { if (drag && drag !== b.id) e.preventDefault(); } : undefined}
        onDrop={edit ? (e) => { e.preventDefault(); if (drag) change(moveBefore(layout, drag, b.id)); setDrag(null); } : undefined}>
        {edit && <Toolbar w={w} first={layout.widgets[0]?.id === b.id} last={layout.widgets.at(-1)?.id === b.id} onChange={change} layout={layout} />}
        <div className={!b.show ? "pointer-events-none opacity-40" : ""}>
          {/* editing: the toolbar names the block */}
          {!bare && !edit && (
            <p className="mb-1.5 flex items-center gap-2 px-1 text-xs font-medium" style={{ color: tone === "var(--line-strong)" ? "var(--mute)" : tone }}>
              {b.id === "next" && <span aria-hidden="true" className="sig-diamond inline-block size-2.5" style={{ background: tone }} />}
              {t(WIDGET_NAME[b.id])}
              {count !== null && <span className="tabular-nums text-faint">{count}</span>}
            </p>
          )}
          <Body c={c} />
        </div>
      </section>
    );
  };

  // D-852: a room sees a calm Home — the ready projects, no counts of waiting or failed work
  if (presenting) return <PresentingHome t={t} projects={home.projects} />;
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-6 pt-2">
      {/* the line takes the width; on a phone the buttons go under it */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span aria-hidden="true" className="logo-mark mt-1 inline-block size-6 shrink-0" />
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold tracking-[-0.01em]">{t("home.dash.title")}</h1>
            <p className="mt-0.5 text-sm leading-relaxed text-mute">{t(home.say.key, home.say.params)}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 pl-9 sm:pl-0">
        {!stage && (
          <button type="button" aria-pressed={editing} onClick={() => setEditing((v) => !v)} className={`${editing ? btn.secondary : btn.ghost} rounded-full py-1.5`}>
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg>
            {t("home.edit")}
          </button>
        )}
        {/* D-809: a new task is its own clean chat */}
        <Link href="/" className={`${btn.primary} rounded-full py-1.5`}>
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          {t("ws.new")}
        </Link>
        </div>
      </header>
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      {edit && <EditPanel layout={layout} save={save} onChange={change} onReset={reset} onDone={() => setEditing(false)} />}
      {/* D-631: one column that may shrink below its titles on a phone; twelve from tablet width */}
      <div className={`grid grid-cols-[minmax(0,1fr)] md:grid-cols-12 ${d.gap}`}>
        {grid.blocks.map(block)}
      </div>
      {grid.quiet.length > 0 && (
        <ul aria-label={t("home.quiet")} className="flex flex-wrap gap-2">
          {grid.quiet.map((id) => (
            <li key={id} data-home-quiet={id} className="inline-flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1.5 text-xs text-mute">
              <span aria-hidden="true" className="inline-block size-1.5 rounded-full bg-line-strong" />
              <span className="font-medium text-ink/80">{t(WIDGET_NAME[id])}</span>
              <span>{id === "pulse" ? "" : t(QUIET[id])}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function seg(on: boolean): string {
  return `rounded-full px-2.5 py-1 text-xs font-medium transition ${on ? "bg-accent text-accent-ink" : "text-mute hover:bg-raised hover:text-ink"}`;
}

function EditPanel({ layout, save, onChange, onReset, onDone }: { layout: HomeLayout; save: Save; onChange: (l: HomeLayout) => void; onReset: () => void; onDone: () => void }) {
  const t = useT();
  return (
    <section aria-label={t("home.edit.title")} data-home-edit="" className="flex flex-col gap-3 rounded-[14px] border border-accent/40 bg-accent-soft/60 p-3.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold">{t("home.edit.title")}</h2>
        <p className="min-w-0 flex-1 text-xs text-mute">{t("home.edit.hint")}</p>
        <span role="status" className={`text-xs ${save === "failed" ? "text-bad" : "text-faint"}`}>{save === "saving" ? t("home.edit.saving") : save === "saved" ? t("home.edit.saved") : save === "failed" ? t("home.edit.failed") : ""}</span>
        <button type="button" onClick={onReset} className={`${btn.ghost} rounded-full py-1 text-xs`}>{t("home.edit.reset")}</button>
        <button type="button" onClick={onDone} className={`${btn.primary} rounded-full py-1 text-xs`}>{t("home.edit.done")}</button>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-mute">{t("home.edit.preset")}</span>
          <div role="group" aria-label={t("home.edit.preset")} className="inline-flex rounded-full border border-line bg-panel p-0.5">
            {HOME_PRESETS.map((p) => <button key={p} type="button" aria-pressed={layout.preset === p} title={t(`home.preset.${p}.hint`)} onClick={() => onChange(homePreset(p))} className={seg(layout.preset === p)}>{t(`home.preset.${p}`)}</button>)}
          </div>
          {/* the person's own arrangement is a label, not a choice (a layout is the way back); its place is kept, so nothing moves */}
          <span className={`text-xs italic text-mute ${layout.preset === "custom" ? "" : "invisible"}`}>{t("home.preset.custom")}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-mute">{t("home.edit.density")}</span>
          <div role="group" aria-label={t("home.edit.density")} className="inline-flex rounded-full border border-line bg-panel p-0.5">
            {HOME_DENSITIES.map((x) => <button key={x} type="button" aria-pressed={layout.density === x} onClick={() => onChange({ ...layout, preset: "custom", density: x })} className={seg(layout.density === x)}>{t(`home.density.${x}`)}</button>)}
          </div>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-mute">
          <input type="checkbox" checked={layout.fold} onChange={(e) => onChange({ ...layout, preset: "custom", fold: e.target.checked })} className="size-3.5 accent-[var(--accent)]" />
          {t("home.edit.fold")}
        </label>
      </div>
      {/* what the chosen layout is, in words */}
      <p className="text-xs text-mute">{layout.preset === "custom" ? t("home.preset.custom.hint") : t(`home.preset.${layout.preset}.hint`)}</p>
    </section>
  );
}

function Toolbar({ w, first, last, layout, onChange }: { w: HomeWidget; first: boolean; last: boolean; layout: HomeLayout; onChange: (l: HomeLayout) => void }) {
  const t = useT();
  const icon = "inline-flex size-6 items-center justify-center rounded-full text-mute transition hover:bg-panel hover:text-ink disabled:opacity-30";
  return (
    <div className="mb-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-[10px] bg-raised px-2 py-1.5 text-xs">
      <span title={t("home.edit.drag")} className="cursor-grab text-faint" aria-hidden="true">
        <svg viewBox="0 0 24 24" className="size-4" fill="currentColor"><circle cx="9" cy="6" r="1.5" /><circle cx="15" cy="6" r="1.5" /><circle cx="9" cy="12" r="1.5" /><circle cx="15" cy="12" r="1.5" /><circle cx="9" cy="18" r="1.5" /><circle cx="15" cy="18" r="1.5" /></svg>
      </span>
      <span className="font-medium text-ink">{t(WIDGET_NAME[w.id])}</span>
      {!w.show && <span className="rounded-full bg-panel px-1.5 py-0.5 text-[10px] text-faint">{t("home.edit.hidden")}</span>}
      <span className="flex-1" />
      <div role="group" aria-label={t("home.edit.size")} className="inline-flex rounded-full border border-line bg-panel p-0.5">
        {HOME_SIZES.map((s) => <button key={s} type="button" aria-pressed={w.size === s} title={t(`home.size.${s}.hint`)} onClick={() => onChange(setWidget(layout, w.id, { size: s }))} className={`${seg(w.size === s)} px-2 py-0.5`}>{t(`home.size.${s}`)}</button>)}
      </div>
      <div role="group" aria-label={t("home.edit.color")} className="inline-flex items-center gap-1">
        {HOME_COLORS.map((c) => (
          <button key={c} type="button" aria-pressed={w.color === c} aria-label={t(`home.color.${c}`)} title={t(`home.color.${c}`)} onClick={() => onChange(setWidget(layout, w.id, { color: c }))}
            className={`size-4 rounded-full transition ${w.color === c ? "ring-2 ring-ink ring-offset-1 ring-offset-raised" : "opacity-80 hover:opacity-100"}`} style={{ background: SWATCH[c] }} />
        ))}
      </div>
      <div className="inline-flex items-center">
        <button type="button" disabled={first} aria-label={t("home.edit.up")} title={t("home.edit.up")} onClick={() => onChange(moveWidget(layout, w.id, -1))} className={icon}>
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 15l6-6 6 6" /></svg>
        </button>
        <button type="button" disabled={last} aria-label={t("home.edit.down")} title={t("home.edit.down")} onClick={() => onChange(moveWidget(layout, w.id, 1))} className={icon}>
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
        </button>
        <button type="button" aria-pressed={w.show} aria-label={w.show ? t("home.edit.hide") : t("home.edit.show")} title={w.show ? t("home.edit.hide") : t("home.edit.show")} onClick={() => onChange(setWidget(layout, w.id, { show: !w.show }))} className={icon}>
          {w.show
            ? <svg viewBox="0 0 24 24" aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
            : <svg viewBox="0 0 24 24" aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3l18 18M10.6 5.1A10.5 10.5 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6" /></svg>}
        </button>
      </div>
    </div>
  );
}
