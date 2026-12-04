import { describe, expect, it } from "vitest";
import { translator } from "../i18n/t";
import { DONE_SHOWN, DONE_STEP, ListFound, PROJECT_DONE_SHOWN, agoShort, doneShown, filterOn, filterTasks, listFilterOf, listProject, listProjects, listSearchUrl, listView, projectSections, rowNote, shortProject, sideSections, titleHit, withOpen } from "./side-list";

// D-874 (Simo 3.12.2026: "the side bar is very messy"): the list in the order of what the person does — what waits for
// them, then what runs, then what is done; one kind of row everywhere; the done ones folded after the first few.
const row = (id: string, tone: "amber" | "red" | "blue" | "green" | "gray") => ({ id, tone });

describe("sideSections", () => {
  it("waiting first, then running, then done, each keeping the list's order (newest first)", () => {
    const s = sideSections([row("d1", "green"), row("r1", "blue"), row("w1", "amber"), row("w2", "red"), row("d2", "gray")]);
    expect(s.map((x) => [x.id, x.items.map((i) => i.id)])).toEqual([["waiting", ["w1", "w2"]], ["running", ["r1"]], ["done", ["d1", "d2"]]]);
  });
  it("an empty group is left out", () => {
    expect(sideSections([row("r1", "blue")]).map((x) => x.id)).toEqual(["running"]);
    expect(sideSections([])).toEqual([]);
  });
  it("only the done group folds: its first few show, the rest are counted", () => {
    const done = Array.from({ length: DONE_SHOWN + 4 }, (_, i) => row(`d${i}`, "gray"));
    const waiting = Array.from({ length: DONE_SHOWN + 4 }, (_, i) => row(`w${i}`, "amber"));
    const s = sideSections([...waiting, ...done]);
    expect(s[0]).toMatchObject({ id: "waiting", hidden: 0 });
    expect(s[0]?.items).toHaveLength(DONE_SHOWN + 4);
    expect(s[1]).toMatchObject({ id: "done", hidden: 4 });
    expect(s[1]?.items).toHaveLength(DONE_SHOWN);
  });
  it("all done ones show once the person asked for them", () => {
    const done = Array.from({ length: DONE_SHOWN + 2 }, (_, i) => row(`d${i}`, "green"));
    expect(sideSections(done, { allDone: true })[0]).toMatchObject({ hidden: 0 });
    expect(sideSections(done, { allDone: true })[0]?.items).toHaveLength(DONE_SHOWN + 2);
  });
  it("the open task stays visible even when it is past the folded ones", () => {
    const done = Array.from({ length: DONE_SHOWN + 3 }, (_, i) => row(`d${i}`, "green"));
    const last = `d${DONE_SHOWN + 2}`;
    const s = sideSections(done, { selected: last })[0];
    expect(s?.items.map((x) => x.id)).toContain(last);
    expect(s?.hidden).toBe(2);
  });
});

// D-881 (Simo 3.12.2026: "how will I navigate with over 500 tasks?"): the three groups stay; a search by title and a
// project picker narrow all of them, and a long done group opens a page at a time.
describe("sideSections with many done rows", () => {
  const done = (n: number) => Array.from({ length: n }, (_, i) => row(`d${i}`, "green"));
  it("shows as many done rows as it is told, and counts the rest", () => {
    const s = sideSections(done(250), { shown: 100 })[0];
    expect(s?.items).toHaveLength(100);
    expect(s?.hidden).toBe(150);
  });
  it("the open task stays in sight past the shown ones", () => {
    const s = sideSections(done(250), { shown: 100, selected: "d240" })[0];
    expect(s?.items.map((x) => x.id)).toContain("d240");
    expect(s?.items).toHaveLength(101);
    expect(s?.hidden).toBe(149);
  });
  it("a session whose part is the open task stays in sight too", () => {
    const rows = [...done(20).map((x) => ({ ...x, subs: [] as { id: string }[] })), { ...row("conv", "green"), subs: [{ id: "part" }] }];
    const s = sideSections(rows, { selected: "part" })[0];
    expect(s?.items.map((x) => x.id)).toContain("conv");
  });
});

describe("doneShown", () => {
  it("without a filter the first few; a click opens a page more", () => {
    expect(doneShown(false, 0)).toBe(DONE_SHOWN);
    expect(doneShown(false, 1)).toBe(DONE_SHOWN + DONE_STEP);
    expect(doneShown(false, 2)).toBe(DONE_SHOWN + 2 * DONE_STEP);
  });
  it("with a filter on the done group is not folded to the first few: a whole page shows", () => {
    expect(doneShown(true, 0)).toBe(DONE_STEP);
    expect(doneShown(true, 1)).toBe(2 * DONE_STEP);
  });
});

