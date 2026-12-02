import type { Key, Params } from "../i18n/t";
import type { Tone } from "./status";
import { cleanTitle, groupTasks } from "./task-groups";

// D-600: the start is one conversation with Harnova, pure: the numbers on top and the first message with steps as
// answers. A project without an approved brief comes first (no task starts on it before its interview), then what
// waits for the person; otherwise it invites a task.
// D-827 (Simo 2.12.2026): a project's step follows its newest interview — open it, retry it, wait while Harnova reads,
// and only without one start it (Home used to offer "Get to know" again and again, one more interview per click). The
// same step across projects is one line that names all of them.
export interface HomeInterview { id: string; status: string; phase: string; /** past its expires_at (the worker writes "expired" only on the next turn) */ ended?: boolean }
export interface HomeProject { id: string; name: string; brief: boolean; /** D-827: the project's newest interview */ interview?: HomeInterview | null }
export type InterviewState = "open" | "failed" | "new" | "running";
export interface StepItem { repo: string; name: string; /** the interview to open; null: start one */ href: string | null }
export type HomeStep =
  | { kind: "review"; href: string; n: number }
  | { kind: "interview"; state: InterviewState; items: StepItem[] }
  | { kind: "waiting"; href: string; n: number }
  | { kind: "add"; href: string };
export interface HomeBrief { stats: { waiting: number; running: number; projects: number; noBrief: number }; say: { key: Key; params?: Params }; steps: HomeStep[] }

/** what the person does about a project's newest interview */
export function interviewState(i: HomeInterview | null | undefined): InterviewState {
  if (!i || i.status === "expired" || i.status === "budget") return "new";
  // D-828: a queued one past its time is ended by the worker before it is read
  if (i.status === "running" || (i.status === "queued" && !i.ended)) return "running";
  if (i.status === "queued") return "new";
  // a spent subscription stopped it: try again (with another account or after the reset); a retry renews its time
  if (i.status === "failed" || i.status === "overloaded" || i.status === "limit") return "failed";
  // an idle one past its time cannot go on (the next message only marks it expired), though its status says idle
  if (i.ended) return "new";
  return "open";
}

// the person's own steps first (answer, retry, start), then what Harnova is doing
const STATE_ORDER: InterviewState[] = ["open", "failed", "new", "running"];
const SAY: Record<InterviewState, Key> = { open: "home.say.interviewOpen", failed: "home.say.interviewFailed", new: "home.say.noBrief", running: "home.say.interviewRunning" };

export function homeBrief(o: { waiting: number; running: number; projects: HomeProject[]; firstWaiting?: string | null; /** D-709 */ firstReview?: string | null; reviews?: number }): HomeBrief {
  const missing = o.projects.filter((p) => !p.brief);
  const stats = { waiting: o.waiting, running: o.running, projects: o.projects.length, noBrief: missing.length };
  if (o.projects.length === 0) return { stats, say: { key: "home.say.noProject" }, steps: [{ kind: "add", href: "/projects/add" }] };
  const byState = new Map<InterviewState, StepItem[]>();
  for (const p of missing) {
    const s = interviewState(p.interview);
    const href = s === "new" || !p.interview ? null : `/?chat=${p.interview.id}`;
    byState.set(s, [...(byState.get(s) ?? []), { repo: p.id, name: p.name, href }]);
  }
  const interviews: HomeStep[] = STATE_ORDER.flatMap((state) => {
    const items = byState.get(state);
    return items ? [{ kind: "interview" as const, state, items }] : [];
  });
  // D-709: a sealed job waiting for the person's review is the one decision that moves work into main: it goes first
  const review: HomeStep[] = o.firstReview ? [{ kind: "review", href: o.firstReview, n: Math.max(1, o.reviews ?? 1) }] : [];
  const first = interviews[0];
  if (review.length > 0) return { stats, say: { key: "home.say.review", params: { n: o.waiting } }, steps: [...review, ...interviews] };
  if (first?.kind === "interview") return { stats, say: { key: SAY[first.state], params: { name: first.items[0]?.name ?? "", n: o.waiting } }, steps: interviews };
  if (o.waiting > 0) return { stats, say: { key: "home.say.waiting", params: { n: o.waiting } }, steps: o.firstWaiting ? [{ kind: "waiting", href: o.firstWaiting, n: o.waiting }] : [] };
  return { stats, say: { key: "home.say.calm", params: { n: o.running } }, steps: [] };
}

/** D-619: the dashboard of Home — the counts of the list's own groups (so the numbers match the side bar) and the first
 * rows of what waits for the person, of what runs and of what is done. D-827: what waits is counted by what the person
 * does with it; an older interview of a project already listed is not one more row. */
export const QUEUE_WAITING = 30;
export const QUEUE_RUNNING = 8;
export const QUEUE_DONE = 8;
export type NeedKind = "review" | "failed" | "interview" | "reply";
export const NEED_KINDS: readonly NeedKind[] = ["review", "failed", "interview", "reply"];
export interface HomeQueue<T> { counts: { waiting: number; running: number; done: number; need: Record<NeedKind, number> }; waiting: T[]; running: T[]; done: T[]; /** D-827: how many waiting rows a shown row stands for (only when more than one) */ same: Record<string, number> }
type Row = { id: string; tone: Tone; text?: string; review?: boolean; interview?: boolean; project?: string | null };

export function needOf(x: Row): NeedKind {
  if (x.review) return "review";
  if (x.tone === "red") return "failed";
  if (x.interview) return "interview";
  return "reply";
}

export function homeQueue<T extends Row>(tasks: readonly T[]): HomeQueue<T> {
  const g = Object.fromEntries(groupTasks(tasks).map((x) => [x.id, x.items])) as Partial<Record<"waiting" | "running" | "done", T[]>>;
  const waiting = g.waiting ?? [];
  const running = g.running ?? [];
  const done = g.done ?? [];
  const need: Record<NeedKind, number> = { review: 0, failed: 0, interview: 0, reply: 0 };
  for (const x of waiting) need[needOf(x)] += 1;
  // one row per project interview and per title within a project (the newest stands for the rest, with their number)
  const first = new Map<string, T>();
  const same: Record<string, number> = {};
  const rows = waiting.filter((x) => {
    const key = x.interview && x.project ? `i:${x.project}` : x.text !== undefined ? `t:${x.project ?? ""}:${needOf(x)}:${cleanTitle(x.text).toLowerCase()}` : `id:${x.id}`;
    const at = first.get(key);
    if (at) {
      same[at.id] = (same[at.id] ?? 1) + 1;
      return false;
    }
    first.set(key, x);
    return true;
  });
  return { counts: { waiting: waiting.length, running: running.length, done: done.length, need }, waiting: rows.slice(0, QUEUE_WAITING), running: running.slice(0, QUEUE_RUNNING), done: done.slice(0, QUEUE_DONE), same };
}
