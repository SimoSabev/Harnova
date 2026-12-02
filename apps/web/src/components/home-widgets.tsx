"use client";
import Link from "next/link";
import { useState } from "react";
import type { HomeDensity, HomeWidgetId } from "@mandat/contract";
import type { Key, T } from "../i18n/t";
import { NEED_KINDS, interviewState, needOf } from "../lib/home";
import type { HomeBrief, HomeProject, HomeQueue, HomeStep, InterviewState, NeedKind, StepItem } from "../lib/home";
import { DENSITY } from "../lib/home-layout";
import { cleanTitle } from "../lib/task-groups";
import { Hex, btn } from "./ui";
import type { WsTask } from "./workspace";

// D-827 (Simo 2.12.2026): the blocks of Home. Each says one thing at a glance and leads to doing it: the next step
// (one line per kind of step, all its projects in it), the tiles (what the numbers are made of, not "37 of 46"), what
// needs you (filtered by what you do with it), what runs, the projects and what is done.

export type HomeView = HomeBrief & { queue: HomeQueue<WsTask>; projects: HomeProject[] };
export interface WidgetCtx { t: T; home: HomeView; density: HomeDensity; span: number; busy: boolean; onMeet: (repo: string) => void }

export const WIDGET_NAME: Record<HomeWidgetId, Key> = { next: "home.next", pulse: "home.w.pulse", waiting: "home.queue.waiting", running: "home.queue.running", projects: "home.tile.projects", done: "home.w.done" };
export const QUIET: Record<Exclude<HomeWidgetId, "pulse">, Key> = { next: "home.quiet.next", waiting: "home.quiet.waiting", running: "home.quiet.running", projects: "home.quiet.projects", done: "home.quiet.done" };
const NEED_LABEL: Record<NeedKind, Key> = { review: "home.need.review", failed: "home.need.failed", interview: "home.need.interview", reply: "home.need.reply" };
const NEED_COLOR: Record<NeedKind, string> = { review: "var(--accent)", failed: "var(--bad)", interview: "var(--warn)", reply: "var(--info)" };
const STEP_TITLE: Record<InterviewState, Key> = { open: "home.step.open", failed: "home.step.failed", new: "home.step.new", running: "home.step.running" };
const STEP_GO: Record<Exclude<InterviewState, "new">, Key> = { open: "home.step.go.open", failed: "home.step.go.failed", running: "home.step.go.running" };
const PROJ_GO: Record<Exclude<InterviewState, "new">, Key> = { open: "home.proj.go.open", failed: "home.proj.go.failed", running: "home.proj.go.running" };
const PROJ: Record<InterviewState | "ready", { key: Key; color: string }> = {
  ready: { key: "home.proj.ready", color: "var(--ok)" },
  open: { key: "home.proj.open", color: "var(--warn)" },
  failed: { key: "home.proj.failed", color: "var(--bad)" },
  new: { key: "home.proj.new", color: "var(--warn)" },
  running: { key: "home.proj.running", color: "var(--info)" },
};

export function Chevron() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 shrink-0 text-faint transition group-hover:translate-x-0.5 group-hover:text-ink" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>;
}

function Row({ x, live, density, t, same = 1 }: { x: WsTask; live: boolean; density: HomeDensity; t: T; /** D-827: rows this one stands for */ same?: number }) {
  // a project's interview is named by its project, not by the first message of the conversation
  const title = x.interview && x.projectName ? t("home.row.interview", { name: x.projectName }) : cleanTitle(x.text);
  return (
    <li>
      <Link href={x.href} className={`group flex items-center gap-3 rounded-[10px] px-2.5 ${DENSITY[density].row} transition hover:bg-raised`}>
        {live ? <span aria-hidden="true" className="relative flex size-2.5 shrink-0"><span className="absolute inset-0 animate-ping rounded-full bg-info opacity-40" /><span className="relative size-2.5 rounded-full bg-info" /></span> : <Hex tone={x.tone} className="size-2.5" />}
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2"><span className="truncate text-sm text-ink">{title}</span>{same > 1 && <span className="shrink-0 rounded-full bg-raised px-1.5 py-px text-[11px] tabular-nums text-mute">×{same}</span>}</span>
          <span className="block truncate text-xs text-mute">{x.projectName ? `${x.projectName} · ` : ""}{x.label} · {x.ago}</span>
        </span>
        <Chevron />
      </Link>
    </li>
  );
}

// ——— the next step ———

