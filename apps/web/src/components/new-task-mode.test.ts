import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// D-630 (Simo 26.11.2026): no mode in the box. A task always starts as a conversation — the project's interview first
// (D-600), then the goal and the tests of the task — and only then work. There is no "Work right away".
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }) }));
vi.mock("../i18n/client", () => ({ useT: () => Object.assign((k: string) => k, { lang: "en" }) }));
vi.mock("./second-factor", () => ({ useNeedsCode: () => false }));

const agents = [{ id: "claude@a", label: "Claude", models: ["m1"], defaultModel: "m1" }];
const projects = [{ id: "d0000000-0000-4000-8000-000000000001", full_name: "local/shop" }];

describe("the task box has no mode (D-630)", () => {
  it("no Ask first / Work right away switch, and no Start work before there is a conversation", async () => {
    const { NewTask } = await import("./workspace");
    const html = renderToStaticMarkup(createElement(NewTask, { agents, projects, canAct: true }));
    expect(html).not.toMatch(/chat\.askFirst(?!Hint)/);
    expect(html).not.toContain("chat.workNow");
    expect(html).not.toContain("chat.start");
    expect(html).toContain("chat.placeholder");
  });
});

// D-631: on a phone the two queues of the start page grew as wide as their longest title (one row of 42 873px), so the
// page dragged sideways. Their grid has a column that may shrink below its content. D-809: the queues are on Home now.
const home = { stats: { waiting: 2, running: 1, projects: 1, noBrief: 0 }, say: { key: "home.say.calm" as const, params: { n: 0 } }, steps: [], projects: [], queue: { counts: { waiting: 2, running: 1, done: 3, need: { review: 0, failed: 0, interview: 0, reply: 2 } }, waiting: [], running: [], done: [], same: {} } };
describe("the start page fits a phone (D-631)", () => {
  it("the queues' grid has one shrinkable column on a narrow screen", async () => {
    const { HomeDashboard } = await import("./home-dashboard");
    const html = renderToStaticMarkup(createElement(HomeDashboard, { home, agent: "claude@a", model: "m1" }));
    expect(html).toContain("grid-cols-[minmax(0,1fr)]");
  });
});

// D-809 (Simo 30.11.2026): the dashboard and a new task looked like one crowded page. Home is the dashboard; a new task is
// a clean chat — a greeting and the box in the middle, nothing else until the person writes.
describe("Home and a new task are two pages (D-809)", () => {
  it("Home has the day's tiles and a way to a new task", async () => {
    const { HomeDashboard } = await import("./home-dashboard");
    const html = renderToStaticMarkup(createElement(HomeDashboard, { home, agent: "claude@a", model: "m1" }));
    expect(html).toContain("home.tile.waiting");
    expect(html).toContain("home.tile.done");
    expect(html).toContain('href="/"');
    expect(html).toContain("ws.new");
  });
  it("a new task is a chat: a greeting and the box, no tiles or queues", async () => {
    const { NewTask } = await import("./workspace");
    const html = renderToStaticMarkup(createElement(NewTask, { agents, projects, canAct: true }));
    expect(html).toContain("ws.greeting");
    expect(html).toContain("chat.placeholder");
    expect(html).not.toContain("home.tile.");
    expect(html).not.toContain("home.queue.");
  });
});

