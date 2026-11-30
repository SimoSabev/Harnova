import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { HomeDashboard } from "../../components/home-dashboard";
import { Shell } from "../../components/shell";
import { getT } from "../../i18n/server";
import { homeBrief, homeQueue } from "../../lib/home";
import { pageTitle } from "../../lib/inbox";
import { agentsView } from "../../lib/server/connections";
import { accountLimits, projectBriefs } from "../../lib/server/conversation";
import { db } from "../../lib/server/db";
import { canAct, pageCtx, requestList } from "../../lib/server/page";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const [c, t] = await Promise.all([pageCtx(), getT()]);
  return { title: pageTitle(c.waiting, t.lang) };
}

// D-809 (Simo 30.11.2026): Home — the dashboard of the day (D-619) on its own page. The tasks page is the chat: the list on
// the left and, with nothing open, a clean new task.
export default async function HomePage() {
  const c = await pageCtx();
  const t = await getT();
  const [briefs, tasks, v] = await Promise.all([projectBriefs(db(), c.org), requestList(c.uid, c.org, t.lang), accountLimits(db(), c.org).then((l) => agentsView(t.lang, process.env, l))]);
  // D-393: nothing can run yet and the first-run page was never finished → open it
  if (v.local && v.agents.length === 0 && !v.prefs.onboarded) redirect("/welcome");
  const queue = homeQueue(tasks);
  const home = { ...homeBrief({ waiting: queue.counts.waiting, running: queue.counts.running, projects: briefs, firstWaiting: queue.waiting[0]?.href ?? null, firstReview: canAct(c.role) ? (tasks.find((x) => x.review)?.href ?? null) : null }), queue };
  const first = v.agents[0] ?? null;
  const model = first ? ((v.prefs.defaultAgent === first.id ? v.prefs.defaultModel : null) ?? first.defaultModel) : null;
  return (
    <Shell current="home" waiting={c.waiting} wide>
      <HomeDashboard home={home} agent={first?.id ?? null} model={model} />
    </Shell>
  );
}
