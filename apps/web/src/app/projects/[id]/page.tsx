import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { STATE_TONE, stateLabel } from "../../../components/project-card";
import { ProjectFrameView } from "../../../components/project-frame";
import { ProjectTechnical } from "../../../components/project-technical";
import { Live } from "../../../components/live";
import { Shell } from "../../../components/shell";
import { StatusBadge, btn, card } from "../../../components/ui";
import { ProjectTaskRows } from "../../../components/project-tasks";
import { getT } from "../../../i18n/server";
import type { Key } from "../../../i18n/t";
import { pageName } from "../../../lib/brand";
import { memoryHref } from "../../../lib/memory-view";
import { projectCards, projectTitle } from "../../../lib/project-cards";
import { rowNote, sideSections } from "../../../lib/side-list";
import { GROUP_LABEL } from "../../../lib/task-groups";
import { projectBriefs } from "../../../lib/server/conversation";
import { db } from "../../../lib/server/db";
import { profileTrials } from "../../../lib/server/evolve";
import { harnessView } from "../../../lib/server/harness";
import { hiddenSets } from "../../../lib/server/hidden";
import { memoryOverview } from "../../../lib/server/memory";
import { pageCtx, requestList } from "../../../lib/server/page";
import { profileView } from "../../../lib/server/profile";
import { projectFrame } from "../../../lib/server/project-frame";
import { UUID } from "../../../lib/server/sql";
import { workspaceList } from "../../../lib/server/workspace-list";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const [{ id }, c, t] = await Promise.all([params, pageCtx(), getT()]);
  const r = UUID.test(id) ? (await harnessView(db(), c.uid, c.org)).repos.find((x) => x.id === id) : undefined;
  return { title: pageName(r ? projectTitle(r.full_name, t("nav.projects")) : t("nav.projects")) };
}

const MEMORY_SHOWN = 12;
const COLS: Record<number, string> = { 2: "md:grid-cols-2", 3: "md:grid-cols-3" };

