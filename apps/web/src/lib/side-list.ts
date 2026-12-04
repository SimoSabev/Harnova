import { z } from "zod";
import { LOCALE, translate } from "../i18n/t";
import type { Lang, T } from "../i18n/t";
import type { Tone } from "./status";
import { GROUP_LABEL, cleanTitle, groupTasks } from "./task-groups";
import type { GroupId } from "./task-groups";

// D-874 (Simo 3.12.2026: "the side bar is very messy"): the list in the order of what the person does — what waits for
// them, then what runs, then what is done (D-613's groups, used here instead of one group per project). One kind of row
// everywhere: the title with a short time beside it, the state and the project under it. Only the done group folds: its
// first few show, the rest open on a click; the open task always stays in sight.
export const DONE_SHOWN = 8;
/** D-881: a long done group opens a page at a time, so a list of hundreds never draws them all at once */
export const DONE_STEP = 100;
export interface SideSection<T> { id: GroupId; items: T[]; /** done rows not shown yet */ hidden: number }

/** the row itself or one of its parts is the open task */
function holds(x: { id: string; subs?: readonly { id: string }[] | undefined }, selected: string | null | undefined): boolean {
  return selected != null && (x.id === selected || (x.subs ?? []).some((s) => s.id === selected));
}

export function sideSections<T extends { id: string; tone: Tone; subs?: readonly { id: string }[] | undefined }>(tasks: readonly T[], o: { allDone?: boolean; /** how many done rows show (D-881); the first few by default */ shown?: number; selected?: string | null } = {}): SideSection<T>[] {
  const shown = o.shown ?? DONE_SHOWN;
  return groupTasks(tasks).map((g) => {
    if (g.id !== "done" || o.allDone || g.items.length <= shown) return { id: g.id, items: g.items, hidden: 0 };
    const first = g.items.slice(0, shown);
    const open = g.items.find((x, i) => i >= shown && holds(x, o.selected));
    const items = open ? [...first, open] : first;
    return { id: g.id, items, hidden: g.items.length - items.length };
  });
}

/** D-881: how many done rows show — the first few, a whole page once the person looks for something (a filter is on),
 * and a page more with every "Show more" */
export function doneShown(filtered: boolean, more: number): number {
  return (filtered ? DONE_STEP : DONE_SHOWN) + Math.max(0, more) * DONE_STEP;
}

// D-881 (Simo 3.12.2026: "how will I navigate with over 500 tasks?"): the groups stay the three of D-874; what narrows
// them is a search by title and a project picker above the list. Pure here; the fields are in components/workspace.tsx.
export interface ListFilter { /** words of the title */ q: string; /** a project's id; null: all projects */ project: string | null }
interface Searchable { id: string; text: string; project?: string | null; subs?: readonly { id: string; text: string }[] | undefined }

const words = (q: string): string[] => q.toLocaleLowerCase().split(/\s+/).filter(Boolean);
const hasAll = (title: string, ws: readonly string[]): boolean => {
  const t = cleanTitle(title).toLocaleLowerCase();
  return ws.every((w) => t.includes(w));
};

export function filterOn(f: ListFilter): boolean {
  return f.project !== null || f.q.trim() !== "";
}

/** the row's own title has the words (false: it was found by one of its parts, which then has to be in sight) */
export function titleHit(x: { text: string }, q: string): boolean {
  return hasAll(x.text, words(q));
}

/** The rows the filter leaves, in the list's order: the project's, with every word in the title or in the title of a
 * part. The open task stays in the list in its place; `matched` counts only what was found. */
export function filterTasks<T extends Searchable>(tasks: readonly T[], f: ListFilter, selected: string | null = null): { rows: readonly T[]; matched: number } {
  if (!filterOn(f)) return { rows: tasks, matched: tasks.length };
  const ws = words(f.q);
  const found = (x: T) => (f.project === null || x.project === f.project) && (hasAll(x.text, ws) || (ws.length > 0 && (x.subs ?? []).some((s) => hasAll(s.text, ws))));
  let matched = 0;
  const rows = tasks.filter((x) => {
    const hit = found(x);
    if (hit) matched += 1;
    return hit || holds(x, selected);
  });
  return { rows, matched };
}

