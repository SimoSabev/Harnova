import type { Metadata } from "next";
import Link from "next/link";
import type { MemoryItem } from "@mandat/contract";
import { memoryGraph } from "@mandat/memory";
import { AddMemory, MemoryEditor, TidyMemory, UndoSleep } from "../../components/memory-actions";
import { MemoryGraphView } from "../../components/memory-graph";
import { MemoryThreads } from "../../components/memory-threads";
import { MemoryClusters, MemoryTime } from "../../components/memory-views";
import { Shell } from "../../components/shell";
import { Hex, card, label } from "../../components/ui";
import { getT } from "../../i18n/server";
import type { T } from "../../i18n/t";
import { pageName } from "../../lib/brand";
import { MEMORY_FILTERS, MEMORY_VIEWS, memoryHref, parseMemoryQuery, visibleMemories } from "../../lib/memory-view";
import type { MemoryQuery } from "../../lib/memory-view";
import { ago } from "../../lib/status";
import type { Tone } from "../../lib/status";
import { db } from "../../lib/server/db";
import { memoryAsOfWeb, memoryExposuresWeb, memoryHistoryWeb, memoryOverview, staleMemoriesWeb } from "../../lib/server/memory";
import { canAct, pageCtx } from "../../lib/server/page";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: pageName((await getT())("mem.title")) };
}

const TONE: Record<MemoryItem["status"], Tone> = { active: "green", pending: "amber", trial: "blue", rejected: "gray", invalid: "gray", archived: "gray" };
const chip = "rounded-full px-3 py-1 text-sm text-mute hover:bg-raised hover:text-ink aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent-text";

function Row({ m, q, t, repos, now, stale }: { m: MemoryItem; q: MemoryQuery; t: T; repos: Record<string, string>; now: Date; stale: boolean }) {
  return (
    <li>
      <Link href={memoryHref(q, { id: m.id })} aria-current={q.id === m.id ? "page" : undefined}
        className="flex items-start gap-2 rounded-lg p-2 text-sm hover:bg-raised aria-[current=page]:bg-accent-soft">
        <Hex tone={TONE[m.status]} className="mt-1.5 h-2 w-2.5" />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2">{m.text}</span>
          <span className="block text-[11px] text-mute">
            {t(`mem.kind.${m.kind}`)} · {m.scope === "project" && m.repo_id ? repos[m.repo_id] ?? t("mem.project") : t("mem.filter.mine")}
            {m.status !== "active" && ` · ${t(`mem.status.${m.status}`)}`}{m.pinned && ` · ${t("mem.pinned")}`} · {ago(m.created_at, now, t.lang)}
            {stale && <span className="text-warn"> · {t("mem.stale")}</span>}
          </span>
        </span>
      </Link>
    </li>
  );
}

