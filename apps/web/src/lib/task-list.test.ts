import { describe, expect, it } from "vitest";
import { byProject, conversationState, pastTime, foldJobs, mergeByTime, openConversationsToList, sessionState, sessionSubs, sessionsOf } from "./task-list";
import type { OpenConversation } from "./task-list";

// D-554 (screens 19.11.2026): a job's internal tasks (oracle, units, final check) crowded the task list, one row each;
// they fold into one row for their conversation, placed where the newest of them is.
const row = (id: string, at: string, o: { role?: "oracle" | "unit" | "final"; conv?: string | null; merged?: boolean } = {}) =>
  ({ id, updated_at: at, internal_role: o.role ?? null, conversation_id: o.conv ?? null, job_merged: o.merged ?? false });

describe("folding a job's internal tasks into one row (screens 19.11.2026, D-554)", () => {
  it("keeps plain tasks as they are, in order", () => {
    const r = foldJobs([row("t_a", "3"), row("t_b", "2")]);
    expect(r).toEqual([{ kind: "task", row: row("t_a", "3") }, { kind: "task", row: row("t_b", "2") }]);
  });

  it("folds the oracle, units and final check of one conversation into one job row at its newest place", () => {
    const rows = [row("t_fin", "9", { role: "final", conv: "c_1" }), row("t_plain", "8"), row("t_u2", "7", { role: "unit", conv: "c_1" }), row("t_or", "1", { role: "oracle", conv: "c_1" })];
    const r = foldJobs(rows);
    expect(r).toHaveLength(2);
    expect(r[0]).toEqual({ kind: "job", conversation_id: "c_1", newest: rows[0], count: 3, merged: false });
    expect(r[1]).toEqual({ kind: "task", row: rows[1] });
  });

  it("keeps two jobs apart", () => {
    const r = foldJobs([row("t_1", "4", { role: "unit", conv: "c_1" }), row("t_2", "3", { role: "unit", conv: "c_2" }), row("t_3", "2", { role: "oracle", conv: "c_1" })]);
    expect(r.map((x) => (x.kind === "job" ? `${x.conversation_id}:${x.count}` : x.row.id))).toEqual(["c_1:2", "c_2:1"]);
  });

  it("an internal task whose conversation is unknown stays its own row", () => {
    const lost = row("t_u", "5", { role: "unit", conv: null });
    expect(foldJobs([lost])).toEqual([{ kind: "task", row: lost }]);
  });

  // a verified job merged into the project's main read "Closed" like any closed task (screens 19.11.2026)
  it("knows the job is merged when its job has a merge commit", () => {
    const r = foldJobs([row("t_fin", "9", { role: "final", conv: "c_1", merged: true }), row("t_or", "1", { role: "oracle", conv: "c_1" })]);
    expect(r).toEqual([expect.objectContaining({ kind: "job", merged: true, count: 2 })]);
  });
});

// D-583 (live 22.11.2026): a conversation of "Ask first" that has not become a task or a job yet was nowhere in the list,
// so after leaving it the person thought it was not saved. It is listed now, by time, until it becomes a task or a job.
const conv = (id: string, at: string, o: Partial<OpenConversation> = {}): OpenConversation => ({ id, text: "Research universities", purpose: "task", status: "idle", phase: "conversation", updated_at: at, job_id: null, task_id: null, ...o });

describe("open conversations in the task list (D-583)", () => {
  it("lists the conversations that are neither a task nor a job yet, newest first", () => {
    const r = openConversationsToList([conv("c_1", "1"), conv("c_2", "3"), conv("c_job", "5", { job_id: "j_1" }), conv("c_task", "4", { task_id: "t_1" })], new Set());
    expect(r.map((c) => c.id)).toEqual(["c_2", "c_1"]);
  });

  it("a conversation already shown as a job row is not listed twice", () => {
    expect(openConversationsToList([conv("c_1", "1")], new Set(["c_1"]))).toEqual([]);
  });

  it("merges two lists newest first (ISO times)", () => {
    const a = [{ at: "2026-11-22T14:00:00Z", id: "t_a" }, { at: "2026-11-22T10:00:00Z", id: "t_b" }];
    const b = [{ at: "2026-11-22T12:00:00Z", id: "c_1" }];
    expect(mergeByTime(a, b).map((x) => x.id)).toEqual(["t_a", "c_1", "t_b"]);
  });
});