// D-883: with a filter on, the list asks the server (GET /api/tasks/list), which searches the whole list — the list of
// every page is the newest 100 rows. The address, what the server reads back from it, and the reply's shape.
export const LIST_Q_MAX = 200;
const PROJECT_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function listSearchUrl(f: ListFilter): string {
  const p = new URLSearchParams();
  const q = words(f.q).length > 0 ? f.q.trim().split(/\s+/).join(" ") : "";
  if (q) p.set("q", q);
  if (f.project) p.set("project", f.project);
  return `/api/tasks/list?${p.toString()}`;
}

/** the filter of a search request; null: there is none, or it is not one (a project that is no id, words too long) */
export function listFilterOf(p: URLSearchParams): ListFilter | null {
  const q = (p.get("q") ?? "").trim();
  const project = p.get("project");
  if (q.length > LIST_Q_MAX || (project !== null && !PROJECT_ID.test(project))) return null;
  const f = { q, project };
  return filterOn(f) ? f : null;
}

const FoundSub = z.object({
  id: z.string().min(1).max(100), href: z.string().regex(/^\/\?(task|chat)=[A-Za-z0-9_-]{1,100}$/), text: z.string().max(4000),
  tone: z.enum(["amber", "red", "blue", "green", "gray"]), label: z.string().max(200), ago: z.string().max(100), when: z.string().max(40).optional(),
});
// a field that is not there stays not there (the list's own rows have no `when: undefined`)
const sub = (x: z.infer<typeof FoundSub>) => ({ id: x.id, href: x.href, text: x.text, tone: x.tone, label: x.label, ago: x.ago, ...(x.when !== undefined ? { when: x.when } : {}) });
const FoundTask = FoundSub.extend({ project: z.string().nullable(), projectName: z.string().max(400), subs: z.array(FoundSub).optional(), review: z.boolean().optional(), interview: z.boolean().optional() })
  .transform((x) => ({ ...sub(x), project: x.project, projectName: x.projectName, ...(x.subs ? { subs: x.subs.map(sub) } : {}), ...(x.review !== undefined ? { review: x.review } : {}), ...(x.interview !== undefined ? { interview: x.interview } : {}) }));
/** the server's reply to a search: rows of the list (components/workspace.tsx WsTask), and how many were found */
export const ListFound = z.object({ tasks: z.array(FoundTask), found: z.number().int().nonnegative() });
export type ListFound = z.infer<typeof ListFound>;

/** The open task stays in sight in what the server found too: when it is not among the found rows, its row comes from
 * the page's own list and stands first (the found rows carry no time to place it by). */
export function withOpen<T extends { id: string; subs?: readonly { id: string }[] | undefined }>(found: readonly T[], local: readonly T[], selected: string | null): readonly T[] {
  if (selected === null || found.some((x) => holds(x, selected))) return found;
  const open = local.find((x) => holds(x, selected));
  return open ? [open, ...found] : found;
}

/** the projects of the picker: each one that has tasks, by name; two with the same short name keep their whole names */
export function listProjects(tasks: readonly { project: string | null; projectName: string }[]): { id: string; label: string }[] {
  const names = new Map<string, string>();
  for (const x of tasks) if (x.project && x.projectName) names.set(x.project, x.projectName);
  const short = [...names.values()].map(shortProject);
  return [...names].map(([id, name]) => ({ id, label: short.filter((s) => s === shortProject(name)).length > 1 ? name : shortProject(name) })).sort((a, b) => a.label.localeCompare(b.label));
}

/** the remembered project of the picker, while it still has tasks (else all projects) */
export function listProject(stored: string | null, projects: readonly { id: string }[]): string | null {
  return stored && projects.some((p) => p.id === stored) ? stored : null;
}

/** a project's own name without its owner ("local/bakery-shop" → "bakery-shop") */
export function shortProject(name: string): string {
  return name.split("/").filter(Boolean).pop() ?? "";
}