describe("filterTasks", () => {
  const task = (id: string, text: string, project: string | null, subs?: { id: string; text: string }[]) => ({ id, text, project, tone: "green" as const, ...(subs ? { subs } : {}) });
  const tasks = [
    task("a", "Fix the discount rounding", "p1"),
    task("b", "Goal: Add a search field to the orders page", "p2"),
    task("c", "Поправи закръглянето на отстъпката", "p1"),
    task("d", "A talk about nothing", null),
    task("e", "Checkout redesign", "p2", [{ id: "e1", text: "Oracle for the discount tests" }, { id: "e2", text: "Final check" }]),
  ];
  const ids = (q: string, project: string | null = null, selected: string | null = null) => filterTasks(tasks, { q, project }, selected).rows.map((x) => x.id);

  it("no filter leaves the list as it is", () => {
    expect(filterOn({ q: "", project: null })).toBe(false);
    expect(filterOn({ q: "   ", project: null })).toBe(false);
    expect(filterTasks(tasks, { q: " ", project: null }).rows).toBe(tasks);
    expect(filterTasks(tasks, { q: "", project: null }).matched).toBe(5);
  });
  it("a filter is on with words or with a project", () => {
    expect(filterOn({ q: "x", project: null })).toBe(true);
    expect(filterOn({ q: "", project: "p1" })).toBe(true);
  });
  it("the title is searched whatever the case, in any language", () => {
    expect(ids("DISCOUNT")).toEqual(["a", "e"]);
    expect(ids("закръгл")).toEqual(["c"]);
    expect(ids("ЗАКРЪГЛЯНЕТО")).toEqual(["c"]);
  });
  it("every word has to be in the title, in any order", () => {
    expect(ids("rounding fix")).toEqual(["a"]);
    expect(ids("  search   orders ")).toEqual(["b"]);
    expect(ids("fix orders")).toEqual([]);
  });
  it("the model's Goal: prefix is not part of the title", () => {
    expect(ids("goal")).toEqual([]);
  });
  it("a session is found by the title of one of its parts", () => {
    expect(ids("oracle")).toEqual(["e"]);
    expect(titleHit(tasks[4] as (typeof tasks)[number], "oracle")).toBe(false);
    expect(titleHit(tasks[4] as (typeof tasks)[number], "checkout")).toBe(true);
    expect(titleHit(tasks[4] as (typeof tasks)[number], "")).toBe(true);
  });
  it("a project leaves only its tasks; the words narrow within it", () => {
    expect(ids("", "p1")).toEqual(["a", "c"]);
    expect(ids("discount", "p2")).toEqual(["e"]);
    expect(ids("", "p2")).toEqual(["b", "e"]);
  });
  it("the open task stays in the list, in its place, and is not counted as found", () => {
    const r = filterTasks(tasks, { q: "rounding", project: null }, "d");
    expect(r.rows.map((x) => x.id)).toEqual(["a", "d"]);
    expect(r.matched).toBe(1);
    expect(ids("zzz", null, "e2")).toEqual(["e"]);
    expect(filterTasks(tasks, { q: "zzz", project: null }, "e2").matched).toBe(0);
  });
  it("nothing found is an empty list and a zero", () => {
    expect(filterTasks(tasks, { q: "zzz", project: "p1" })).toEqual({ rows: [], matched: 0 });
  });
});

// D-883: with a filter on, the list asks the server, which searches the whole list (the everyday one is the newest 100)
describe("the search's address and what the server reads from it", () => {
  const P = "d0000000-0000-4000-8000-0000000000b1";
  it("the words and the project go in the address; the server reads the same filter back", () => {
    const url = listSearchUrl({ q: "  dual  prices ", project: P });
    expect(url).toBe(`/api/tasks/list?q=dual+prices&project=${P}`);
    expect(listFilterOf(new URL(url, "http://x").searchParams)).toEqual({ q: "dual prices", project: P });
    expect(listSearchUrl({ q: "цени в евро", project: null })).toBe("/api/tasks/list?q=%D1%86%D0%B5%D0%BD%D0%B8+%D0%B2+%D0%B5%D0%B2%D1%80%D0%BE");
    expect(listFilterOf(new URLSearchParams("q=%D1%86%D0%B5%D0%BD%D0%B8"))).toEqual({ q: "цени", project: null });
    expect(listSearchUrl({ q: "", project: P })).toBe(`/api/tasks/list?project=${P}`);
  });
  it("no filter, a project that is not an id, or words too long: nothing to search", () => {
    expect(listFilterOf(new URLSearchParams(""))).toBeNull();
    expect(listFilterOf(new URLSearchParams("q=+++"))).toBeNull();
    expect(listFilterOf(new URLSearchParams("project=shop"))).toBeNull();
    expect(listFilterOf(new URLSearchParams(`q=${"a".repeat(201)}`))).toBeNull();
    expect(listFilterOf(new URLSearchParams(`q=${"a".repeat(200)}`))).toEqual({ q: "a".repeat(200), project: null });
  });
});

