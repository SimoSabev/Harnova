import { describe, expect, it } from "vitest";
import { homeBrief, homeQueue, interviewState, needOf } from "./home";

// D-600: the start is one conversation with Harnova — a few numbers on top and a first message that says what matters,
// with steps as answers: get to know a project without a brief first, then what waits for the person, then a new task.
describe("homeBrief (D-600)", () => {
  it("a project without a brief and without an interview: getting to know it is the step", () => {
    const h = homeBrief({ waiting: 3, running: 1, projects: [{ id: "p1", name: "local/shop", brief: false }, { id: "p2", name: "local/bakery-shop", brief: true }] });
    expect(h.stats).toEqual({ waiting: 3, running: 1, projects: 2, noBrief: 1 });
    expect(h.say).toEqual({ key: "home.say.noBrief", params: { name: "local/shop", n: 3 } });
    expect(h.steps).toEqual([{ kind: "interview", state: "new", items: [{ repo: "p1", name: "local/shop", href: null }] }]);
  });
  it("with every brief approved it points at what waits; with nothing waiting it invites a task", () => {
    const one = [{ id: "p2", name: "local/bakery-shop", brief: true }];
    const w = homeBrief({ waiting: 2, running: 0, projects: one, firstWaiting: "/?task=t_1" });
    expect(w.say).toEqual({ key: "home.say.waiting", params: { n: 2 } });
    expect(w.steps).toEqual([{ kind: "waiting", href: "/?task=t_1", n: 2 }]);
    const calm = homeBrief({ waiting: 0, running: 1, projects: one });
    expect(calm.say).toEqual({ key: "home.say.calm", params: { n: 1 } });
    expect(calm.steps).toEqual([]);
  });
  it("without any project it asks to add one", () => {
    const h = homeBrief({ waiting: 0, running: 0, projects: [] });
    expect(h.say).toEqual({ key: "home.say.noProject" });
    expect(h.steps).toEqual([{ kind: "add", href: "/projects/add" }]);
  });
});

// D-827 (Simo 2.12.2026): "Get to know local/test" stayed on Home although the project already had its interview —
// Home knew only whether the brief was approved, so every click opened one more interview (local/test had four). A
// project's step now follows its newest interview: open it, retry it, wait for it — or, only without one, start it.
describe("the step follows the project's own interview (D-827)", () => {
  it("the state of the newest interview", () => {
    expect(interviewState(null)).toBe("new");
    expect(interviewState({ id: "c_1", status: "idle", phase: "conversation" })).toBe("open");
    expect(interviewState({ id: "c_1", status: "limit", phase: "conversation" })).toBe("failed");
    // idle past its expiry: the worker marks it expired only on the next turn, so it is already a new interview
    expect(interviewState({ id: "c_1", status: "idle", phase: "conversation", ended: true })).toBe("new");
    expect(interviewState({ id: "c_1", status: "running", phase: "conversation", ended: true })).toBe("running");
    // D-828: a queued one past its time is ended by the worker before it is read (the list says "ended" too)
    expect(interviewState({ id: "c_1", status: "queued", phase: "conversation", ended: true })).toBe("new");
    // a retry renews a failed one, so it is still retried
    expect(interviewState({ id: "c_1", status: "failed", phase: "conversation", ended: true })).toBe("failed");
    expect(interviewState({ id: "c_1", status: "failed", phase: "conversation" })).toBe("failed");
    expect(interviewState({ id: "c_1", status: "overloaded", phase: "conversation" })).toBe("failed");
    expect(interviewState({ id: "c_1", status: "queued", phase: "conversation" })).toBe("running");
    expect(interviewState({ id: "c_1", status: "running", phase: "conversation" })).toBe("running");
    // an ended one cannot go on: a new interview
    expect(interviewState({ id: "c_1", status: "expired", phase: "conversation" })).toBe("new");
    expect(interviewState({ id: "c_1", status: "budget", phase: "conversation" })).toBe("new");
  });
  it("a project in its interview is not offered a new one: the step opens that conversation", () => {
    const h = homeBrief({ waiting: 5, running: 0, projects: [{ id: "p1", name: "local/test", brief: false, interview: { id: "c_t", status: "idle", phase: "conversation" } }] });
    expect(h.steps).toEqual([{ kind: "interview", state: "open", items: [{ repo: "p1", name: "local/test", href: "/?chat=c_t" }] }]);
    expect(h.say).toEqual({ key: "home.say.interviewOpen", params: { name: "local/test", n: 5 } });
  });
  it("the same step across projects is one line with all of them; the groups in the order of what the person does", () => {
    const projects = [
      { id: "p1", name: "local/test", brief: false, interview: { id: "c_a", status: "idle", phase: "conversation" } },
      { id: "p2", name: "local/test1", brief: false, interview: { id: "c_b", status: "failed", phase: "conversation" } },
      { id: "p3", name: "local/site", brief: false, interview: { id: "c_c", status: "idle", phase: "conversation" } },
      { id: "p4", name: "local/new", brief: false, interview: null },
      { id: "p5", name: "local/reading", brief: false, interview: { id: "c_e", status: "running", phase: "conversation" } },
      { id: "p6", name: "local/done", brief: true, interview: { id: "c_f", status: "idle", phase: "work" } },
    ];
    const h = homeBrief({ waiting: 9, running: 1, projects });
    expect(h.steps.map((s) => (s.kind === "interview" ? [s.state, s.items.map((i) => i.name)] : s.kind))).toEqual([
      ["open", ["local/test", "local/site"]],
      ["failed", ["local/test1"]],
      ["new", ["local/new"]],
      ["running", ["local/reading"]],
    ]);
    expect(h.stats.noBrief).toBe(5);
  });
});

