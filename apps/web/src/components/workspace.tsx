"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useT } from "../i18n/client";
import { errorText, postJson } from "../lib/client/api";
import type { Tone } from "../lib/status";
import { Hex, Tip, btn } from "./ui";
import { Select } from "./select";
import { ChatThread, useConversation } from "./conversation";
import { ProjectProfile } from "./project-profile";
import { GROUP_LABEL, cleanTitle, groupOf } from "../lib/task-groups";
import type { GroupId } from "../lib/task-groups";
import { DONE_STEP, ListFound, doneShown, filterOn, filterTasks, listProject, listProjects, listSearchUrl, listView, projectSections, rowNote, shortProject, sideSections, titleHit, withOpen } from "../lib/side-list";
import type { ListView } from "../lib/side-list";
import { AgentNames, whenShort } from "./agent-names";
import { InterviewStep } from "./interview-step";
import { openQuestions } from "../lib/interview";
import { NEW_PROJECT, boxAgent, boxRepo, canStartWork, carryText, listStale, projectChoices, sendsOnEnter, shouldBring, withAdded } from "../lib/chat";
import { AddProject } from "./local-access";
import type { AddedProject } from "./add-project-form";
import { isAnswering } from "../lib/conversation-types";
import type { ConversationFeed, ConversationRow } from "../lib/conversation-types";
import { BringReply } from "@mandat/contract";
import { composerHeight } from "../lib/side-pane";
import { presentingAgentLabel, shownProjects } from "../lib/presenting";
import { usePresenting } from "../lib/client/presenting";



// The workspace's left column (the tasks, like the chats of an assistant) and the empty state: one box to start a task.
export interface WsSub { id: string; href: string; text: string; tone: Tone; label: string; ago: string; /** D-874: the short time beside the title (5 min, 6 h) */ when?: string }
/** D-633: a session of the list — a conversation (its tasks are `subs`) or a task on its own — and its project */
export interface WsTask extends WsSub { project: string | null; projectName: string; subs?: WsSub[]; /** D-709: a sealed job waits for the person's review */ review?: boolean; /** D-827: a project's interview */ interview?: boolean }
/** D-393: an agent of the task box with the models it can use (lib/agents.ts taskAgents) */
export interface WsAgent { id: string; label: string; models: string[]; defaultModel: string | null; /** D-612 */ limitedUntil?: string | null | undefined }

// D-633: what is folded in the list, remembered in this browser (a per-viewer convenience; D-874: no project groups),
// sessions with sub-sessions start folded; the session holding the open task is always unfolded
const FOLD_KEY = "harnova.list.fold";
function useFold(): [Record<string, boolean>, (id: string, open: boolean) => void] {
  const [fold, setFold] = useState<Record<string, boolean>>({});
  useEffect(() => {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(FOLD_KEY) ?? "{}");
      if (v && typeof v === "object") setFold(Object.fromEntries(Object.entries(v).filter((e): e is [string, boolean] => typeof e[1] === "boolean")));
    } catch { /* nothing remembered */ }
  }, []);
  const set = (id: string, open: boolean) => setFold((prev) => {
    const next = { ...prev, [id]: open };
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(Object.fromEntries(Object.entries(next).slice(-300)))); } catch { /* kept for this page */ }
    return next;
  });
  return [fold, set];
}

// D-881: the project the list is narrowed to, remembered on this device like the folds above (a per-viewer convenience)
const PROJECT_KEY = "harnova.list.project";
function useListProject(): [string | null, (id: string | null) => void] {
  const [project, setProject] = useState<string | null>(null);
  // before the first paint, so the whole list does not flash ahead of the narrowed one
  useLayoutEffect(() => {
    try { setProject(localStorage.getItem(PROJECT_KEY) || null); } catch { /* nothing remembered */ }
  }, []);
  const set = (id: string | null) => {
    setProject(id);
    try {
      if (id) localStorage.setItem(PROJECT_KEY, id);
      else localStorage.removeItem(PROJECT_KEY);
    } catch { /* kept for this page */ }
  };
  return [project, set];
}

// D-885: by project or in the order of action, remembered on this device like the picker above
const VIEW_KEY = "harnova.list.view";
function useListView(initial: ListView = "projects"): [ListView, (v: ListView) => void] {
  const [view, setView] = useState<ListView>(initial);
  useLayoutEffect(() => {
    try { setView(listView(localStorage.getItem(VIEW_KEY))); } catch { /* nothing remembered */ }
  }, []);
  const set = (v: ListView) => {
    setView(v);
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* kept for this page */ }
  };
  return [view, set];
}