/** the first project of a step is a button; the others of the same step are its names as links (not look-alike buttons) */
function StepGo({ c, item, state, look }: { c: WidgetCtx; item: StepItem; state: InterviewState; look: "primary" | "secondary" | "link" }) {
  const cls = look === "link" ? "text-xs text-mute underline decoration-line-strong underline-offset-2 transition hover:text-ink disabled:opacity-50" : `${look === "primary" ? btn.primary : btn.secondary} rounded-full ${look === "primary" ? "py-1.5" : "px-3 py-1 text-xs"}`;
  const label = look === "link" ? item.name : state === "new" || !item.href ? c.t("home.act.meet", { name: item.name }) : c.t(STEP_GO[state], { name: item.name });
  if (state === "new" || !item.href) return <button type="button" disabled={c.busy} onClick={() => c.onMeet(item.repo)} className={cls}>{label}</button>;
  return <Link href={item.href} className={cls}>{label}</Link>;
}

const SHOWN_ITEMS = 4;
function StepLine({ c, s, hero }: { c: WidgetCtx; s: HomeStep; hero: boolean }) {
  const { t } = c;
  const title = (text: string, count: string | null) => (
    <p className={`min-w-0 flex-1 ${hero ? "text-[15px] font-medium text-ink" : "text-sm text-mute"}`}>
      {text}
      {count && <span className="ml-2 inline-flex items-center rounded-full bg-raised px-2 py-0.5 align-middle text-[11px] font-medium tabular-nums text-mute">{count}</span>}
    </p>
  );
  const linkCls = `${hero ? btn.primary : btn.secondary} rounded-full ${hero ? "py-1.5" : "px-3 py-1 text-xs"}`;
  const line = (body: React.ReactNode, actions: React.ReactNode) => (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${hero ? "" : "border-t border-line/70 pt-2.5"}`}>
      {body}
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
    </div>
  );
  switch (s.kind) {
    case "review":
      return line(title(t("home.step.review"), s.n > 1 ? String(s.n) : null), <Link href={s.href} className={linkCls}>{t("home.step.reviewGo")}</Link>);
    case "waiting":
      return line(title(t("home.step.waiting", { n: s.n }), null), <Link href={s.href} className={linkCls}>{t("home.step.waitingGo")}</Link>);
    case "add":
      return line(title(t("home.step.add"), null), <Link href={s.href} className={linkCls}>{t("home.act.add")}</Link>);
    case "interview": {
      const more = s.items.length - SHOWN_ITEMS;
      return line(
        title(t(STEP_TITLE[s.state]), s.items.length > 1 ? t.n("home.step.projects", s.items.length) : null),
        <>
          {s.items.slice(0, 1).map((it) => <StepGo key={it.repo} c={c} item={it} state={s.state} look={hero ? "primary" : "secondary"} />)}
          {s.items.length > 1 && <span className="text-xs text-faint">{t("home.step.also")}</span>}
          {s.items.slice(1, SHOWN_ITEMS).map((it) => <StepGo key={it.repo} c={c} item={it} state={s.state} look="link" />)}
          {more > 0 && <Link href="/harness" className="text-xs text-mute underline-offset-2 hover:text-ink hover:underline">+{more}</Link>}
        </>,
      );
    }
  }
}

export function NextWidget({ c }: { c: WidgetCtx }) {
  const [first, ...rest] = c.home.steps;
  if (!first) return <p className="text-sm text-mute">{c.t("home.step.none")}</p>;
  return (
    <div className="flex flex-col gap-2.5">
      <StepLine c={c} s={first} hero />
      {rest.map((s, i) => <StepLine key={`${s.kind}-${"state" in s ? s.state : i}`} c={c} s={s} hero={false} />)}
    </div>
  );
}

// ——— the tiles ———

function needParts(c: WidgetCtx): string[] {
  const n = c.home.queue.counts.need;
  const part: Record<NeedKind, (k: number) => string> = {
    review: (k) => c.t("home.tile.need.review", { n: k }),
    failed: (k) => c.t("home.tile.need.failed", { n: k }),
    interview: (k) => c.t.n("home.tile.need.interview", k),
    reply: (k) => c.t("home.tile.need.reply", { n: k }),
  };
  return NEED_KINDS.filter((k) => n[k] > 0).map((k) => part[k](n[k]));
}

export function PulseWidget({ c }: { c: WidgetCtx }) {
  const { t, home } = c;
  const { counts, waiting, running, done } = home.queue;
  const d = DENSITY[c.density];
  const parts = needParts(c);
  const tile = (o: { n: number; label: string; sub: string; color: string; href: string | null; bar?: { color: string; n: number }[]; lead?: boolean }) => {
    const total = (o.bar ?? []).reduce((a, b) => a + b.n, 0);
    const body = (
      <>
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-xs font-medium text-mute">{o.label}</span>
          <span aria-hidden="true" className="inline-block size-2 shrink-0 rounded-full" style={{ background: o.n > 0 ? o.color : "var(--line-strong)" }} />
        </span>
        <span className={`mt-1.5 block font-semibold leading-none tabular-nums ${d.num}`} style={{ color: o.n > 0 ? o.color : "var(--faint)" }}>{o.n}</span>
        <span className="mt-1.5 block truncate text-xs text-mute" title={o.sub}>{o.sub}</span>
        {o.bar && total > 0 && (
          <span aria-hidden="true" className="mt-2.5 flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-raised">
            {o.bar.filter((b) => b.n > 0).map((b, i) => <span key={i} className="block h-full rounded-full" style={{ width: `${(b.n / total) * 100}%`, background: b.color }} />)}
          </span>
        )}
      </>
    );
    const cls = `group block min-w-0 rounded-[14px] border bg-panel ${d.pad} text-left shadow-[0_1px_2px_rgb(0_0_0/0.15)] transition duration-200`;
    const style = { borderColor: o.lead && o.n > 0 ? `color-mix(in oklab, ${o.color} 45%, var(--line))` : "var(--line)" };
    return o.href ? <Link href={o.href} style={style} className={`${cls} hover:-translate-y-0.5 hover:border-line-strong`}>{body}</Link> : <div style={style} className={cls}>{body}</div>;
  };
  const projects = home.stats.projects;
  const toMeet = home.stats.noBrief;
  return (
    <div data-stage="home-tiles" className={`grid grid-cols-2 ${c.span >= 8 ? "lg:grid-cols-4" : ""} ${d.gap}`}>
      {tile({ n: counts.waiting, label: t("home.tile.waiting"), sub: parts.length > 0 ? parts.join(" · ") : t("home.tile.calm"), color: "var(--warn)", href: waiting[0]?.href ?? null, lead: true, bar: NEED_KINDS.map((k) => ({ color: NEED_COLOR[k], n: counts.need[k] })) })}
      {tile({ n: counts.running, label: t("home.tile.running"), sub: running[0] ? cleanTitle(running[0].text) : t("home.tile.runningNone"), color: "var(--info)", href: running[0]?.href ?? null })}
      {tile({ n: counts.done, label: t("home.tile.done"), sub: done[0] ? t("home.tile.doneLast", { title: cleanTitle(done[0].text) }) : t("home.tile.doneNone"), color: "var(--ok)", href: done[0]?.href ?? null })}
      {tile({ n: projects, label: t("home.tile.projects"), sub: toMeet > 0 ? t("home.tile.toMeet", { n: toMeet }) : t("home.tile.allBriefs"), color: toMeet > 0 ? "var(--warn)" : "var(--accent)", href: "/harness", bar: [{ color: "var(--accent)", n: projects - toMeet }, { color: "var(--warn)", n: toMeet }] })}
    </div>
  );
}

// ——— what needs you ———

export function WaitingWidget({ c }: { c: WidgetCtx }) {
  const { t, home } = c;
  const [kind, setKind] = useState<NeedKind | "all">("all");
  const { counts } = home.queue;
  const kinds = NEED_KINDS.filter((k) => counts.need[k] > 0);
  const rows = DENSITY[c.density].rows;
  const list = kind === "all" ? home.queue.waiting : home.queue.waiting.filter((x) => needOf(x) === kind);
  const shown = list.slice(0, rows);
  const total = kind === "all" ? counts.waiting : counts.need[kind];
  // the folded rows are in the shown ones already
  const more = total - shown.reduce((a, x) => a + (home.queue.same[x.id] ?? 1), 0);
  if (counts.waiting === 0) return <p className="px-1 text-sm text-mute">{t("home.queue.calm")}</p>;
  const chip = (id: NeedKind | "all", label: string, n: number, color: string) => (
    <button key={id} type="button" aria-pressed={kind === id} onClick={() => setKind(id)}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${kind === id ? "border-line-strong bg-raised text-ink" : "border-transparent text-mute hover:bg-raised hover:text-ink"}`}>
      <span aria-hidden="true" className="inline-block size-1.5 rounded-full" style={{ background: color }} />
      {label}<span className="tabular-nums text-faint">{n}</span>
    </button>
  );
  return (
    <div className="flex flex-col gap-1.5">
      {kinds.length > 1 && (
        <div role="group" aria-label={t("home.queue.waiting")} className="flex flex-wrap gap-1">
          {chip("all", t("home.need.all"), counts.waiting, "var(--line-strong)")}
          {kinds.map((k) => chip(k, t(NEED_LABEL[k]), counts.need[k], NEED_COLOR[k]))}
        </div>
      )}
      {shown.length > 0 ? <ul>{shown.map((x) => <Row key={x.id} x={x} live={false} density={c.density} t={t} same={home.queue.same[x.id] ?? 1} />)}</ul> : <p className="px-1 text-sm text-mute">{t("home.need.none")}</p>}
      {more > 0 && <Link href="/" className="px-2.5 pt-1 text-xs text-mute underline decoration-line-strong underline-offset-2 hover:text-ink">{t("home.queue.more", { n: more })}</Link>}
    </div>
  );
}