/** a compact time that fits beside a title: now, 5 min, 6 h, 3 d; past a week the date */
export function agoShort(iso: string, now: Date, lang: Lang): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const s = Math.max(0, Math.round((now.getTime() - at) / 1000));
  if (s < 60) return translate(lang, "ws.agoNow");
  const unit = (n: number, u: "minute" | "hour" | "day") => new Intl.NumberFormat(LOCALE[lang], { style: "unit", unit: u, unitDisplay: "narrow" }).format(n);
  if (s < 3600) return unit(Math.round(s / 60), "minute");
  if (s < 86400) return unit(Math.round(s / 3600), "hour");
  if (s < 7 * 86400) return unit(Math.round(s / 86400), "day");
  return new Intl.DateTimeFormat(LOCALE[lang], { day: "numeric", month: "numeric" }).format(new Date(at));
}

/** the line under a title: the state, unless it only repeats its group's heading ("Waiting for you" under "Waiting for
 * you"), and the project */
export function rowNote(label: string, group: GroupId, project: string, t: T): string {
  const state = label === t(GROUP_LABEL[group]) ? "" : group === "waiting" && label === t("task.conv.waiting") ? t("ws.rowConversation") : label;
  return state && project ? t("ws.rowState", { state, project }) : state || project;
}

// D-885 (Simo 4.12.2026: "the tasks ordered by project, the filters as they are, a search, and the projects split with
// a dropdown"): the list shows one section per project that opens and closes; inside a project the rows keep the order
// of what the person does (D-874). The search and the project picker above narrow it as before (D-881).
export type ListView = "projects" | "action";
/** the remembered way of the list: by project unless the person chose the order of action */
export function listView(stored: string | null): ListView {
  return stored === "action" ? "action" : "projects";
}

/** the done rows of a project shown before "Show more" */
export const PROJECT_DONE_SHOWN = 5;
export interface ProjectSection<T> {
  /** the project's id; "" — the tasks without a project */
  id: string;
  /** its short name (whole when two share it); null — no project */
  label: string | null;
  items: T[];
  waiting: number;
  running: number;
  /** done rows not shown yet */
  hidden: number;
  /** starts open: something waits or runs in it, or it holds the open task */
  open: boolean;
}

export function projectSections<T extends { id: string; tone: Tone; project: string | null; projectName: string; subs?: readonly { id: string }[] | undefined }>(tasks: readonly T[], o: { selected?: string | null; /** projects whose done rows all show */ allDone?: readonly string[] } = {}): ProjectSection<T>[] {
  const labels = new Map(listProjects(tasks).map((p) => [p.id, p.label]));
  const by = new Map<string, Record<GroupId, T[]>>();
  // in the order of action, so the project with something waiting comes first, then the one that runs
  for (const g of groupTasks(tasks)) {
    for (const x of g.items) {
      const key = x.project && labels.has(x.project) ? x.project : "";
      const parts = by.get(key) ?? { waiting: [], running: [], done: [] };
      parts[g.id].push(x);
      by.set(key, parts);
    }
  }
  const keys = [...by.keys()].sort((a, b) => (a === "" ? 1 : 0) - (b === "" ? 1 : 0));
  return keys.map((id) => {
    const p = by.get(id) ?? { waiting: [], running: [], done: [] };
    const all = o.allDone?.includes(id) ?? false;
    let done = p.done;
    if (!all && done.length > PROJECT_DONE_SHOWN) {
      const open = done.find((x, i) => i >= PROJECT_DONE_SHOWN && holds(x, o.selected));
      done = open ? [...done.slice(0, PROJECT_DONE_SHOWN), open] : done.slice(0, PROJECT_DONE_SHOWN);
    }
    const items = [...p.waiting, ...p.running, ...done];
    const holdsOpen = [...p.waiting, ...p.running, ...p.done].some((x) => holds(x, o.selected));
    return { id, label: id === "" ? null : (labels.get(id) ?? null), items, waiting: p.waiting.length, running: p.running.length, hidden: p.done.length - done.length, open: p.waiting.length > 0 || p.running.length > 0 || holdsOpen };
  });
}