// D-883: with a filter on, the list asks the server, which searches the whole list (the page's own is the newest 100
// rows). The page's rows that match show at once; the server's replace them when they come. A short wait after the last
// key, so a word is one request, not one per letter.
const SEARCH_WAIT_MS = 200;
type Found = { key: string; tasks: WsTask[]; found: number };
function useListSearch(key: string | null, tasks: WsTask[]): { found: Found | null; failed: boolean } {
  const [found, setFound] = useState<Found | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (key === null) return;
    const stop = new AbortController();
    const timer = setTimeout(() => {
      fetch(key, { signal: stop.signal, headers: { accept: "application/json" } })
        .then(async (r) => (r.ok ? ListFound.safeParse(await r.json()) : null))
        .then((p) => {
          if (stop.signal.aborted) return;
          if (p?.success) setFound({ key, tasks: p.data.tasks, found: p.data.found });
          setFailed(p?.success ? null : key);
        })
        .catch(() => { if (!stop.signal.aborted) setFailed(key); });
    }, SEARCH_WAIT_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
    // the page's list is read again when something changes (Live); the search then asks again
  }, [key, tasks]);
  return { found: found !== null && found.key === key ? found : null, failed: key !== null && failed === key };
}

/** D-874: one kind of row everywhere — the title with a short time beside it, the state and the project under it */
export function ListRow({ x, selected, note, small = false }: { x: WsSub; selected: string | null; /** the line under the title; the state by default */ note?: string; small?: boolean }) {
  const title = cleanTitle(x.text);
  return (
    <Link href={x.href} aria-current={selected === x.id ? "page" : undefined} title={`${title} · ${x.ago}`}
      className="group/row flex min-w-0 flex-1 items-start gap-2.5 rounded-md px-2 py-1.5 transition hover:bg-raised aria-[current=page]:bg-raised">
      <Hex tone={x.tone} className={`mt-1.5 ${small ? "size-1.5" : "size-2"}`} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={`min-w-0 flex-1 truncate leading-5 ${small ? "text-xs text-ink/90" : "text-[13px] text-ink"}`}>{title}</span>
          {/* D-879: on the raised row (open or under the pointer) the faint time fell under 4.5:1; there it is the muted colour */}
          {x.when && <span className="shrink-0 text-[11px] leading-5 tabular-nums text-faint group-hover/row:text-mute group-aria-[current=page]/row:text-mute">{x.when}</span>}
        </span>
        <span className="block truncate text-xs leading-4 text-mute">{note ?? x.label}</span>
      </span>
    </Link>
  );
}

