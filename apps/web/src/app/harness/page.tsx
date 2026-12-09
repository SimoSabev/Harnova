import type { Metadata } from "next";
import Link from "next/link";
import { hiddenSets } from "../../lib/server/hidden";
import { ProjectCardView } from "../../components/project-card";
import { ProjectTechnical } from "../../components/project-technical";
import { projectCards } from "../../lib/project-cards";
import { Live } from "../../components/live";
import { Shell } from "../../components/shell";
import { StatusBadge, btn, card } from "../../components/ui";
import { rich } from "../../i18n/rich";
import { getT } from "../../i18n/server";
import { proposalStatus } from "../../lib/harness-view";
import { pageTitle } from "../../lib/inbox";
import { db } from "../../lib/server/db";
import { harnessView } from "../../lib/server/harness";
import { learnCards, profileTrials } from "../../lib/server/evolve";
import type { LearnCard } from "@mandat/contract";
import { profileView } from "../../lib/server/profile";
import type { ProfileView } from "../../lib/server/profile";
import type { T } from "../../i18n/t";
import { pageCtx, requestList } from "../../lib/server/page";
import { projectBriefs } from "../../lib/server/conversation";
import { projectFrames } from "../../lib/server/project-frame";
import type { ProjectFrame } from "../../lib/server/project-frame";
import { UUID } from "../../lib/server/sql";
import { ProjectFrameView } from "../../components/project-frame";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const [c, t] = await Promise.all([pageCtx(), getT()]);
  return { title: `${t("nav.projects")} · ${pageTitle(c.waiting, t.lang)}` };
}