describe("ListFound", () => {
  const row = { id: "t_1", href: "/?task=t_1", text: "Fix", tone: "green", label: "Closed", ago: "2 hours ago", when: "2h", project: null, projectName: "" };
  it("the server's reply is read as rows of the list", () => {
    const r = ListFound.safeParse({ tasks: [{ ...row, subs: [{ id: "t_2", href: "/?task=t_2", text: "Part", tone: "gray", label: "Closed", ago: "1h" }], review: true }], found: 1 });
    expect(r.success && r.data.tasks[0]?.subs?.[0]?.id).toBe("t_2");
  });
  it("anything else is refused", () => {
    expect(ListFound.safeParse({ tasks: [{ ...row, tone: "pink" }], found: 1 }).success).toBe(false);
    expect(ListFound.safeParse({ tasks: [{ ...row, href: "https://evil.example/" }], found: 1 }).success).toBe(false);
    expect(ListFound.safeParse({ error: "not_signed_in" }).success).toBe(false);
  });
});

describe("withOpen", () => {
  const rows = [{ id: "a" }, { id: "b", subs: [{ id: "b1" }] }];
  const local = [{ id: "x" }, { id: "y", subs: [{ id: "y1" }] }, { id: "a" }];
  it("the open task stays in what the server found: taken from the page's own list, put first", () => {
    expect(withOpen(rows, local, "x").map((r) => r.id)).toEqual(["x", "a", "b"]);
    expect(withOpen(rows, local, "y1").map((r) => r.id)).toEqual(["y", "a", "b"]);
  });
  it("nothing is added when it is already there, when nothing is open, or when the page does not have it", () => {
    expect(withOpen(rows, local, "a")).toBe(rows);
    expect(withOpen(rows, local, "b1")).toBe(rows);
    expect(withOpen(rows, local, null)).toBe(rows);
    expect(withOpen(rows, local, "zzz")).toBe(rows);
  });
});

describe("listProjects", () => {
  const task = (project: string | null, projectName: string) => ({ project, projectName });
  it("each project that has tasks, once, by name", () => {
    expect(listProjects([task("2", "local/shop"), task("1", "local/bakery"), task("2", "local/shop"), task(null, "")])).toEqual([{ id: "1", label: "bakery" }, { id: "2", label: "shop" }]);
  });
  it("two projects with the same short name keep their whole names", () => {
    expect(listProjects([task("1", "acme/api"), task("2", "local/api"), task("3", "local/web")])).toEqual([{ id: "1", label: "acme/api" }, { id: "2", label: "local/api" }, { id: "3", label: "web" }]);
  });
  it("a project whose name is not known is left out", () => {
    expect(listProjects([task("9", "")])).toEqual([]);
  });
});

describe("listProject", () => {
  const projects = [{ id: "1", label: "bakery" }, { id: "2", label: "shop" }];
  it("the remembered project, while it still has tasks", () => {
    expect(listProject("2", projects)).toBe("2");
    expect(listProject("7", projects)).toBeNull();
    expect(listProject(null, projects)).toBeNull();
    expect(listProject("", projects)).toBeNull();
  });
});

describe("shortProject", () => {
  it("the repository's own name without its owner", () => {
    expect(shortProject("local/bakery-shop")).toBe("bakery-shop");
    expect(shortProject("acme/api")).toBe("api");
    expect(shortProject("plain")).toBe("plain");
    expect(shortProject("")).toBe("");
  });
});

describe("agoShort", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  const at = (s: number) => new Date(now.getTime() - s * 1000).toISOString();
  it("a compact time that fits beside a title, in the person's language", () => {
    expect(agoShort(at(5), now, "en")).toBe("now");
    expect(agoShort(at(5 * 60), now, "en")).toBe("5m");
    expect(agoShort(at(6 * 3600), now, "en")).toBe("6h");
    expect(agoShort(at(3 * 86400), now, "en")).toBe("3d");
    expect(agoShort(at(6 * 3600), now, "bg")).toBe("6 ч");
    expect(agoShort(at(5 * 60), now, "bg")).toBe("5 мин");
    expect(agoShort(at(5), now, "bg")).toBe("сега");
  });
  it("past a week the date itself", () => {
    expect(agoShort("2026-11-12T10:00:00Z", now, "en")).toBe("12/11");
    expect(agoShort("2026-11-12T10:00:00Z", now, "bg")).toBe("12.11");
  });
  it("a broken time says nothing", () => {
    expect(agoShort("nope", now, "en")).toBe("");
  });
});