export function RunningWidget({ c }: { c: WidgetCtx }) {
  const { running, counts } = c.home.queue;
  if (counts.running === 0) {
    return (
      <p className="flex flex-wrap items-center gap-2 px-1 text-sm text-mute">
        {c.t("home.queue.idle")}
        <Link href="/" className="text-accent-text hover:underline">{c.t("ws.new")}</Link>
      </p>
    );
  }
  return <ul>{running.slice(0, DENSITY[c.density].rows).map((x) => <Row key={x.id} x={x} live density={c.density} t={c.t} />)}</ul>;
}

export function ProjectsWidget({ c }: { c: WidgetCtx }) {
  const { t } = c;
  const list = c.home.projects;
  if (list.length === 0) return <Link href="/projects/add" className={`${btn.secondary} rounded-full py-1.5`}>{t("home.act.add")}</Link>;
  // what the person does first: the projects that wait for them, then the ready ones
  const rank: Record<InterviewState | "ready", number> = { open: 0, failed: 1, new: 2, running: 3, ready: 4 };
  const of = (p: HomeProject) => (p.brief ? "ready" : interviewState(p.interview));
  const sorted = [...list].sort((a, b) => rank[of(a)] - rank[of(b)]);
  const rows = DENSITY[c.density].rows;
  return (
    <div className="flex flex-col gap-1">
      <ul>
        {sorted.slice(0, rows).map((p) => {
          const st = of(p);
          const action = st === "ready"
            ? <Link href={`/?repo=${p.id}`} className="text-xs text-accent-text hover:underline">{t("home.proj.task")}</Link>
            : st === "new"
              ? <button type="button" disabled={c.busy} onClick={() => c.onMeet(p.id)} className="text-xs text-accent-text hover:underline disabled:opacity-50">{t("home.proj.go.new")}</button>
              : p.interview ? <Link href={`/?chat=${p.interview.id}`} className="text-xs text-accent-text hover:underline">{t(PROJ_GO[st])}</Link> : null;
          return (
            <li key={p.id} className={`flex items-center gap-3 rounded-[10px] px-2.5 ${DENSITY[c.density].row}`}>
              <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: PROJ[st].color }} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-ink">{p.name}</span>
                <span className="block truncate text-xs text-mute">{t(PROJ[st].key)}</span>
              </span>
              {action}
            </li>
          );
        })}
      </ul>
      <Link href="/harness" className="px-2.5 pt-1 text-xs text-faint hover:text-ink">{list.length > rows ? t("home.queue.more", { n: list.length - rows }) : t("home.proj.all")}</Link>
    </div>
  );
}

export function DoneWidget({ c }: { c: WidgetCtx }) {
  const { done, counts } = c.home.queue;
  if (counts.done === 0) return <p className="px-1 text-sm text-mute">{c.t("home.done.none")}</p>;
  return <ul>{done.slice(0, DENSITY[c.density].rows).map((x) => <Row key={x.id} x={x} live={false} density={c.density} t={c.t} />)}</ul>;
}

export const WIDGET: Record<HomeWidgetId, (p: { c: WidgetCtx }) => React.ReactNode> = { next: NextWidget, pulse: PulseWidget, waiting: WaitingWidget, running: RunningWidget, projects: ProjectsWidget, done: DoneWidget };