// D-709: a sealed job is the person's one real decision: it is the next step, before any interview
describe("a job ready for review comes first (D-709)", () => {
  it("is the first step and the line, even when a project has no brief yet", () => {
    const b = homeBrief({ waiting: 3, running: 0, projects: [{ id: "r1", name: "local/test", brief: false }], firstWaiting: "/?chat=c_x", firstReview: "/?chat=c_seal", reviews: 2 });
    expect(b.say).toEqual({ key: "home.say.review", params: { n: 3 } });
    expect(b.steps[0]).toEqual({ kind: "review", href: "/?chat=c_seal", n: 2 });
    expect(b.steps.some((s) => s.kind === "interview")).toBe(true);
    // what waits is the list's own block, not one more step next to the real ones
    expect(b.steps.some((s) => s.kind === "waiting")).toBe(false);
  });
});

// D-619: the top of the start is a small dashboard — the counts of the same list the side bar shows, what waits for the
// person first and what runs now. D-827: what waits is counted by what the person does with it (review, retry, an
// interview, a reply), and what is done is listed too.
describe("homeQueue (D-619, D-827)", () => {
  const row = (id: string, tone: "amber" | "red" | "blue" | "green" | "gray", extra: { review?: boolean; interview?: boolean; project?: string | null; text?: string } = {}) => ({ id, href: `/?task=${id}`, text: id, tone, label: tone, ago: "1m", project: null as string | null, ...extra });
  it("counts the list's own groups and keeps rows of what waits, runs and is done, in the list's order", () => {
    const q = homeQueue([row("a", "red"), row("b", "blue"), row("c", "amber"), row("d", "green"), row("e", "amber", { review: true }), row("f", "amber", { interview: true, project: "p1" }), row("g", "amber"), row("h", "gray")]);
    expect(q.counts).toEqual({ waiting: 5, running: 1, done: 2, need: { review: 1, failed: 1, interview: 1, reply: 2 } });
    expect(q.waiting.map((x) => x.id)).toEqual(["a", "c", "e", "f", "g"]);
    expect(q.running.map((x) => x.id)).toEqual(["b"]);
    expect(q.done.map((x) => x.id)).toEqual(["d", "h"]);
  });
  it("an older interview of a project already listed is not one more row (the count stays the list's)", () => {
    const q = homeQueue([row("new", "amber", { interview: true, project: "p1" }), row("old", "amber", { interview: true, project: "p1" }), row("other", "red", { interview: true, project: "p2" })]);
    expect(q.waiting.map((x) => x.id)).toEqual(["new", "other"]);
    expect(q.counts.waiting).toBe(3);
    expect(q.same).toEqual({ new: 2 });
  });
  it("the same title in the same project, waiting for the same thing, is one row with its number", () => {
    const q = homeQueue([
      row("a1", "amber", { project: "p1", text: "Goal: Prices in euro and lev" }), row("b", "amber", { project: "p1", text: "Other" }),
      row("a2", "amber", { project: "p1", text: "prices in euro and lev" }), row("a3", "red", { project: "p1", text: "Prices in euro and lev" }),
      row("a4", "amber", { project: "p2", text: "Prices in euro and lev" }),
    ]);
    // a failed one is another thing to do; another project is another row
    expect(q.waiting.map((x) => x.id)).toEqual(["a1", "b", "a3", "a4"]);
    expect(q.same).toEqual({ a1: 2 });
    expect(q.counts.waiting).toBe(5);
  });
  it("an empty list is an empty dashboard", () => {
    expect(homeQueue([])).toEqual({ counts: { waiting: 0, running: 0, done: 0, need: { review: 0, failed: 0, interview: 0, reply: 0 } }, waiting: [], running: [], done: [], same: {} });
  });
  it("what the person does with a row", () => {
    expect(needOf({ tone: "amber", review: true })).toBe("review");
    expect(needOf({ tone: "red", interview: true })).toBe("failed");
    expect(needOf({ tone: "amber", interview: true })).toBe("interview");
    expect(needOf({ tone: "amber" })).toBe("reply");
  });
});