// D-400: the memory menu. Left: what Mandat remembers (list or links), searchable and filtered; right: the chosen memory —
// where it came from, its history, and changing it. On top: what memory costs in tokens.
export default async function MemoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await pageCtx();
  const t = await getT();
  const q = parseMemoryQuery(await searchParams);
  const o = await memoryOverview(db(), c.uid, c.org);
  // round 2: ?at= shows the memory as it was at the end of that day (read only); today it is checked against the repo
  const [past, stale] = await Promise.all([q.at ? memoryAsOfWeb(db(), c.uid, c.org, q.at) : null, q.at ? ({} as Record<string, string[]>) : staleMemoriesWeb(db(), c.uid, c.org)]);
  const shown = visibleMemories(past ?? o.items, q);
  const sel = q.id ? o.items.find((m) => m.id === q.id) ?? null : null;
  const [history, shownIn] = sel ? await Promise.all([memoryHistoryWeb(db(), c.uid, c.org, sel.id), memoryExposuresWeb(db(), c.uid, c.org, sel.id)]) : [[], []];
  // ML3: the task exposures with a verdict (a trial the coin held back was not in front of the agent)
  const judged = shownIn.filter((e) => e.task_id && e.outcome && e.slot !== "held");
  const now = new Date();
  const repoList = Object.entries(o.repos).map(([id, name]) => ({ id, name }));
  const canEdit = (m: MemoryItem) => m.scope === "user" || canAct(c.role);
  const replacedBy = sel?.superseded_by ? o.items.find((m) => m.id === sel.superseded_by) : undefined;
  return (
    <Shell current="memory" waiting={c.waiting} full>
      <div className="flex flex-wrap items-end justify-between gap-4 pb-3">
        <div className="max-w-3xl">
          <h1 className="font-display text-2xl font-semibold tracking-tight">{t("mem.title")}</h1>
          <p className="mt-1 text-sm text-mute">{t("mem.intro")}</p>
        </div>
        <TidyMemory />
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 pb-4 text-xs text-mute">
        <li>{t("mem.stat.core", { tokens: o.tokens.core, fill: o.tokens.fill })}</li>
        <li>{t("mem.stat.all", { tokens: o.tokens.all })}</li>
        <li>{o.usage.runs > 0 ? t("mem.stat.perTask", { avg: o.usage.avg, saved: o.usage.saved_pct }) : t("mem.stat.noTasks")}</li>
        {o.pending > 0 && <li className="text-warn">{t("mem.stat.pending", { n: o.pending })}</li>}
      </ul>
      {/* ML1: the loop — how often memory was in front of a task and how often its agent said it helped */}
      <p data-stage="memory-loop" className="-mt-2 pb-4 text-xs text-mute">
        <span className="font-medium text-ink">{t("mem.loop.title")}</span>{" "}
        {o.loop.tasks > 0 ? t("mem.loop.stats", { shown: o.loop.shown, tasks: o.loop.tasks, cited: o.loop.cited, pct: o.loop.citedPct }) : t("mem.loop.none")}
        {/* ML3: what the loop did this week, and how often memory helped where it was */}
        {(o.loop.week.learned + o.loop.week.promoted + o.loop.week.demoted > 0 || o.loop.tasks > 0) && (
          <> · {t("mem.loop.week", { learned: o.loop.week.learned, promoted: o.loop.week.promoted, demoted: o.loop.week.demoted, helped: o.loop.helpedPct })}</>
        )}
      </p>
      {/* ML3 (AC-3.6): the newest bench ablation — the same repeated trap with memory and without it */}
      {o.ablation && (
        <p data-stage="memory-ablation" className={`-mt-3 pb-4 text-xs ${o.ablation.better ? "text-mute" : "text-warn"}`}>
          <span className="font-medium text-ink">{t("mem.ablation.title")}</span>{" "}
          {t("mem.ablation.stats", { with: o.ablation.with.rounds, without: o.ablation.without.rounds, usdWith: o.ablation.with.usd.toFixed(2), usdWithout: o.ablation.without.usd.toFixed(2) })}
          {" · "}{o.ablation.better ? t("mem.ablation.better") : t("mem.ablation.worse")}{" · "}{ago(o.ablation.at, now, t.lang)}
        </p>
      )}
      {/* ML4: the night sleeps of memory — what each did, with one "undo" for a whole sleep */}
      {o.sleeps.length > 0 && (
        <details data-stage="memory-sleeps" className="-mt-2 pb-4 text-xs text-mute">
          <summary className="cursor-pointer font-medium text-ink">{t("mem.sleep.title", { n: o.sleeps.length })}</summary>
          <ol className="mt-2 space-y-1">
            {o.sleeps.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2">
                <span>{ago(s.at, now, t.lang)} · {o.repos[s.repo_id] ?? s.repo_id.slice(0, 8)} · {t(`mem.sleep.status.${s.status}`)}</span>
                {s.status !== "refused" && <span>· {t("mem.sleep.counts", { generalized: s.counts.generalized ?? 0, moves: s.counts.moves ?? 0, stale: s.counts.stale ?? 0 })}</span>}
                {s.status === "refused" && s.reason && <span className="text-warn">· {s.reason}</span>}
                {s.status === "applied" && canAct(c.role) && <UndoSleep id={s.id} />}
              </li>
            ))}
          </ol>
        </details>
      )}
      <div className="grid min-h-0 flex-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div data-stage="memory" className="flex min-h-0 flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <nav aria-label={t("mem.views")} className="flex gap-1">
              {MEMORY_VIEWS.map((v) => <Link key={v} className={chip} href={memoryHref(q, { view: v })} aria-current={q.view === v ? "page" : undefined}>{t(`mem.view.${v}`)}</Link>)}
            </nav>
            <nav aria-label={t("mem.filters")} className="flex flex-wrap gap-1">
              {MEMORY_FILTERS.map((f) => (
                <Link key={f} className={chip} href={memoryHref(q, { filter: f, id: null })} aria-current={q.filter === f ? "page" : undefined}>{t(`mem.filter.${f}`)}</Link>
              ))}
            </nav>
            <form action="/memory" method="get" className="min-w-48 flex-1">
              {q.view !== "list" && <input type="hidden" name="view" value={q.view} />}
              {q.filter !== "all" && <input type="hidden" name="f" value={q.filter} />}
              {q.at && <input type="hidden" name="at" value={q.at} />}
              <input name="q" defaultValue={q.q} placeholder={t("mem.search")} aria-label={t("mem.search")} className="block w-full rounded-lg border border-line-strong bg-canvas px-3 py-1.5 text-sm" />
            </form>
            <form action="/memory" method="get" className="flex items-center gap-2 text-xs text-mute">
              {q.view !== "list" && <input type="hidden" name="view" value={q.view} />}
              {q.filter !== "all" && <input type="hidden" name="f" value={q.filter} />}
              <label className="flex items-center gap-2">
                {t("mem.asOf.label")}
                <input type="date" name="at" defaultValue={q.at ?? ""} max={now.toISOString().slice(0, 10)} className="rounded-lg border border-line-strong bg-canvas px-2 py-1 text-sm text-ink" />
              </label>
              <button type="submit" className={chip}>{t("mem.asOf.show")}</button>
            </form>
          </div>
          {q.at && (
            <p role="status" className="rounded-lg bg-accent-soft px-3 py-2 text-sm text-accent-text">
              {t("mem.asOf.banner", { date: q.at })} <Link className="underline" href={memoryHref(q, { at: null })}>{t("mem.asOf.today")}</Link>
            </p>
          )}
          {o.items.length === 0 ? (
            <p className={`${card} p-6 text-sm text-mute`}>{t("mem.empty")}</p>
          ) : shown.length === 0 ? (
            <p className="text-sm text-mute">{t("mem.none")}</p>
          ) : q.view === "threads" ? (
            <div className="space-y-2">
              <MemoryThreads graph={memoryGraph(shown, o.repos)} hrefs={Object.fromEntries(shown.map((m) => [m.id, memoryHref(q, { id: m.id })]))} selected={q.id} label={t("mem.graph.label")} youLabel={t("mem.graph.you")} pauseLabel={t("mem.threads.pause")} playLabel={t("mem.threads.play")} />
              <p className="text-xs text-mute">{t("mem.graph.legend")}</p>
            </div>
          ) : q.view === "time" ? (
            <MemoryTime items={shown} href={(id) => memoryHref(q, { id })} t={t} />
          ) : q.view === "clusters" ? (
            <MemoryClusters items={shown} href={(id) => memoryHref(q, { id })} t={t} />
          ) : q.view === "graph" ? (
            <div className="space-y-2">
              <MemoryGraphView graph={memoryGraph(shown, o.repos)} selected={q.id} href={(id) => memoryHref(q, { id })} youLabel={t("mem.graph.you")} label={t("mem.graph.label")} />
              <p className="text-xs text-mute">{t("mem.graph.legend")}</p>
            </div>
          ) : (
            <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
              {shown.map((m) => <Row key={m.id} m={m} q={q} t={t} repos={o.repos} now={now} stale={m.id in stale} />)}
            </ul>
          )}
        </div>
        <aside className="flex flex-col gap-4">
          <section className={`${card} p-4`}>
            <h2 className={label}>{t("mem.add.title")}</h2>
            <div className="mt-3"><AddMemory repos={repoList} canProject={canAct(c.role)} /></div>
          </section>
          <section className={`${card} p-4`} aria-live="polite">
            {sel ? (
              <div className="space-y-3">
                <p className="text-xs text-mute">
                  {t(`mem.status.${sel.status}`)} · {t(`mem.kind.${sel.kind}`)} · {t(`mem.source.${sel.source}`)}{sel.basis && ` (${t(`mem.basis.${sel.basis}`)})`}
                </p>
                {sel.status === "trial" && <p className="rounded-lg bg-accent-soft px-3 py-2 text-xs text-accent-text">{t("mem.trial.badge")}</p>}
                {sel.provenance.task_id && <p className="text-xs"><Link className="underline" href={`/?task=${sel.provenance.task_id}`}>{t("mem.detail.task", { task: sel.provenance.task_id })}</Link></p>}
                {sel.provenance.learned_from && <p className="text-xs text-mute">{t(`mem.learned.${sel.provenance.learned_from}`)}{sel.provenance.evidence?.[0] && <> · <span className="font-mono">{sel.provenance.evidence[0]}</span></>}</p>}
                {sel.provenance.anchor && Object.keys(sel.provenance.anchor.files).length > 0 && (
                  <p className="text-xs text-mute">{t("mem.detail.anchor", { commit: sel.provenance.anchor.commit.slice(0, 7) })}: <span className="font-mono">{Object.keys(sel.provenance.anchor.files).join(", ")}</span></p>
                )}
                {sel.entities.length > 0 && <p className="text-xs text-mute">{t("mem.detail.about")}: <span className="font-mono">{sel.entities.join(", ")}</span></p>}
                <p className="text-xs text-mute">{t("mem.detail.used", { n: sel.uses })}</p>
                {stale[sel.id] && (
                  <div className="rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">
                    <p className="font-medium">{t("mem.stale.title")}</p>
                    <ul className="mt-1 list-disc pl-4">
                      {(stale[sel.id] ?? []).map((w) => <li key={w}>{w.startsWith("path:") ? t("mem.stale.path", { p: w.slice(5) }) : t("mem.stale.script", { s: w.slice(7) })}</li>)}
                    </ul>
                  </div>
                )}
                {replacedBy && <p className="text-xs"><Link className="underline" href={memoryHref(q, { id: replacedBy.id })}>{t("mem.detail.replaced")}: {replacedBy.text}</Link></p>}
                {canEdit(sel) ? <MemoryEditor key={sel.id} item={sel} canEdit after={memoryHref(q, { id: null })} /> : <p className="text-sm">{sel.text}</p>}
                <div>
                  <h3 className={label}>{t("mem.detail.shown")}</h3>
                  {judged.length > 0 && <p data-stage="memory-utility" className="mt-2 text-xs">{t("mem.detail.utility", { helped: judged.filter((e) => e.helped > 0).length, n: judged.length, harmed: judged.filter((e) => e.harmed).length })}</p>}
                  {shownIn.length === 0 ? (
                    <p className="mt-2 text-xs text-mute">{t("mem.detail.shownNone")}</p>
                  ) : (
                    <ol className="mt-2 space-y-1 text-xs text-mute">
                      {shownIn.map((e, i) => (
                        <li key={i}>
                          {ago(e.at, now, t.lang)} ·{" "}
                          {e.task_id ? <Link className="underline" href={`/?task=${e.task_id}`}>{t("mem.ex.task", { task: e.task_id, n: e.attempt ?? 1 })}</Link> : t("mem.ex.interview")}
                          {" · "}{t(`mem.ex.slot.${e.slot === "session" ? "interview" : e.slot}`)}
                          {e.task_id && <> · {t(`mem.ex.outcome.${e.outcome ?? "running"}`)}</>}
                          {e.cited && <span className="text-accent-text"> · {t("mem.ex.cited")}</span>}
                          {e.helped > 0 && <span className="text-ok"> · {t("mem.ex.helped")}</span>}
                          {e.harmed && <span className="text-warn"> · {t("mem.ex.harmed")}</span>}
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
                {history.length > 0 && (
                  <div>
                    <h3 className={label}>{t("mem.detail.history")}</h3>
                    <ol className="mt-2 space-y-1 text-xs text-mute">
                      {history.map((e, i) => (
                        <li key={i}>
                          {ago(e.at, now, t.lang)} · {t(`mem.ev.${e.action as "created"}`)} · {t(`mem.actor.${e.actor.startsWith("human:") ? "human" : (e.actor as "agent")}`)}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-sm text-mute">{t("mem.select")}</p>
            )}
          </section>
        </aside>
      </div>
    </Shell>
  );
}