// D-875 (Simo 3.12.2026): a project's own page, in words a person reads — what it is and where it stands, its tasks and
// verdicts, its frame first (the brief, the rules, the agent profile, when a task is done: D-850's blocks at the
// everyday size), then its tasks, what Harnova remembers about it, and the technical side folded at the end (the same as /harness?repo=<id>).
// The data are the sources the projects page already read; nothing new is stored.
export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const c = await pageCtx();
  const t = await getT();
  const all = await harnessView(db(), c.uid, c.org);
  const r = all.repos.find((x) => x.id === id);
  if (!r) notFound();
  const [frame, briefs, tasks, memory, profile, hidden, trials, whole] = await Promise.all([
    projectFrame(db(), c.uid, c.org, id), projectBriefs(db(), c.org), requestList(c.uid, c.org, t.lang), memoryOverview(db(), c.uid, c.org),
    profileView(db(), c.uid, c.org, id), hiddenSets(db(), c.uid, id), profileTrials(db(), c.uid, c.org),
    // D-883: the project's own tasks come from the whole list, so the older ones are here too (the everyday list is the
    // newest 100 rows of all projects; the card's state above still reads that one, like Home and the projects page)
    workspaceList(db(), c.uid, c.org, t, new Date(), { all: true }),
  ]);
  const approved = briefs.some((b) => b.id === id && b.brief);
  const [p] = projectCards([r], new Map([[id, frame.brief?.product ?? null]]), new Set(approved ? [id] : []), tasks);
  if (!p) notFound();
  const mine = whole.filter((x) => x.project === id);
  // D-881: every row of a group goes to its list, which shows the done ones a few at a time and opens the rest on a click
  const sections = sideSections(mine, { allDone: true });
  const notes = memory.items.filter((m) => m.scope === "project" && m.repo_id === id && (m.status === "active" || m.status === "pending"));
  return (
    <Shell current="harness" waiting={c.waiting}>
      <p className="text-sm"><Link href="/harness" className="text-mute underline-offset-4 hover:text-ink hover:underline">← {t("projects.back")}</Link></p>
      <header className="mt-2 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-2xl font-semibold tracking-tight">{p.name}</h1>
            <StatusBadge tone={STATE_TONE[p.state]} label={stateLabel(t, p.state)} />
          </div>
          <p className="mt-0.5 font-mono text-xs text-faint">{p.fullName}</p>
        </div>
        {p.state === "meet"
          ? <Link href="/home" className={btn.primary}>{t("home.act.meet", { name: p.name })}</Link>
          : <Link href={`/?repo=${id}`} className={btn.primary}>{t("projects.newTask")}</Link>}
      </header>
      {/* the frame says what the project is first; without an approved brief, one line says how to change that */}
      {!frame.brief && <p className="mt-4 max-w-3xl text-base text-mute">{t("projects.aboutNone")}</p>}
      <div className="mt-6"><ProjectFrameView frame={frame} t={t} size="page" /></div>

      <section aria-labelledby="pj-tasks" className="mt-10">
        <h2 id="pj-tasks" className="font-display text-lg font-semibold">{t("projects.tasks")}</h2>
        <p className="text-sm text-mute">{t("projects.tasksLead")}</p>
        {mine.length === 0 ? <p className={`${card} mt-3 p-4 text-sm text-mute`}>{t("projects.noTasks")}</p> : (
          <div className={`mt-3 grid gap-4 ${COLS[sections.length] ?? ""}`}>
            {sections.map((s) => (
              <div key={s.id} className={`${card} min-w-0 p-2`}>
                <h3 className="flex items-center gap-2 px-2 pt-1 pb-1 text-xs font-medium text-mute">
                  <span className="flex-1">{t(GROUP_LABEL[s.id] as Key)}</span>
                  <span className={`tabular-nums ${s.id === "waiting" ? "text-warn" : "text-faint"}`}>{s.items.length}</span>
                </h3>
                <ProjectTaskRows fold={s.id === "done"} rows={s.items.map((x) => ({ id: x.id, href: x.href, text: x.text, tone: x.tone, label: x.label, ago: x.ago, ...(x.when ? { when: x.when } : {}), note: rowNote(x.label, s.id, "", t) }))} />
              </div>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="pj-memory" className="mt-10">
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 id="pj-memory" className="font-display text-lg font-semibold">{t("projects.memory")}</h2>
          <Link href="/memory" className="ml-auto text-sm text-accent underline-offset-4 hover:underline">{t("projects.memoryAll")}</Link>
        </div>
        <p className="text-sm text-mute">{t("projects.memoryLead")}</p>
        {notes.length === 0 ? <p className={`${card} mt-3 p-4 text-sm text-mute`}>{t("projects.memoryNone")}</p> : (
          <ul className={`${card} mt-3 divide-y divide-line`}>
            {notes.slice(0, MEMORY_SHOWN).map((m) => (
              <li key={m.id}>
                <Link href={memoryHref({ view: "list", filter: "all", q: "", id: null }, { id: m.id })} className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-raised">
                  <span className="min-w-0 flex-1 text-sm">{m.text}</span>
                  <span className="shrink-0 text-xs text-mute">{t(`mem.kind.${m.kind}` as Key)}</span>
                  {m.status === "pending" && <span className="shrink-0 rounded-md bg-warn-soft px-1.5 py-0.5 text-xs text-warn">{t("mem.status.pending")}</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <details className={`${card} mt-10 p-5`}>
        <summary className="cursor-pointer">
          <span className="font-display text-base font-semibold">{t("projects.technical")}</span>
          <span className="mt-0.5 block text-sm text-mute">{t("projects.technicalLead")}</span>
        </summary>
        <div className="mt-4"><ProjectTechnical t={t} r={r} profile={profile} hidden={hidden} trials={trials[id] ?? []} owner={c.role === "owner"} showStatus /></div>
      </details>
      <Live topic={`org:${c.org}:board`} since={new Date().toISOString()} realtime={c.realtime} />
    </Shell>
  );
}