// D-633 (Simo 26.11.2026): the list is by project only, each folds; a conversation is a session and the tasks it made
// (the oracle, the units, the final check, the single-agent comparison, a task it started) are its sub-sessions.
describe("sessions and sub-sessions (D-633)", () => {
  const r = (id: string, at: string, conv: string | null, repo: string | null = "p1") => ({ id, updated_at: at, conversation_id: conv, repo_id: repo });
  it("every task of one conversation is one session at the place of its newest; a task without one is its own", () => {
    const rows = [r("t_u2", "2026-11-26T10:05:00Z", "c1"), r("t_alone", "2026-11-26T10:04:00Z", null), r("t_cmp", "2026-11-26T10:03:00Z", "c1"), r("t_o", "2026-11-26T09:00:00Z", "c1"), r("t_x", "2026-11-25T09:00:00Z", "c2")];
    const s = sessionsOf(rows);
    expect(s.map((x) => (x.kind === "conv" ? [x.conversation_id, x.rows.map((y) => y.id)] : [x.row.id]))).toEqual([
      ["c1", ["t_u2", "t_cmp", "t_o"]],
      ["t_alone"],
      ["c2", ["t_x"]],
    ]);
  });
});

describe("the list by project (D-633)", () => {
  const w = (id: string, project: string | null, projectName: string) => ({ id, project, projectName });
  it("one group per project in the order of its newest session; the sessions keep their order; no project last", () => {
    const rows = [w("a", "p2", "local/shop"), w("b", null, ""), w("c", "p1", "local/bakery"), w("d", "p2", "local/shop")];
    expect(byProject(rows).map((g) => [g.id, g.name, g.items.map((x) => x.id)])).toEqual([
      ["p2", "local/shop", ["a", "d"]],
      ["p1", "local/bakery", ["c"]],
      [null, "", ["b"]],
    ]);
    expect(byProject([])).toEqual([]);
  });
});

// D-709 (night 27.11.2026, the UX critic): a sealed job is the one decision the person has to make, yet the list showed
// it grey "Closed" (the tone of its newest task). The state of a conversation's session comes from its latest job; under
// it only what needs the person (attempts, comparisons and oracles live in the job card).
describe("a session's state comes from its latest job (D-709)", () => {
  // statusOf's own object carries a `key` too (StatusKey): the job's state must not be mistaken for it
  const newest = { key: "closed", tone: "gray" as const, label: "Closed" };
  it("sealed and parked wait for the person; a running job works; a merged one is merged; no job keeps the task's state", () => {
    expect(sessionState({ id: "j_1", status: "sealed" }, newest)).toEqual({ tone: "amber", say: "task.job.review" });
    expect(sessionState({ id: "j_1", status: "parked" }, newest)).toEqual({ tone: "amber", say: "task.job.waiting" });
    // D-542: a unit waits for the person while the rest of the job goes on
    expect(sessionState({ id: "j_1", status: "running", waits: true }, newest)).toEqual({ tone: "amber", say: "task.job.waiting" });
    for (const s of ["planning", "running", "converging", "approved"] as const) expect(sessionState({ id: "j_1", status: s }, newest)).toEqual({ tone: "blue", say: "task.job.working" });
    expect(sessionState({ id: "j_1", status: "delivered" }, newest)).toEqual({ tone: "green", say: "task.job.merged" });
    expect(sessionState({ id: "j_1", status: "failed" }, newest)).toEqual({ tone: "red", say: "task.job.failed" });
    expect(sessionState(null, newest)).toEqual(newest);
    expect("say" in sessionState(null, newest)).toBe(false);
  });
  it("only what waits for the person stays under the session, and only from the latest job", () => {
    const r = (id: string, tone: "amber" | "gray" | "red", role: "unit" | "final" | "compare" | "oracle" | null = "unit") => ({ id, tone, internal_role: role });
    const rows = [r("t_jabc_5", "amber"), r("t_jabc_4", "gray"), r("t_jold_2", "amber"), r("t_cmp_abc", "red", "compare"), r("t_or", "amber", "oracle"), r("t_plain", "amber", null)];
    expect(sessionSubs(rows, { id: "j_abc", status: "parked" }).map((x) => x.id)).toEqual(["t_jabc_5", "t_or", "t_plain"]);
    expect(sessionSubs(rows, null).map((x) => x.id)).toEqual(["t_jabc_5", "t_jold_2", "t_or", "t_plain"]);
  });
});