// D-875 (Simo 3.12.2026): the projects page is cards — the name, the state, one line of what the project is, the last
// task — each opening the project's own page (/projects/<id>). /harness?repo=<id> stays the one-project view the stage
// opens (D-850), as it was.
// D-384: the projects page — each repo with its rules; the profile and hidden tests stay under "Advanced".
// §8.2 / D-298: the auto-harness. The scanner reads the repo WITHOUT an LLM and proposes .mandat.yml; every field says
// where it came from; the owner approves with a fresh TOTP code. The approved rules are what Mandat checks against.
export default async function HarnessPage({ searchParams }: { searchParams: Promise<{ repo?: string | string[] }> }) {
  const c = await pageCtx();
  const t = await getT();
  const lang = t.lang;
  const all = await harnessView(db(), c.uid, c.org);
  // D-850: /harness?repo=<id> is one project's page (the stage opens it); an unknown id shows them all
  const asked = (await searchParams).repo;
  const one = typeof asked === "string" && UUID.test(asked) && all.repos.some((r) => r.id === asked) ? asked : null;
  const v = one ? { ...all, repos: all.repos.filter((r) => r.id === one) } : all;
  const cards = await learnCards(db(), c.uid, c.org);
  // D-600: every project goes through its interview before its first task — say where each one is
  const briefs = new Map((await projectBriefs(db(), c.org)).map((b) => [b.id, b.brief]));
  // D-1090: every project's frame in one transaction (before: one each)
  const frames: Map<string, ProjectFrame> = await projectFrames(db(), c.uid, c.org, v.repos.map((r) => r.id));
  if (!one) {
    const tasks = await requestList(c.uid, c.org, lang);
    const shown = projectCards(all.repos, new Map([...frames].map(([id, f]) => [id, f.brief?.product ?? null])), new Set([...briefs].filter(([, ok]) => ok).map(([id]) => id)), tasks);
    return (
      <Shell current="harness" waiting={c.waiting} wide>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-2xl font-semibold tracking-tight">{t("nav.projects")}</h1>
          <Link href="/projects/add" className={`${btn.secondary} ml-auto`}>+ {t("add.title")}</Link>
        </div>
        <p className="mt-1 max-w-2xl text-sm text-mute presenting:hidden">{t("projects.intro")}</p>
        <div className="presenting:hidden"><Cards t={t} cards={cards} /></div>
        {all.repos.length === 0 && <p className={`${card} mt-6 p-5 text-sm`}>{rich(t("common.noRepo"), { cmd: <code className="font-mono">pnpm local</code> })}</p>}
        <section aria-label={t("nav.projects")} className="mt-6">
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {/* D-849: a room sees only the projects with an approved brief */}
            {shown.map((x) => <li key={x.id} className={`min-w-0 ${briefs.get(x.id) ? "" : "presenting:hidden"}`}><ProjectCardView c={x} t={t} /></li>)}
          </ul>
        </section>
        <Live topic={`org:${c.org}:board`} since={new Date().toISOString()} realtime={c.realtime} />
      </Shell>
    );
  }
  const profiles = new Map<string, ProfileView>();
  for (const r of v.repos) profiles.set(r.id, await profileView(db(), c.uid, c.org, r.id));
  const hidden = new Map<string, Awaited<ReturnType<typeof hiddenSets>>>();
  for (const r of v.repos) hidden.set(r.id, await hiddenSets(db(), c.uid, r.id));
  const trials = await profileTrials(db(), c.uid, c.org);
  return (
    <Shell current="harness" waiting={c.waiting}>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-display text-2xl font-semibold tracking-tight">{t("nav.projects")}</h1>
        <Link href="/projects/add" className={`${btn.secondary} ml-auto`}>+ {t("add.title")}</Link>
      </div>
      <p className="mt-1 max-w-2xl text-sm text-mute presenting:hidden">{t("harness.intro")}</p>
      <div className="presenting:hidden"><Cards t={t} cards={cards} /></div>
      {v.repos.length === 0 && <p className={`${card} mt-6 p-5 text-sm`}>{rich(t("common.noRepo"), { cmd: <code className="font-mono">pnpm local</code> })}</p>}
      {v.repos.map((r) => {
        const p = r.proposal;
        const st = p ? proposalStatus(p.status, lang) : null;
        return (
          // D-849: a room sees only the projects with an approved brief
          <section key={r.id} aria-labelledby={`r-${r.id}`} className={`${card} mt-6 p-5 ${briefs.get(r.id) ? "" : "presenting:hidden"}`}>
            <div className="flex flex-wrap items-center gap-3">
              <h2 id={`r-${r.id}`} className="font-mono text-base font-semibold presenting:text-2xl">{r.full_name}</h2>
              {st && <StatusBadge tone={st.tone} label={st.label} />}
              {r.harness_stale && <StatusBadge tone="red" label={t("harness.stale")} />}
              {briefs.get(r.id) ? <StatusBadge tone="green" label={t("harness.briefOk")} /> : <StatusBadge tone="amber" label={t("harness.briefMissing")} />}
              {!briefs.get(r.id) && <Link href="/home" className={`${btn.primary} ml-auto`}>{t("home.act.meet", { name: r.full_name })}</Link>}
            </div>
            {/* D-850: the frame — brief, rules, profile, plan — first, readable from a room */}
            {/* (only while Harnova is shown to a room: everyday work keeps this page as it was) */}
            {frames.get(r.id) && <div className="hidden presenting:block"><ProjectFrameView frame={frames.get(r.id) as ProjectFrame} t={t} /></div>}
            <div className="presenting:hidden">
              <ProjectTechnical t={t} r={r} profile={profiles.get(r.id)} hidden={hidden.get(r.id) ?? []} trials={trials[r.id] ?? []} owner={c.role === "owner"} />
            </div>
          </section>
        );
      })}
      <Live topic={`org:${c.org}:board`} since={new Date().toISOString()} realtime={c.realtime} />
    </Shell>
  );
}

/** E9e (D-645, PRD 6.11 p. 6): a model's VERIFIED share fell week on week; the person decides */
function Cards({ t, cards }: { t: T; cards: LearnCard[] }) {
  if (cards.length === 0) return null;
  const pct = (x: number) => String(Math.round(x * 100));
  return (
    <section aria-label={t("learn.cards.title")} className={`${card} mt-6 p-5`}>
      <h2 className="text-sm font-medium">{t("learn.cards.title")}</h2>
      <ul className="mt-2 space-y-1 text-sm">
        {cards.map((x) => (
          <li key={`${x.model}|${x.week}`}>{t("learn.card.regression", { model: x.model, share: pct(x.share), prev: pct(x.prev_share), week: x.week, n: x.tasks, pn: x.prev_tasks })}</li>
        ))}
      </ul>
    </section>
  );
}