function SessionItem({ x, group, selected, fold, setFold, unfold = false, inProject = false }: { x: WsTask; group: GroupId; selected: string | null; fold: Record<string, boolean>; setFold: (id: string, open: boolean) => void; /** D-881: the search found it by one of its parts, so they are in sight */ unfold?: boolean; /** D-885: under its project's heading the row does not repeat the project */ inProject?: boolean }) {
  const t = useT();
  const subs = x.subs ?? [];
  const note = rowNote(x.label, group, inProject ? "" : shortProject(x.projectName), t);
  if (subs.length === 0) return <li className="flex"><ListRow x={x} selected={selected} note={note} /></li>;
  const open = unfold || subs.some((s) => s.id === selected) || (fold[x.id] ?? false);
  return (
    <li>
      <div className="relative flex">
        <ListRow x={x} selected={selected} note={note} />
        {/* D-874: the parts of a conversation fold from the row's right edge, so every row starts at the same place */}
        <button type="button" aria-expanded={open} aria-label={t(open ? "ws.foldSession" : "ws.unfoldSession", { n: subs.length })} onClick={() => setFold(x.id, !open)}
          className="absolute right-1 bottom-1 flex h-5 items-center gap-0.5 rounded px-1 text-[11px] tabular-nums text-faint transition hover:bg-panel hover:text-ink">
          {subs.length}
          <svg viewBox="0 0 24 24" aria-hidden="true" className={`size-3 transition ${open ? "rotate-90" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
        </button>
      </div>
      {/* D-881: the parts of a folded session are not drawn, so a long list stays light */}
      {open && (
        <ul className="ml-3 border-l border-line pl-2">
          {subs.map((s) => <li key={s.id} className="flex"><ListRow x={s} selected={selected} small /></li>)}
        </ul>
      )}
    </li>
  );
}

// D-874 (Simo 3.12.2026: "the side bar is very messy"): what waits for the person, then what runs, then what is done —
// one calm heading each with its number; the project is a word under each title instead of a group of its own (D-633).
// D-881 (Simo 3.12.2026: "how will I navigate with over 500 tasks?"): above the same three groups, a search by title and
// a project picker narrow all of them; with a filter on the done group is not folded to its first few, and a long one
// opens a page at a time. Without a filter the list is exactly D-874's.
export function TaskList({ tasks, selected, projects: given, view: initialView }: { tasks: WsTask[]; selected: string | null; /** D-885: the order before the remembered one is read; "projects" unless given */ view?: ListView; /** D-883: every project that has tasks; without it, those of the rows in the list */ projects?: readonly { id: string; label: string }[] }) {
  const t = useT();
  const [fold, setFold] = useFold();
  const [q, setQ] = useState("");
  const [stored, setStored] = useListProject();
  // the pages of done rows the person opened; a new filter starts from the first
  const [more, setMore] = useState(0);
  const [view, setView] = useListView(initialView);
  // D-885: the projects whose done rows all show
  const [allDone, setAllDone] = useState<string[]>([]);
  const projects = useMemo(() => given ?? listProjects(tasks), [given, tasks]);
  const project = listProject(stored, projects);
  const on = filterOn({ q, project });
  const server = useListSearch(on ? listSearchUrl({ q, project }) : null, tasks);
  const found = useMemo(
    () => (server.found ? { rows: withOpen(server.found.tasks, tasks, selected), matched: server.found.found } : filterTasks(tasks, { q, project }, selected)),
    [server.found, tasks, q, project, selected],
  );
  const sections = sideSections(found.rows, { shown: doneShown(on, more), selected });
  const bySection = view === "projects" ? projectSections(found.rows, { selected, allDone: on ? found.rows.map((x) => x.project ?? "") : allDone }) : [];
  // nothing among the page's own rows is not "nothing" until the server has looked through the whole list
  const searching = on && found.matched === 0 && !server.found && !server.failed;
  const empty = on && found.matched === 0 && !searching;
  const search = (v: string) => { setQ(v); setMore(0); };
  const pick = (v: string) => { setStored(v === "" ? null : v); setMore(0); };
  return (
    <nav aria-label={t("ws.tasks")} className="flex min-h-0 flex-col gap-1">
      <Link href="/" aria-current={selected === null ? "page" : undefined}
        className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-ink transition hover:bg-raised aria-[current=page]:bg-raised">
        <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 text-mute" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
        {t("ws.new")}
      </Link>
      {tasks.length === 0 && <p className="px-2 pt-3 text-sm text-mute">{t("ws.noTasks")}</p>}
      {tasks.length > 0 && (
        <div className="flex items-center gap-1.5 pt-1">
          <div className="relative min-w-0 flex-1">
            <svg viewBox="0 0 24 24" aria-hidden="true" className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-mute" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
            <input type="search" value={q} onChange={(e) => search(e.target.value)} aria-label={t("ws.search")} placeholder={t("ws.searchPlaceholder")} maxLength={200} autoComplete="off" spellCheck={false}
              onKeyDown={(e) => { if (e.key === "Escape" && q !== "") { e.preventDefault(); search(""); } }}
              className="block h-[30px] w-full rounded-lg border border-line bg-canvas pl-7 pr-2 text-[13px] text-ink transition placeholder:text-mute hover:border-accent-text/60 focus:border-accent-text" />
          </div>
          {projects.length > 1 && (
            <Select size="sm" aria-label={t("ws.filterProject")} value={project ?? ""} onChange={pick} className="max-w-[46%] shrink-0"
              options={[{ value: "", label: t("ws.allProjects") }, ...projects.map((p) => ({ value: p.id, label: p.label }))]} />
          )}
        </div>
      )}
      {tasks.length > 0 && (
        <div role="group" aria-label={t("ws.view")} className="flex items-center gap-1 px-1 pt-1 text-[11px]">
          {(["projects", "action"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}
              className="rounded-md px-2 py-0.5 text-mute transition hover:bg-raised hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink">
              {t(v === "projects" ? "ws.view.projects" : "ws.view.action")}
            </button>
          ))}
        </div>
      )}
      {/* what the filter found, said to a screen reader too; nothing found is one line in sight, with the way back */}
      {tasks.length > 0 && (
        <div className={empty || searching ? "flex flex-wrap items-baseline gap-x-2 px-2 pt-3 text-sm" : "sr-only"}>
          <p role="status" className="text-mute">{!on ? "" : searching ? t("ws.searching") : empty ? t("ws.noMatch") : t("ws.found", { n: found.matched })}</p>
          {empty && <button type="button" onClick={() => { search(""); pick(""); }} className="text-accent-text underline-offset-4 hover:underline">{t("ws.showAll")}</button>}
        </div>
      )}
      {/* the server did not answer: what shows is from the page's own rows, and that is said */}
      {server.failed && <p role="alert" className="px-2 pt-1 text-xs text-mute">{t("ws.searchPartial")}</p>}
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        {view === "projects" && bySection.map((p) => {
          const open = on || (fold[`p:${p.id}`] ?? p.open);
          const name = p.label ?? t("ws.listNoProject");
          return (
            <section key={p.id || "none"} aria-label={name} className="pt-2 first:pt-1">
              <button type="button" aria-expanded={open} onClick={() => setFold(`p:${p.id}`, !open)}
                className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs font-medium text-mute transition hover:bg-raised hover:text-ink">
                <svg viewBox="0 0 24 24" aria-hidden="true" className={`size-3 shrink-0 transition ${open ? "rotate-90" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
                <span className="min-w-0 flex-1 truncate">{name}</span>
                {p.waiting > 0 && <span className="tabular-nums text-warn" title={t("ws.group.waiting")}>{p.waiting}</span>}
                <span className="tabular-nums text-faint">{p.items.length + p.hidden}</span>
              </button>
              {open && (
                <>
                  <ul>{p.items.map((x) => <SessionItem key={x.id} x={x} group={groupOf(x.tone)} selected={selected} fold={fold} setFold={setFold} unfold={q.trim() !== "" && !titleHit(x, q)} inProject />)}</ul>
                  {!on && (p.hidden > 0 || allDone.includes(p.id)) && (
                    <button type="button" onClick={() => setAllDone(p.hidden > 0 ? [...allDone, p.id] : allDone.filter((id) => id !== p.id))}
                      className="mt-0.5 w-full rounded-md px-2 py-1 text-left text-xs text-mute transition hover:bg-raised hover:text-ink">
                      {p.hidden > 0 ? t("ws.showDone", { n: p.hidden }) : t("ws.fewerDone")}
                    </button>
                  )}
                </>
              )}
            </section>
          );
        })}
        {view === "action" && sections.map((s) => (
          <section key={s.id} aria-labelledby={`ws-g-${s.id}`} className="pt-3 first:pt-2">
            <h2 id={`ws-g-${s.id}`} className="flex items-center gap-2 px-2 pb-1 text-xs font-medium text-mute">
              <span className="min-w-0 flex-1 truncate">{t(GROUP_LABEL[s.id])}</span>
              <span className={`tabular-nums ${s.id === "waiting" ? "text-warn" : "text-faint"}`}>{s.items.length + s.hidden}</span>
            </h2>
            <ul>{s.items.map((x) => <SessionItem key={x.id} x={x} group={s.id} selected={selected} fold={fold} setFold={setFold} unfold={q.trim() !== "" && !titleHit(x, q)} />)}</ul>
            {s.id === "done" && (s.hidden > 0 || more > 0) && (
              <button type="button" onClick={() => setMore(s.hidden > 0 ? more + 1 : 0)} className="mt-0.5 w-full rounded-md px-2 py-1 text-left text-xs text-mute transition hover:bg-raised hover:text-ink">
                {s.hidden > 0 ? t("ws.showDone", { n: Math.min(s.hidden, DONE_STEP) }) : t("ws.fewerDone")}
              </button>
            )}
          </section>
        ))}
      </div>
    </nav>
  );
}