describe("conversationState: a conversation's row says its real state (live test 27.11.2026, D-784)", () => {
  it("only a conversation being answered is running; a failed or limited one waits for the person; an ended one is done", () => {
    expect(conversationState("task", "queued")).toEqual({ tone: "blue", key: "task.conv.answering" });
    expect(conversationState("task", "running")).toEqual({ tone: "blue", key: "task.conv.answering" });
    expect(conversationState("task", "idle")).toEqual({ tone: "amber", key: "task.conv.waiting" });
    expect(conversationState("task", "failed")).toEqual({ tone: "red", key: "task.conv.failed" });
    expect(conversationState("task", "overloaded")).toEqual({ tone: "red", key: "task.conv.failed" });
    expect(conversationState("task", "limit")).toEqual({ tone: "amber", key: "task.conv.limit" });
    expect(conversationState("task", "expired")).toEqual({ tone: "gray", key: "task.conv.ended" });
    expect(conversationState("task", "budget")).toEqual({ tone: "gray", key: "task.conv.ended" });
  });
  it("a project interview keeps its name while it is open; stopped, it says how", () => {
    expect(conversationState("project", "idle")).toEqual({ tone: "amber", key: "task.conv.project" });
    expect(conversationState("project", "running")).toEqual({ tone: "blue", key: "task.conv.project" });
    expect(conversationState("project", "expired")).toEqual({ tone: "gray", key: "task.conv.ended" });
    expect(conversationState("project", "failed")).toEqual({ tone: "red", key: "task.conv.failed" });
  });
});

// D-828 (2.12.2026): the list, the badge and Home say one thing. An idle conversation past its expires_at keeps "idle" until
// the worker sees a next message (it writes "expired" only then); a project's older interview is never Home's step.
describe("a conversation past its time or replaced by a newer interview (D-828)", () => {
  it("an idle or queued one past its time is ended; one being answered, a failed one (a retry renews it) and one at its limit keep their state", () => {
    const ended = { ended: true };
    expect(conversationState("task", "idle", ended)).toEqual({ tone: "gray", key: "task.conv.ended" });
    expect(conversationState("project", "idle", ended)).toEqual({ tone: "gray", key: "task.conv.ended" });
    expect(conversationState("task", "queued", ended)).toEqual({ tone: "gray", key: "task.conv.ended" });
    expect(conversationState("task", "running", ended)).toEqual({ tone: "blue", key: "task.conv.answering" });
    expect(conversationState("task", "failed", ended)).toEqual({ tone: "red", key: "task.conv.failed" });
    expect(conversationState("task", "limit", ended)).toEqual({ tone: "amber", key: "task.conv.limit" });
  });
  it("an older project interview does not wait for the person; one being answered still runs", () => {
    const replaced = { replaced: true };
    expect(conversationState("project", "idle", replaced)).toEqual({ tone: "gray", key: "task.conv.replaced" });
    expect(conversationState("project", "failed", replaced)).toEqual({ tone: "gray", key: "task.conv.replaced" });
    expect(conversationState("project", "limit", replaced)).toEqual({ tone: "gray", key: "task.conv.replaced" });
    expect(conversationState("project", "expired", replaced)).toEqual({ tone: "gray", key: "task.conv.ended" });
    expect(conversationState("project", "running", replaced)).toEqual({ tone: "blue", key: "task.conv.project" });
    // only project interviews replace one another
    expect(conversationState("task", "idle", replaced)).toEqual({ tone: "amber", key: "task.conv.waiting" });
  });
  it("past its time from expires_at, as the worker counts (now >= expires_at)", () => {
    const now = new Date("2026-12-02T12:00:00.000Z");
    expect(pastTime({ expires_at: "2026-12-02T11:59:59.000Z" }, now)).toBe(true);
    expect(pastTime({ expires_at: "2026-12-02T12:00:00.000Z" }, now)).toBe(true);
    expect(pastTime({ expires_at: "2026-12-02T12:00:01.000Z" }, now)).toBe(false);
    expect(pastTime({ expires_at: "not a time" }, now)).toBe(false);
  });
});
