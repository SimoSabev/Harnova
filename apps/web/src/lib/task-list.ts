// D-554 (screens 19.11.2026): the oracle, the units and the final check of one job are one piece of work for the person;
// the task list shows them as one row for their conversation (opened with /?chat=…), at the place of the newest of them;
// `merged`: the job is in the project's main (jobs.merged_sha), shown as "Merged", not "Closed".
export interface FoldSource { id: string; updated_at: string; internal_role?: "oracle" | "unit" | "final" | "compare" | null; conversation_id?: string | null; job_merged?: boolean | null }
export type ListItem<T extends FoldSource> = { kind: "task"; row: T } | { kind: "job"; conversation_id: string; newest: T; count: number; merged: boolean };

/** rows come newest first; the order is kept */
export function foldJobs<T extends FoldSource>(rows: readonly T[]): ListItem<T>[] {
  const out: ListItem<T>[] = [];
  const jobs = new Map<string, { kind: "job"; conversation_id: string; newest: T; count: number; merged: boolean }>();
  for (const r of rows) {
    const conv = r.internal_role ? r.conversation_id : null;
    if (!conv) {
      out.push({ kind: "task", row: r });
      continue;
    }
    const seen = jobs.get(conv);
    if (seen) {
      jobs.set(conv, { ...seen, count: seen.count + 1, merged: seen.merged || r.job_merged === true });
      continue;
    }
    const item = { kind: "job" as const, conversation_id: conv, newest: r, count: 1, merged: r.job_merged === true };
    jobs.set(conv, item);
    out.push(item);
  }
  return out.map((x) => (x.kind === "job" ? (jobs.get(x.conversation_id) ?? x) : x));
}

/** D-583: a conversation of "Ask first" as the task list needs it (the person's first words are its title) */
export interface OpenConversation {
  id: string; text: string; purpose: string; status: string; phase: string; updated_at: string; job_id: string | null; task_id: string | null; /** D-633 */ repo?: string | null;
  /** D-828: ISO time; past it an idle conversation cannot go on, though its status says idle until the next message */
  expires_at?: string;
  /** D-828: a project interview with a newer interview of the same project (Home follows only the newest, D-827) */
  replaced?: boolean;
}

/** D-828: past its time as the worker counts it (now >= expires_at) */
export function pastTime(c: { expires_at?: string }, now: Date): boolean {
  const at = c.expires_at === undefined ? Number.NaN : Date.parse(c.expires_at);
  return Number.isFinite(at) && now.getTime() >= at;
}

/** the conversations to list: not a task or a job yet, and not already shown as a job row; newest first */
export function openConversationsToList(convs: readonly OpenConversation[], shown: ReadonlySet<string>): OpenConversation[] {
  return convs.filter((c) => c.job_id === null && c.task_id === null && !shown.has(c.id)).sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
}

/** D-784 (live test 27.11.2026): a conversation's row in the list — only one being answered runs; a failed one (no answer,
 * an overloaded provider) and one at its account's limit wait for the person; an expired or spent one is done. They used to
 * say "Harnova is answering" and count in "Running now" for any state but idle. */
// D-828: an idle or queued one past its time is ended (the worker ends a queued one before it reads it; a failed one and
// one at its limit are renewed by a retry); a project's older interview is done — Home follows only the newest.
export type ConvKey = "task.conv.answering" | "task.conv.waiting" | "task.conv.project" | "task.conv.failed" | "task.conv.limit" | "task.conv.ended" | "task.conv.replaced";
export function conversationState(purpose: string, status: string, o: { ended?: boolean; replaced?: boolean } = {}): { tone: "blue" | "amber" | "red" | "gray"; key: ConvKey } {
  const project = purpose === "project";
  if (status === "running" || (status === "queued" && !o.ended)) return { tone: "blue", key: project ? "task.conv.project" : "task.conv.answering" };
  if (status === "expired" || status === "budget" || status === "queued") return { tone: "gray", key: "task.conv.ended" };
  if (project && o.replaced) return { tone: "gray", key: "task.conv.replaced" };
  if (status === "failed" || status === "overloaded") return { tone: "red", key: "task.conv.failed" };
  if (status === "limit") return { tone: "amber", key: "task.conv.limit" };
  if (o.ended) return { tone: "gray", key: "task.conv.ended" };
  return { tone: "amber", key: project ? "task.conv.project" : "task.conv.waiting" };
}