// No scope to pick: a real agent works without limits ("free", D-360; the judge still runs), the demo agents'
// scenarios are bug fixes. The narrower types stay in the project's rules (.mandat.yml) and the CLI.
// D-384: the agent picker shows only agents that can run (lib/agents.ts agentChoices); one agent → just its name;
// none → a link to sign in instead of a box that cannot start anything. D-387: more than one project → a picker.
// D-531: "Ask first" (the default) talks before work; "Work right away" starts today's task at once (remembered).
const CHAT_ERRORS = { answering: "chat.err.answering", work_started: "chat.err.workStarted", nothing_to_do: "chat.err.nothingToDo", budget: "chat.budget", expired: "chat.expired", spec_not_ready: "chat.err.specNotReady", spec_changed: "chat.err.specChanged", already_approved: "chat.err.alreadyApproved", not_an_approver: "chat.err.notApprover", oracle_not_approved: "chat.err.oracleNotApproved", oracle_building: "chat.err.oracleBuilding", oracle_changed: "chat.err.oracleChanged", oracle_not_ready: "chat.err.oracleNotReady", job_not_sealed: "chat.err.jobNotSealed", seal_changed: "chat.err.sealChanged", job_not_delivered: "chat.err.jobNotDelivered", control_unavailable: "chat.err.controlUnavailable", not_local: "chat.err.notLocal", no_change: "chat.err.noChange", diff_changed: "chat.err.diffChanged", change_stored: "chat.err.changeStored", no_final_check: "chat.err.noFinalCheck", no_attempts_left: "chat.err.noAttemptsLeft" } as const;
const ENDED = ["budget", "expired"];
const PARKED = "harnova.parkedTask";

