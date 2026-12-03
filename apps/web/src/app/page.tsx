import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { untestedOf } from "@mandat/core";
import { LiveTask } from "../components/live-task";
import { TaskDetails, TaskShots } from "../components/task-details";
import { Shell } from "../components/shell";
import { NewTask, TaskList } from "../components/workspace";
import { SidePane } from "../components/side-pane";
import { cookies } from "next/headers";
import { SIDE_COOKIE, parseSide } from "../lib/side-pane";

import { getT } from "../i18n/server";
import { agentName, switchTargets } from "../lib/agents";
import type { TaskAgent } from "../lib/agents";
import { pageTitle } from "../lib/inbox";
import { taskFeed } from "../lib/server/chat-feed";
import { db } from "../lib/server/db";
import { agentsView } from "../lib/server/connections";
import { canAct, pageCtx, requestList } from "../lib/server/page";
import { repos, taskDetail } from "../lib/server/queries";
import { projectsWithTasks } from "../lib/server/workspace-list";
import { listProjects } from "../lib/side-list";
import { twinView } from "../lib/server/twin";
import { accountLimits, conversationFeed, projectBriefs } from "../lib/server/conversation";
import { homeQueue } from "../lib/home";
import { sessionOf } from "../lib/server/workbench";
import { taskProjects } from "../lib/projects";
import { askedAgent, showChat } from "../lib/chat";
import { authMode } from "../lib/server/auth";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const [c, t] = await Promise.all([pageCtx(), getT()]);
  return { title: pageTitle(c.waiting, t.lang) };
}

// The workspace (chat-first): the tasks on the left like conversations; the chosen one in the middle — the one page of a
// task (D-386: /tasks/:id redirects here); no task chosen → a clean new chat (D-809: the dashboard is on Home, /home).
export default async function WorkspacePage({ searchParams }: { searchParams: Promise<{ task?: string | string[]; text?: string | string[]; chat?: string | string[]; repo?: string | string[]; agent?: string | string[] }> }) {
  const c = await pageCtx();
  const t = await getT();
  const sp = await searchParams;
  const q = sp.task;
  // E9a: "Make a task" from a night question prefills the text (it used to open /tasks/new, D-384)
  const prefill = typeof sp.text === "string" ? sp.text.slice(0, 4000) : "";
  const selected = typeof q === "string" && /^t_[a-z0-9_]{1,40}$/.test(q) ? q : null;
  // D-531: the open conversation of "Ask first" (?chat=c_…) survives a reload
  const chatId = !selected && typeof sp.chat === "string" && /^c_[a-z0-9_]{1,40}$/.test(sp.chat) ? sp.chat : null;
  // D-824: a new task in the project asked for (the stage types its task in the live task's own project)
  const askedRepo = !selected && !chatId && typeof sp.repo === "string" && /^[0-9a-f-]{36}$/.test(sp.repo) ? sp.repo : null;
  // D-851: and with the agent asked for (the stage types its task with the live task's own agent)
  const asked = !selected && !chatId ? askedAgent(sp.agent) : null;
  const [projects, initial, d, sess, twin, chat, briefs, withTasks] = await Promise.all([
    repos(db(), c.uid, c.org),
    selected ? taskFeed(db(), c.uid, c.org, selected, -1) : null,
    selected ? taskDetail(db(), c.uid, c.org, c.role, selected) : null,
    selected ? sessionOf(db(), c.uid, c.org, selected) : null,
    selected ? twinView(db(), c.uid, c.org, selected) : null,
    chatId ? conversationFeed(db(), c.uid, c.org, chatId, -1) : null,
    projectBriefs(db(), c.org),
    projectsWithTasks(db(), c.uid, c.org),
  ]);
  // D-624: the list is built once per request; the frame's badge counts its waiting rows
  const tasks = await requestList(c.uid, c.org, t.lang);
  // D-883: the list's picker names every project that has tasks — the list itself is the newest rows only
  const listed = listProjects([...projects.filter((p) => withTasks.has(p.id)).map((p) => ({ project: p.id, projectName: p.full_name })), ...tasks]);
  // D-619: the side bar's badge counts the list's own groups; D-809: the dashboard itself is on Home
  const queue = homeQueue(tasks);
  const side = parseSide((await cookies()).get(SIDE_COOKIE)?.value);
  // D-393: the remembered default first; nothing can run yet and the first-run page was never finished → open it
  let preferredModel: string | null = null;
  // D-612: which accounts are out of their subscription limit, so the box and the conversation say it; D-785: the task
  // page names its agent the same way (the account's email), so it is read for a task too
  const v = await agentsView(t.lang, process.env, await accountLimits(db(), c.org));
  const agents: TaskAgent[] = v.agents;
  if (!initial) {
    if (v.local && v.agents.length === 0 && !v.prefs.onboarded) redirect("/welcome");
    preferredModel = v.prefs.defaultAgent === agents[0]?.id ? v.prefs.defaultModel : null;
  }
  // D-628: a task its subscription's limit holds can go on now with an account that is not in its own limit
  const held = initial?.task.state === "HELD" && initial.task.wait_reason === "channel_limit" ? initial.task.agent : null;
  const switchTo = held ? switchTargets(agents, held).map((a) => ({ id: a.id, label: a.label })) : [];
  return (
    <Shell current="tasks" waiting={c.waiting} full>
      {/* D-602: the conversations are a column from tablet width up; on a phone they fold above the work */}
      {/* D-620: the list folds away and is as wide as the person drags it */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:gap-0">
        {/* D-846: while Harnova is shown to a room the list of tasks is not on the screen */}
        <div className="contents presenting:hidden">
          <details className="rounded-[10px] border border-line bg-panel px-3 py-2 md:hidden">
            <summary className="cursor-pointer text-sm font-medium">{t("ws.tasks")} · {tasks.length}</summary>
            <div className="mt-2 max-h-[50vh] overflow-y-auto"><TaskList tasks={tasks} selected={initial ? selected : chatId} projects={listed} /></div>
          </details>
          <SidePane initial={side} waiting={queue.counts.waiting}>
            <TaskList tasks={tasks} selected={initial ? selected : chatId} projects={listed} />
          </SidePane>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col md:pl-6 presenting:md:pl-0">
          {initial && d && sess ? (
            <LiveTask key={selected} id={selected as string} initial={initial} canAct={canAct(c.role)} agentName={agentName(initial.task.agent, agents, t.lang)}
              view={{ evidence: d.evidence, diff: c.role === "viewer" ? null : d.diff, diffOmitted: c.role === "viewer" ? null : d.diffOmitted, asks: d.asks, repoId: d.task.repo_id, twin, untested: untestedOf(d.evidence) }}
              shots={<TaskShots d={d} />} details={<TaskDetails d={d} sess={sess} agentName={agentName(d.task.agent, agents, t.lang)} />} switchTo={switchTo} />
          ) : (
            <NewTask key={chatId ?? `${askedRepo ?? "new"}|${asked ?? ""}`} agents={agents} preferredModel={preferredModel} projects={taskProjects(projects, process.env.MANDAT_DEMO_AGENTS === "1")} canAct={canAct(c.role)} initialText={prefill} initialChat={showChat(chat)} initialRepo={askedRepo} initialAgent={asked} unbriefed={briefs.filter((b) => !b.brief).map((b) => b.id)} localApproval={authMode() === "local"} />
          )}
        </div>
      </div>
    </Shell>
  );
}