// Since D-885 the list opens by project; these render the "by action" view it keeps one click away.
// D-874 (Simo 3.12.2026, replaces D-633's groups by project): the left list in the order of what the person does —
// waiting for them, running, done — one kind of row (the project is a word under it); a session with sub-sessions folds
describe("the list by what the person does (D-874)", () => {
  const sub = (id: string) => ({ id, href: `/?task=${id}`, text: id, tone: "gray" as const, label: "Closed", ago: "1h" });
  const tasks = [
    { id: "t_x", href: "/?task=t_x", text: "Fix the cart", tone: "blue" as const, label: "Running", ago: "2h", project: "p2", projectName: "local/shop" },
    { id: "c1", href: "/?chat=c1", text: "Loyalty points", tone: "amber" as const, label: "Waiting", ago: "1h", project: "p1", projectName: "local/bakery", subs: [sub("t_u1"), sub("t_cmp")] },
    { id: "c2", href: "/?chat=c2", text: "hi", tone: "gray" as const, label: "Closed", ago: "3h", project: null, projectName: "" },
  ];
  it("waiting first, then running, then done; the project is the short name under the row; the sub-sessions fold", async () => {
    const { TaskList } = await import("./workspace");
    const html = renderToStaticMarkup(createElement(TaskList, { tasks, selected: null, view: "action" }));
    const order = ["ws-g-waiting", "ws-g-running", "ws-g-done"].map((k) => html.indexOf(k));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html.indexOf("Loyalty points")).toBeLessThan(html.indexOf("Fix the cart"));
    expect(html).toContain("ws.rowState"); // the mocked t drops its params: state · project
    expect(html).not.toContain("local/bakery");
    expect(html).not.toContain("ws.listNoProject");
    expect(html).toContain("aria-expanded=\"false\"");
  });
  // D-881 (Simo 3.12.2026: "how will I navigate with over 500 tasks?"): a search by title and a project picker above
  // the same three groups; the parts of a folded session are not drawn at all
  it("a search field and, with two projects, a project picker stand above the groups", async () => {
    const { TaskList } = await import("./workspace");
    const html = renderToStaticMarkup(createElement(TaskList, { tasks, selected: null, view: "action" }));
    expect(html).toContain('type="search"');
    expect(html).toContain('aria-label="ws.search"');
    expect(html).toContain("ws.filterProject");
    expect(html).toContain("ws.allProjects");
    expect(html.indexOf('type="search"')).toBeLessThan(html.indexOf("ws-g-waiting"));
    expect(html).not.toContain("ws.noMatch");
  });
  it("with one project there is nothing to pick between: only the search", async () => {
    const { TaskList } = await import("./workspace");
    const html = renderToStaticMarkup(createElement(TaskList, { tasks: tasks.filter((x) => x.project !== "p1"), selected: null }));
    expect(html).toContain('type="search"');
    expect(html).not.toContain("ws.filterProject");
  });
  it("an empty list has no fields", async () => {
    const { TaskList } = await import("./workspace");
    const html = renderToStaticMarkup(createElement(TaskList, { tasks: [], selected: null }));
    expect(html).not.toContain('type="search"');
    expect(html).toContain("ws.noTasks");
  });
  it("the picker takes the projects the page gives it: every project with tasks, not only those of the rows in the list", async () => {
    const { TaskList } = await import("./workspace");
    const html = renderToStaticMarkup(createElement(TaskList, { tasks: tasks.filter((x) => x.project !== "p1"), selected: null, projects: [{ id: "p2", label: "shop" }, { id: "p9", label: "archive" }] }));
    expect(html).toContain("ws.filterProject");
    expect(html).toContain("archive");
  });
  it("the parts of a folded session are not drawn; the open task's session is unfolded", async () => {
    const { TaskList } = await import("./workspace");
    expect(renderToStaticMarkup(createElement(TaskList, { tasks, selected: null }))).not.toContain("/?task=t_u1");
    const open = renderToStaticMarkup(createElement(TaskList, { tasks, selected: "t_u1" }));
    expect(open).toContain("/?task=t_u1");
    expect(open).toContain("aria-expanded=\"true\"");
  });
});

// D-803 (Simo 28.11.2026): the interview's Close did nothing. It was a link to "/", but the interview is opened in the
// page's own state (history.replaceState + follow), so the same page came back with the sheet still over it. Close is a
// button that ends the conversation here (and Escape does the same).
describe("the interview sheet closes (D-803)", () => {
  it("Close is a button, not a link back to the same page", async () => {
    const { NewTask } = await import("./workspace");
    const conversation = { id: "c_i", agent: "claude@a", model: null, phase: "talk", status: "idle", usd: 0, budget_usd: 0.5, error: null, task_id: null, repo: projects[0]!.id, profile: "feature", unknown_axes: [], spec_hash: null, spec_ready: false, approved_spec_hash: null, purpose: "project", project_approved: false } as const;
    const html = renderToStaticMarkup(createElement(NewTask, { agents, projects, canAct: true, initialChat: { conversation, turns: [] } }));
    expect(html).toContain('aria-label="interview.title"');
    expect(html).not.toMatch(/<a[^>]*href="\/"[^>]*>interview\.close<\/a>/);
    expect(html).toMatch(/<button type="button"[^>]*>interview\.close<\/button>/);
  });
  // D-825 (Simo 2.12.2026: "on a small screen the interview pop-up is not responsive"): below lg the conversation and the
  // brief were stacked in a fixed box and both shrank, so the chat spilled over the brief cards. Now the sheet scrolls,
  // the conversation keeps its height and the brief follows it; side by side from lg as before.
  it("D-825: on a narrow screen the sheet scrolls, the conversation keeps its height, the brief follows it", async () => {
    const { NewTask } = await import("./workspace");
    const conversation = { id: "c_i", agent: "claude@a", model: null, phase: "talk", status: "idle", usd: 0, budget_usd: 0.5, error: null, task_id: null, repo: projects[0]!.id, profile: "feature", unknown_axes: [], spec_hash: null, spec_ready: false, approved_spec_hash: null, purpose: "project", project_approved: false } as const;
    const html = renderToStaticMarkup(createElement(NewTask, { agents, projects, canAct: true, initialChat: { conversation, turns: [] } }));
    const body = /<div class="([^"]*)"><form/.exec(html)?.[1] ?? "";
    expect(body.split(" ")).toEqual(expect.arrayContaining(["overflow-y-auto", "lg:overflow-hidden", "lg:flex-row"]));
    const form = /<form[^>]*class="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(form.split(" ")).toEqual(expect.arrayContaining(["min-h-[75vh]", "shrink-0", "lg:min-h-0", "lg:shrink"]));
    const aside = /<aside aria-label="interview\.brief" class="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(aside.split(" ")).toContain("shrink-0");
    expect(aside.split(" ")).not.toContain("min-h-0");
  });
});