export function NewTask({ agents, preferredModel = null, projects: given, canAct, initialText = "", initialChat = null, initialRepo = null, initialAgent = null, unbriefed = [], localApproval = false }: { agents: WsAgent[]; preferredModel?: string | null; projects: { id: string; full_name: string }[]; canAct: boolean; initialText?: string; initialChat?: ConversationFeed | null; /** D-824: the project asked for in the address */ initialRepo?: string | null; /** D-851: the agent asked for in the address */ initialAgent?: string | null; /** D-849: the projects without an approved brief (not shown to a room) */ unbriefed?: readonly string[]; /** D-710: this computer approves by presence */ localApproval?: boolean }) {
  const t = useT();
  const router = useRouter();
  const presenting = usePresenting();
  const [text, setText] = useState(initialText);
  const chatAgent = initialChat?.conversation.agent;
  const [agent, setAgent] = useState(() => boxAgent(agents, chatAgent, initialAgent));
  // D-393: the remembered model of the default agent, else the agent's own default; changed per task here
  const [model, setModel] = useState<string | null>(() => initialChat?.conversation.model ?? (agent === agents[0]?.id ? preferredModel : null) ?? agents.find((a) => a.id === agent)?.defaultModel ?? null);
  const current = agents.find((a) => a.id === agent);
  const pickAgent = (id: string) => {
    setAgent(id);
    setModel(agents.find((a) => a.id === id)?.defaultModel ?? null);
  };
  // D-626: a project added from the box is chosen at once; the page's list catches up on refresh
  const [added, setAdded] = useState<AddedProject | null>(null);
  // D-849: a room sees only the projects with an approved brief (the chosen one always stays in the menu)
  const all = withAdded(given, added);
  const [repo, setRepo] = useState(() => boxRepo(given, initialChat?.conversation.repo, initialRepo));
  const projects = shownProjects(all.map((p) => ({ ...p, brief: p.id === repo || !unbriefed.includes(p.id) })), presenting);
  // D-846: a room sees the agent without the account's email
  const nameOf = (a: WsAgent) => (presenting ? presentingAgentLabel(a.id, a.label, t("presenting.subscription")) : a.label);
  const [adding, setAdding] = useState(false);
  const pickRepo = (v: string) => (v === NEW_PROJECT ? setAdding(true) : setRepo(v));
  const onAdded = (p: AddedProject) => {
    setAdded(p);
    setRepo(p.id);
    setAdding(false);
    setError(null);
    router.refresh();
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** D-611: the questions the person put off ("Later") — the seq of the asking turn */
  const [later, setLater] = useState<number | null>(null);
  const { chat, follow, reset } = useConversation(initialChat);
  // D-621: the box is one line and grows with its text up to 40% of the window, then scrolls
  const box = useRef<HTMLTextAreaElement>(null);
  // D-632: the box's real height (its chips wrap on a phone) lifts Nova above it (globals.css, --composer-h)
  const composer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = composer.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const ro = new ResizeObserver(() => root.style.setProperty("--composer-h", `${Math.ceil(el.getBoundingClientRect().height)}px`));
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--composer-h");
    };
  }, []);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${composerHeight(el.scrollHeight, Math.round(window.innerHeight * 0.4))}px`;
  }, [text]);
  const answering = chat !== null && isAnswering(chat.row.status);
  const pick = model && current?.models.includes(model) ? { model } : {};
  const fail = (r: { status: number; body: Record<string, unknown> }) => {
    setBusy(false);
    setError(errorText(t, r, CHAT_ERRORS, t("newTask.failed", { status: r.status })));
  };
  // D-600: no task on a project before its interview — the server refuses, and the interview opens here by itself; the
  // task waits (kept for this tab) and comes back to the box once the pop-up closes
  const interviewFirst = async (r: { status: number; body: Record<string, unknown> }, task: string): Promise<boolean> => {
    if (r.status !== 409 || r.body.error !== "project_interview_required" || typeof r.body.repo !== "string") return false;
    try { sessionStorage.setItem(PARKED, task); } catch { /* the task is still in the box */ }
    const i = await postJson("/api/conversations", { text: t("interview.kickoff", { task: task.slice(0, 300) }), agent, ...pick, repo: r.body.repo, purpose: "project" });
    if (i.status !== 201 || typeof i.body.id !== "string") return (fail(i), true);
    reset();
    setBusy(false);
    setError(null);
    window.history.replaceState(null, "", `/?chat=${i.body.id}`);
    follow(i.body.id);
    return true;
  };
  const send = async (said: string = text.trim()) => {
    const open = chat !== null && !ENDED.includes(chat.row.status) ? chat.row.id : undefined;
    const r = await postJson("/api/conversations", { text: said, agent, ...pick, ...(repo ? { repo } : {}), ...(open ? { conversation: open } : {}) });
    if (r.status !== 201 || typeof r.body.id !== "string") {
      if (!open && (await interviewFirst(r, said))) return;
      return fail(r);
    }
    if (!open) reset();
    setText("");
    setBusy(false);
    window.history.replaceState(null, "", `/?chat=${r.body.id}`);
    follow(r.body.id);
  };
  // D-600: the task parked for the interview comes back to an empty box
  useEffect(() => {
    if (initialChat || initialText) return;
    try {
      const parked = sessionStorage.getItem(PARKED);
      if (parked) {
        setText(parked);
        sessionStorage.removeItem(PARKED);
      }
    } catch { /* nothing parked */ }
  }, [initialChat, initialText]);
  const startWork = async () => {
    setError(null);
    // D-630: work starts only from a conversation (its goal and tests are agreed there first)
    if (!chat) return;
    setBusy(true);
    const r = await postJson(`/api/conversations/${chat.row.id}/start`, {});
    if (r.status === 201 && typeof r.body.id === "string") return router.push(`/?task=${r.body.id}`);
    // D-535: a job stays in the conversation: its card shows the plan, the units and the seal
    if (r.status === 201 && typeof r.body.job === "string") {
      setBusy(false);
      return follow(chat.row.id);
    }
    fail(r);
  };
  const retry = async () => {
    if (!chat) return;
    setBusy(true);
    const r = await postJson(`/api/conversations/${chat.row.id}/retry`, { agent, ...pick });
    if (r.status !== 200) return fail(r);
    setBusy(false);
    follow(chat.row.id);
  };
  // D-533: a person approves the spec they see (its hash); the feed then shows it approved.
  // D-714: gate 1 — "Approve plan" also starts the oracle of that spec
  const approve = async (hash: string) => {
    if (!chat) return;
    setBusy(true);
    setError(null);
    const r = await postJson(`/api/conversations/${chat.row.id}/approve-plan`, { spec_hash: hash });
    if (r.status !== 200) return fail(r);
    setBusy(false);
    follow(chat.row.id);
  };
  // D-534: a person builds the oracle of the approved spec, then approves the one they see (its hash)
  const oracleCall = async (url: string, body: Record<string, unknown>, okStatus: number) => {
    if (!chat) return;
    setBusy(true);
    setError(null);
    const r = await postJson(url, body);
    if (r.status !== okStatus) return fail(r);
    setBusy(false);
    follow(chat.row.id);
  };
  // D-540: "Bring into my folder" on the delivered job — the reply (done, or exactly why not) stays on the card
  const [brought, setBrought] = useState<BringReply | null>(null);
  const bring = async () => {
    if (!chat) return;
    setBusy(true);
    setError(null);
    const r = await postJson(`/api/conversations/${chat.row.id}/job/bring`, {});
    if (r.status !== 200) return fail(r);
    const b = BringReply.safeParse(r.body.result);
    setBrought(b.success ? b.data : null);
    setBusy(false);
  };
  // D-715: gate 2 — on this computer "Bring into my folder" approves the sealed job; once the worker merged it, the folder
  // is brought in once (the card keeps its own button if the page was closed meanwhile or the folder refused)
  const [bringAfter, setBringAfter] = useState<string | null>(null);
  const approveJob = async (sealHash: string, code?: string) => {
    if (!chat) return;
    const job = chat.job?.id ?? null;
    setBusy(true);
    setError(null);
    const r = await postJson(`/api/conversations/${chat.row.id}/job/approve`, { seal_hash: sealHash, ...(code ? { code } : {}) });
    if (r.status !== 200) return fail(r);
    if (localApproval) setBringAfter(job);
    setBusy(false);
    follow(chat.row.id);
  };
  const jobNow = chat?.job ?? null;
  useEffect(() => {
    if (!shouldBring(bringAfter, jobNow)) return;
    setBringAfter(null);
    void bring();
    // bring() reads the open conversation; the job's own fields decide when
  }, [bringAfter, jobNow?.id, jobNow?.status, jobNow?.merged_sha]);
  // D-782: a new conversation from an ended one keeps what the person last wrote in the box
  const fresh = () => {
    const said = chat ? carryText(chat.turns) : "";
    reset();
    if (said !== "" && text.trim() === "") setText(said);
    window.history.replaceState(null, "", "/");
  };
  // D-803: Close of the interview sheet — the interview lives in this page's state (replaceState + follow), so a link to
  // "/" kept it open; it ends here, and the task parked for the interview (D-600) comes back to the box
  const closeInterview = () => {
    reset();
    setError(null);
    window.history.replaceState(null, "", "/");
    try {
      const parked = sessionStorage.getItem(PARKED);
      if (parked) {
        setText(parked);
        sessionStorage.removeItem(PARKED);
      }
    } catch { /* nothing parked */ }
    router.refresh();
  };
  // D-783: the list on the left is the server's; read it again when a conversation appears or its answer ends
  const seen = useRef<{ id: string; status: ConversationRow["status"] } | null>(chat ? { id: chat.row.id, status: chat.row.status } : null);
  useEffect(() => {
    const next = chat ? { id: chat.row.id, status: chat.row.status } : null;
    if (listStale(seen.current, next)) router.refresh();
    seen.current = next;
  }, [chat?.row.id, chat?.row.status]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (text.trim() === "") return setError(t("ws.ask"));
    setBusy(true);
    setError(null);
    return send();
  };
  if (!canAct) return <p className="m-auto text-sm text-mute">{t("newTask.onlyApprovers")}</p>;
  // A conversation needs no project (D-531): "hi" works on a fresh install. Work does.
  const cannotTalk = busy || answering || agents.length === 0;
  const blocked = cannotTalk || repo === "";
  const thread = chat !== null;
  // D-599: the interview of a whole project is a sheet over the app, the brief written live beside the conversation
  const interview = thread && chat.row.purpose === "project";
  // D-600: in the interview, the open questions are cards; the box comes back when nothing is asked
  const asked = thread && !answering ? openQuestions(chat.turns) : null;
  const questions = interview ? asked : null;
  // D-611: in a task conversation too, Harnova's questions open the same pop-up — one large question at a time, answers
  // to pick and Other; "Later" closes it and the box answers in words (the questions stay in the conversation)
  const popUp = !interview && asked !== null && later !== asked.seq ? asked : null;
  const form = (
    <form onSubmit={submit} className={interview ? "flex min-h-[75vh] min-w-0 shrink-0 flex-col gap-3 lg:min-h-0 lg:flex-1 lg:shrink" : "flex min-h-0 w-full flex-1 flex-col gap-3"}>
      {questions && <InterviewStep key={questions.seq} questions={questions.questions} t={t} busy={busy} onSend={(said) => { setBusy(true); setError(null); void send(said); }} />}
      {popUp && (
        <div role="dialog" aria-modal="true" aria-label={t("ask.title")} className="fixed inset-0 z-[41] flex items-center justify-center bg-scrim p-3 lg:p-8">
          <div className="flex max-h-full w-full max-w-3xl flex-col gap-3 overflow-y-auto rounded-[16px] border border-line-strong bg-panel p-4 shadow-[0_30px_80px_rgb(0_0_0/0.5)] lg:p-5">
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="logo-mark inline-block size-5" />
              <p className="flex-1 text-sm font-medium">{t("ask.title")}</p>
              <button type="button" className={btn.ghost} onClick={() => setLater(popUp.seq)}>{t("ask.later")}</button>
            </div>
            <InterviewStep key={popUp.seq} questions={popUp.questions} t={t} busy={busy} onSend={(said) => { setBusy(true); setError(null); void send(said); }} />
          </div>
        </div>
      )}
      {thread ? (
        <ChatThread chat={chat} onRetry={() => void retry()} onNew={fresh} busy={busy} canApprove={canAct} onApprove={(h) => void approve(h)}
          onBuildOracle={(note) => void oracleCall(`/api/conversations/${chat.row.id}/oracle`, note ? { note } : {}, 201)} onApproveOracle={(h, over) => void oracleCall(`/api/conversations/${chat.row.id}/oracle/start`, { oracle_hash: h, ...(over ? { over_advice: true } : {}) }, 201)}
          onApproveJob={(h, code) => void approveJob(h, code)}
          onRecheckJob={(h) => void oracleCall(`/api/conversations/${chat.row.id}/job/recheck`, { seal_hash: h }, 200)}
          onBring={() => void bring()} brought={brought} localApproval={localApproval} />
      ) : (
        // D-809: a new task is a clean chat — a greeting over the box, both in the middle; the dashboard lives on Home
        <div className="flex min-h-0 flex-1 flex-col items-center justify-end gap-2 px-2 pb-4">
          <span aria-hidden="true" className="logo-mark inline-block size-9" />
          <h1 className="mt-2 text-center font-display text-[28px] font-semibold tracking-tight">{t("ws.greeting")}</h1>
          <p className="max-w-md text-center text-sm text-mute">{t("chat.askFirstHint")}</p>
        </div>
      )}
      {!interview && asked !== null && later === asked.seq && (
        <button type="button" className={`${btn.secondary} self-center`} onClick={() => setLater(null)}>{t("ask.reopen", { n: asked.questions.length })}</button>
      )}
      {/* D-621: the box sits at the bottom like in any chat — one line that grows with the text; the mode, the agent,
          the model and the project are small chips in its bar, the send button is round */}
      <div ref={composer} data-composer data-stage="composer" className={`sticky bottom-0 z-10 mx-auto w-full max-w-3xl bg-canvas pb-3 ${questions ? "hidden" : ""} ${thread ? "" : "mb-[22vh]"}`}>
        <div className="rounded-[18px] border border-line-strong bg-panel shadow-[0_10px_30px_rgb(0_0_0/0.22)] transition focus-within:border-accent/60 focus-within:shadow-[0_0_0_3px_var(--accent-soft),0_10px_30px_rgb(0_0_0/0.22)]">
          <textarea ref={box} data-voice="prompt" value={text} onChange={(e) => { setText(e.target.value); setError(null); }} rows={1} maxLength={4000} aria-label={t("newTask.what")} placeholder={t("chat.placeholder")} autoFocus
            onKeyDown={(e) => { if (sendsOnEnter({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing })) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}
            className="block max-h-[40vh] w-full resize-none overflow-y-auto bg-transparent px-4 pb-1 pt-3.5 text-[15px] leading-6 outline-none placeholder:text-faint" />
          <div className="flex flex-wrap items-center gap-1.5 px-2.5 pb-2.5 pt-1">
            {agents.length > 1 ? (
              <Select size="sm" aria-label={t("ws.agent")} value={agent} onChange={pickAgent} options={agents.map((a) => ({ value: a.id, label: a.limitedUntil ? `${nameOf(a)} · ${t("agent.limited", { when: whenShort(a.limitedUntil, t.lang) })}` : nameOf(a) }))} />
            ) : agents[0] ? (
              <span className="px-1.5 text-xs text-mute">{nameOf(agents[0])}</span>
            ) : (
              <Link href="/welcome" className="px-1.5 text-xs text-accent-text underline-offset-4 hover:underline presenting:hidden">{t("ws.signIn")}</Link>
            )}
            {current && current.models.length > 1 && (
              <Select size="sm" mono aria-label={t("ws.model")} value={model ?? ""} onChange={setModel} options={current.models.map((m) => ({ value: m, label: m }))} />
            )}
            {current && current.models.length === 1 && <span className="px-1.5 font-mono text-xs text-mute">{current.models[0]}</span>}
            {/* D-626: always a menu — the projects, No project, + New project (added right here, then chosen); an open
                conversation keeps the project it started with */}
            {!interview && (
              <Select size="sm" mono aria-label={t("newTask.repo")} value={repo} onChange={pickRepo} disabled={thread}
                options={projectChoices(projects, { none: t("newTask.noProject"), add: t("newTask.newProject") })} />
            )}
            <span className="ml-auto flex items-center gap-1.5">
              {thread && canStartWork(chat.row, chat.job ?? null, { required: chat.oracleRequired ?? false, status: chat.oracle?.status ?? null }) && <button type="button" className={`${btn.secondary} rounded-full px-3 py-1.5 text-xs`} onClick={() => void startWork()} disabled={blocked}>{t("chat.start")}</button>}
              <Tip side="top-end" label={busy ? t("chat.sending") : t("chat.send")} hint={t("composer.keys")}>
                <button type="submit" data-stage="send" disabled={cannotTalk || text.trim() === ""} aria-label={busy ? t("chat.sending") : t("chat.send")}
                  className="flex size-9 items-center justify-center rounded-full bg-accent text-accent-ink shadow-[inset_0_-2px_0_rgb(0_0_0/0.18)] transition hover:brightness-110 disabled:bg-raised disabled:text-faint disabled:shadow-none">
                  {busy ? <span aria-hidden="true" className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" /> : (
                    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
                  )}
                </button>
              </Tip>
            </span>
          </div>
        </div>
        {error && <p role="alert" className="mt-2 text-center text-sm text-bad">{error}</p>}
      </div>
    </form>
  );
  // D-626: "Add project" over the app, outside the box's form (its own forms cannot nest in it)
  const sheet = adding && (
    <div role="dialog" aria-modal="true" aria-label={t("add.title")} className="fixed inset-0 z-[41] flex items-start justify-center overflow-y-auto bg-scrim p-3 lg:p-8"
      onKeyDown={(e) => { if (e.key === "Escape") setAdding(false); }}>
      <div className="w-full max-w-3xl rounded-[16px] border border-line-strong bg-panel p-4 shadow-[0_30px_80px_rgb(0_0_0/0.5)] lg:p-5">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="logo-mark inline-block size-5" />
          <p className="flex-1 text-sm font-medium">{t("add.title")}</p>
          <button type="button" className={btn.ghost} onClick={() => setAdding(false)}>{t("interview.close")}</button>
        </div>
        <p className="mt-1 text-sm text-mute">{t("newTask.addHint")}</p>
        <AddProject initialPath={null} onAdded={onAdded} />
      </div>
    </div>
  );
  if (!interview) return <AgentNames agents={agents}>{form}{sheet}</AgentNames>;
  return (
    <AgentNames agents={agents}>
    <div role="dialog" aria-modal="true" aria-label={t("interview.title")} className="fixed inset-0 z-[41] flex items-stretch justify-center bg-scrim p-3 lg:p-8"
      onKeyDown={(e) => { if (e.key === "Escape") closeInterview(); }}>
      <div className="flex w-full max-w-6xl flex-col overflow-hidden rounded-[16px] border border-line-strong bg-panel shadow-[0_30px_80px_rgb(0_0_0/0.5)]">
        <div className="flex items-center gap-3 border-b border-line px-5 py-3">
          <span aria-hidden="true" className="logo-mark inline-block size-6" />
          <p className="flex-1 text-[15px] font-semibold">{t("interview.title")}</p>
          <button type="button" className={btn.ghost} onClick={closeInterview}>{t("interview.close")}</button>
        </div>
        {/* D-825: below lg the sheet scrolls (the conversation, then the brief); side by side from lg */}
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4 lg:flex-row lg:overflow-hidden lg:p-5">
          {form}
          <ProjectProfile turns={chat.turns} t={t} />
        </div>
      </div>
    </div>
    </AgentNames>
  );
}