describe("rowNote", () => {
  const en = translator("en");
  const bg = translator("bg");
  it("a state that only repeats its group's heading is left out; the project stays", () => {
    expect(rowNote("Waiting for you", "waiting", "bakery-shop", en)).toBe("bakery-shop");
    expect(rowNote("Running", "running", "bakery-shop", en)).toBe("bakery-shop");
    expect(rowNote("Чака теб", "waiting", "bakery-shop", bg)).toBe("bakery-shop");
  });
  it("a conversation waiting for the person says only that it is a conversation", () => {
    expect(rowNote("Conversation, waiting for you", "waiting", "online-shop", en)).toBe("Conversation · online-shop");
    expect(rowNote("Разговор, чака теб", "waiting", "online-shop", bg)).toBe("Разговор · online-shop");
  });
  it("a state that says why keeps its words", () => {
    expect(rowNote("Ready for your review", "waiting", "online-shop", en)).toBe("Ready for your review · online-shop");
    expect(rowNote("Failed", "waiting", "", en)).toBe("Failed");
    expect(rowNote("Running", "done", "x", en)).toBe("Running · x");
  });
});

// D-885 (Simo 4.12.2026: "the tasks ordered by project, the filters as they are, a search, and the projects split with
// a dropdown"): the list can show one section per project that opens and closes; inside it the rows keep the order of
// what the person does (waiting, running, done).
describe("projectSections (D-885)", () => {
  const task = (id: string, tone: "amber" | "red" | "blue" | "green" | "gray", project: string | null, projectName = project ? `local/${project}` : "") => ({ id, tone, project, projectName });
  it("one section per project; inside it waiting, then running, then done", () => {
    const s = projectSections([task("d1", "green", "shop"), task("r1", "blue", "shop"), task("w1", "amber", "shop")]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ id: "shop", label: "shop", waiting: 1, running: 1, hidden: 0 });
    expect(s[0]?.items.map((x) => x.id)).toEqual(["w1", "r1", "d1"]);
  });
  it("the project with something waiting comes first, then the one that runs, then the done ones", () => {
    const s = projectSections([task("a", "green", "old"), task("b", "blue", "busy"), task("c", "red", "urgent")]);
    expect(s.map((x) => x.id)).toEqual(["urgent", "busy", "old"]);
  });
  it("a project with waiting or running work starts open, one with only done work closed, the open task's always open", () => {
    const s = projectSections([task("w", "amber", "a"), task("r", "blue", "b"), task("d", "green", "c"), task("e", "gray", "d")], { selected: "e" });
    expect(Object.fromEntries(s.map((x) => [x.id, x.open]))).toEqual({ a: true, b: true, c: false, d: true });
  });
  it("tasks without a project have their own section, last", () => {
    const s = projectSections([task("n", "amber", null), task("d", "green", "shop")]);
    expect(s.map((x) => [x.id, x.label])).toEqual([["shop", "shop"], ["", null]]);
  });
  it("a long done part of a project shows its first few; the open task stays in sight", () => {
    const done = Array.from({ length: PROJECT_DONE_SHOWN + 3 }, (_, i) => task(`d${i}`, "green", "shop"));
    const last = `d${PROJECT_DONE_SHOWN + 2}`;
    const s = projectSections(done, { selected: last })[0];
    expect(s?.items.map((x) => x.id)).toContain(last);
    expect(s?.items).toHaveLength(PROJECT_DONE_SHOWN + 1);
    expect(s?.hidden).toBe(2);
    expect(projectSections(done, { allDone: ["shop"] })[0]?.hidden).toBe(0);
  });
  it("two projects with the same short name keep their whole names", () => {
    const s = projectSections([task("1", "amber", "p1", "acme/api"), task("2", "amber", "p2", "local/api")]);
    expect(s.map((x) => x.label)).toEqual(["acme/api", "local/api"]);
  });
  it("an empty list has no sections", () => {
    expect(projectSections([])).toEqual([]);
  });
});

describe("listView (D-885)", () => {
  it("by project unless the person chose the order of action", () => {
    expect(listView(null)).toBe("projects");
    expect(listView("action")).toBe("action");
    expect(listView("projects")).toBe("projects");
    expect(listView("junk")).toBe("projects");
  });
});
