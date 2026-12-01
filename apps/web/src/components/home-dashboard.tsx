"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useT } from "../i18n/client";
import { errorText, postJson } from "../lib/client/api";
import type { HomeBrief, HomeQueue } from "../lib/home";
import { cleanTitle } from "../lib/task-groups";
import { Hex, btn } from "./ui";
import type { WsTask } from "./workspace";

// D-809 (Simo 30.11.2026): Home is the dashboard that used to sit over the task box — Harnova's line and its next step,
// the day's tiles and the first rows of what needs the person and of what runs. A new task is a clean chat on its own page.

/** D-619: the start — Harnova's line and the dashboard of the list */
export type HomeView = HomeBrief & { queue: HomeQueue<WsTask> };

/** D-619: the start is a small dashboard — Harnova's line and its next step, four tiles (what waits for you, what runs,
 * what is done, the projects) and the first rows of what needs you and of what runs now. The numbers are the list's own. */
export function HomeDashboard({ home, agent, model }: { home: HomeView; /** the default agent and model a project's interview starts with */ agent: string | null; model: string | null }) {
  const t = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // D-600: "Get to know <project>" opens the project's interview in the tasks page (its sheet over the chat)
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
  const { counts, waiting, running } = home.queue;
  const total = counts.waiting + counts.running + counts.done;
  const firstRunning = running[0]?.href ?? null;
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);
  const tile = (o: { n: number; label: string; sub: string; tone: string; bar: string; shape: string; href: string | null; fill: number }) => {
    const body = (
      <>
        <span className="flex items-center justify-between">
          <span className="text-xs font-medium text-mute">{o.label}</span>
          <span aria-hidden="true" className={`${o.shape} inline-block size-2.5 ${o.n > 0 ? o.bar : "bg-line-strong"}`} />
        </span>
        <span className={`mt-1.5 block text-[28px] font-semibold leading-none tabular-nums ${o.n > 0 ? o.tone : "text-ink"}`}>{o.n}</span>
        <span className="mt-1.5 block truncate text-xs text-faint">{o.sub}</span>
        <span aria-hidden="true" className="mt-3 block h-1 overflow-hidden rounded-full bg-raised">
          <span className={`block h-full rounded-full ${o.bar} transition-[width] duration-700`} style={{ width: `${o.fill}%` }} />
        </span>
      </>
    );
    const cls = "group rounded-[14px] border border-line bg-panel p-3.5 text-left shadow-[0_1px_2px_rgb(0_0_0/0.15)] transition duration-200";
    return o.href ? <Link href={o.href} className={`${cls} hover:-translate-y-0.5 hover:border-line-strong hover:shadow-[0_10px_24px_rgb(0_0_0/0.25)]`}>{body}</Link> : <div className={cls}>{body}</div>;
  };
  const share = (n: number) => t("home.tile.share", { n, of: total });
  const row = (x: WsTask, live: boolean) => (
    <li key={x.id}>
      <Link href={x.href} className="group flex items-center gap-3 rounded-[10px] px-3 py-2.5 transition hover:bg-raised">
        {live ? <span aria-hidden="true" className="relative flex size-2.5 shrink-0"><span className="absolute inset-0 animate-ping rounded-full bg-info opacity-40" /><span className="relative size-2.5 rounded-full bg-info" /></span> : <Hex tone={x.tone} className="size-2.5" />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-ink">{cleanTitle(x.text)}</span>
          <span className="block truncate text-xs text-mute">{x.label} · {x.ago}</span>
        </span>
        <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 shrink-0 text-faint transition group-hover:translate-x-0.5 group-hover:text-ink" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
      </Link>
    </li>
  );
  const interviews = home.actions.filter((a) => a.kind === "interview");
  // D-709: a finished job waiting for review is the next step, before any interview
  const review = home.actions.find((a) => a.kind === "link" && a.label.key === "home.act.review");
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 pb-6 pt-2">
      <header className="flex flex-wrap items-start gap-3">
        <span aria-hidden="true" className="logo-mark mt-1 inline-block size-6 shrink-0" />
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-[-0.01em]">{t("home.dash.title")}</h1>
          <p className="mt-0.5 text-sm leading-relaxed text-mute">{t(home.say.key, home.say.params)}</p>
        </div>
        {/* D-809: a new task is its own clean chat */}
        <Link href="/" className={`${btn.primary} rounded-full py-1.5`}>
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          {t("ws.new")}
        </Link>
      </header>
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      <div data-stage="home-tiles" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tile({ n: counts.waiting, label: t("home.tile.waiting"), sub: share(counts.waiting), tone: "text-warn", bar: "bg-warn", shape: "sig-diamond", href: waiting[0]?.href ?? null, fill: pct(counts.waiting) })}
        {tile({ n: counts.running, label: t("home.tile.running"), sub: share(counts.running), tone: "text-info", bar: "bg-info", shape: "rounded-full", href: firstRunning, fill: pct(counts.running) })}
        {tile({ n: counts.done, label: t("home.tile.done"), sub: share(counts.done), tone: "text-ok", bar: "bg-ok", shape: "rounded-full", href: null, fill: pct(counts.done) })}
        {tile({ n: home.stats.projects, label: t("home.tile.projects"), sub: home.stats.noBrief > 0 ? t("home.tile.noBrief", { n: home.stats.noBrief }) : t("home.tile.allBriefs"), tone: "text-ink", bar: home.stats.noBrief > 0 ? "bg-warn" : "bg-accent", shape: "rounded-[3px]", href: "/harness", fill: home.stats.projects > 0 ? Math.round(((home.stats.projects - home.stats.noBrief) / home.stats.projects) * 100) : 0 })}
      </div>
      {(review || interviews.length > 0) && (
        <section aria-label={t("home.next")} data-stage="home-next" className="flex flex-wrap items-center gap-3 rounded-[14px] border border-warn/40 bg-warn-soft px-4 py-3">
          <Hex tone="amber" className="size-3" />
          <p className="min-w-0 flex-1 text-sm"><span className="font-medium text-warn">{t("home.next")}</span></p>
          {review?.kind === "link" && <Link href={review.href} className={`${btn.primary} rounded-full py-1.5`}>{t(review.label.key, review.label.params)}</Link>}
          {interviews.map((a) => a.kind === "interview" && (
            <button key={a.repo} type="button" disabled={busy} onClick={() => void onMeet(a.repo)} className={`${review ? btn.secondary : btn.primary} rounded-full py-1.5`}>{t(a.label.key, a.label.params)}</button>
          ))}
        </section>
      )}
      {/* D-631: one column that may shrink below its titles on a phone; two side by side from tablet width */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section aria-label={t("home.queue.waiting")} className="rounded-[14px] border border-line bg-panel p-1.5">
          <p className="flex items-center gap-2 px-3 pb-1 pt-2 text-xs font-medium text-warn">{t("home.queue.waiting")}<span className="tabular-nums text-faint">{counts.waiting}</span></p>
          {waiting.length > 0 ? <ul>{waiting.map((x) => row(x, false))}</ul> : <p className="px-3 pb-3 pt-1 text-sm text-mute">{t("home.queue.calm")}</p>}
          {counts.waiting > waiting.length && <p className="px-3 pb-2 pt-1 text-xs text-faint">{t("home.queue.more", { n: counts.waiting - waiting.length })}</p>}
        </section>
        <section aria-label={t("home.queue.running")} className="rounded-[14px] border border-line bg-panel p-1.5">
          <p className="flex items-center gap-2 px-3 pb-1 pt-2 text-xs font-medium text-info">{t("home.queue.running")}<span className="tabular-nums text-faint">{counts.running}</span></p>
          {running.length > 0 ? <ul>{running.map((x) => row(x, true))}</ul> : <p className="px-3 pb-3 pt-1 text-sm text-mute">{t("home.queue.idle")}</p>}
        </section>
      </div>
    </div>
  );
}