/** two lists by time, newest first */
export function mergeByTime<T extends { at: string }>(a: readonly T[], b: readonly T[]): T[] {
  return [...a, ...b].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
}

// D-633: a conversation is a session; every task it made (the oracle, the units, the final check, the single-agent
// comparison, a task it started) is a sub-session under it. A task without a conversation is a session on its own.
export type Session<T> = { kind: "conv"; conversation_id: string; rows: T[] } | { kind: "task"; row: T };

/** rows come newest first; a session stands where its newest task is */
export function sessionsOf<T extends { id: string; conversation_id?: string | null }>(rows: readonly T[]): Session<T>[] {
  const out: Session<T>[] = [];
  const convs = new Map<string, { kind: "conv"; conversation_id: string; rows: T[] }>();
  for (const r of rows) {
    const conv = r.conversation_id ?? null;
    if (!conv) {
      out.push({ kind: "task", row: r });
      continue;
    }
    const seen = convs.get(conv);
    if (seen) {
      seen.rows.push(r);
      continue;
    }
    const s = { kind: "conv" as const, conversation_id: conv, rows: [r] };
    convs.set(conv, s);
    out.push(s);
  }
  return out;
}

/** D-633: the list by project — one group per project in the order of its newest session; sessions without one last */
export function byProject<T extends { project: string | null; projectName: string }>(rows: readonly T[]): { id: string | null; name: string; items: T[] }[] {
  const groups = new Map<string | null, { id: string | null; name: string; items: T[] }>();
  for (const r of rows) {
    const g = groups.get(r.project) ?? { id: r.project, name: r.projectName, items: [] };
    g.items.push(r);
    groups.set(r.project, g);
  }
  const all = [...groups.values()];
  return [...all.filter((g) => g.id !== null), ...all.filter((g) => g.id === null)];
}

// D-709: a conversation's session takes its state from its latest job (a sealed job is the person's decision even though
// every task under it is closed), and keeps under it only what waits for the person: the attempts, the comparison and
// the earlier runs are in the job card. A conversation without a job keeps the state of its newest task.
export interface LatestJob { id: string; status: "planning" | "running" | "converging" | "parked" | "sealed" | "approved" | "delivered" | "failed"; /** a parked unit or a question while the rest works (D-542) */ waits?: boolean }
export type SessionState<Tone> = { tone: Tone; label: string } | { tone: "amber" | "blue" | "green" | "red"; say: "task.job.review" | "task.job.waiting" | "task.job.working" | "task.job.merged" | "task.job.failed" };

export function sessionState<Tone extends string>(job: LatestJob | null, newest: { tone: Tone; label: string }): SessionState<Tone> {
  if (!job) return newest;
  if (job.status === "sealed") return { tone: "amber", say: "task.job.review" };
  if (job.status === "parked" || (job.waits === true && ["planning", "running", "converging"].includes(job.status))) return { tone: "amber", say: "task.job.waiting" };
  if (job.status === "delivered") return { tone: "green", say: "task.job.merged" };
  if (job.status === "failed") return { tone: "red", say: "task.job.failed" };
  return { tone: "blue", say: "task.job.working" };
}

/** a job's own tasks: its units and final check (t_j<id>_…) and its single-agent comparison (t_cmp_<id>) */
const ofJob = (taskId: string, jobId: string): boolean => taskId.startsWith(`t_j${jobId.slice(2)}_`) || taskId === `t_cmp_${jobId.slice(2)}`.slice(0, 44);

export function sessionSubs<T extends { id: string; tone: string; internal_role?: string | null }>(rows: readonly T[], job: LatestJob | null): T[] {
  const jobTask = (r: T) => r.internal_role === "unit" || r.internal_role === "final" || r.internal_role === "compare";
  return rows.filter((r) => r.tone === "amber" && (!job || !jobTask(r) || ofJob(r.id, job.id)));
}
