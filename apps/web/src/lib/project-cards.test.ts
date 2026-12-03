import { describe, expect, it } from "vitest";
import { projectCards, projectState, projectTitle } from "./project-cards";

// D-867 (Simo 3.12.2026): the projects as cards with short info — the name, the state, the last task and its verdict, one
// line of what the project is — each opening the project's own page.
const repo = (id: string, full_name: string, o: { stale?: boolean; proposal?: string | null } = {}) => ({ id, full_name, harness_stale: o.stale ?? false, proposal: o.proposal === null ? null : { status: o.proposal ?? "approved" } });
const task = (id: string, project: string | null, tone: "amber" | "red" | "blue" | "green" | "gray", at = "1 h") => ({ id, href: `/?task=${id}`, text: `task ${id}`, tone, label: `label ${id}`, ago: at, when: at, project, projectName: "" });

describe("projectState", () => {
  it("without an approved brief the project is met first; stale rules come next; rules not approved yet next; else ready", () => {
    expect(projectState(repo("a", "x/a"), false)).toBe("meet");
    expect(projectState(repo("a", "x/a", { stale: true }), false)).toBe("meet");
    expect(projectState(repo("a", "x/a", { stale: true }), true)).toBe("stale");
    expect(projectState(repo("a", "x/a", { proposal: "proposed" }), true)).toBe("rules");
    expect(projectState(repo("a", "x/a", { proposal: null }), true)).toBe("rules");
    expect(projectState(repo("a", "x/a"), true)).toBe("ready");
  });
});

describe("projectCards", () => {
  const repos = [repo("a", "local/alpha"), repo("b", "local/bakery-shop", { proposal: null }), repo("c", "local/calm")];
  const about = new Map([["a", "A shop for tea."], ["b", null]]);
  const tasks = [task("t1", "b", "amber", "1 h"), task("t2", "a", "blue", "2 h"), task("t3", "b", "green", "3 h"), task("t4", "b", "red", "4 h"), task("t5", null, "amber")];
  const cards = projectCards(repos, about, new Set(["a", "b"]), tasks);
  it("the short name, the state and one line of what the project is (from its approved brief)", () => {
    expect(cards.find((c) => c.id === "a")).toMatchObject({ name: "alpha", fullName: "local/alpha", state: "ready", about: "A shop for tea." });
    expect(cards.find((c) => c.id === "b")).toMatchObject({ name: "bakery-shop", state: "rules", about: null });
    expect(cards.find((c) => c.id === "c")).toMatchObject({ state: "meet", about: null, last: null });
  });
  it("the last task with its state, and how many wait for the person, run and are done", () => {
    expect(cards.find((c) => c.id === "b")).toMatchObject({ last: { id: "t1", text: "task t1", label: "label t1", when: "1 h", tone: "amber" }, waiting: 2, running: 0, done: 1 });
    expect(cards.find((c) => c.id === "a")).toMatchObject({ last: { id: "t2" }, waiting: 0, running: 1, done: 0 });
  });
  it("the most recently active project first (the list is newest first); a project without tasks last, by name", () => {
    expect(cards.map((c) => c.id)).toEqual(["b", "a", "c"]);
  });
});

describe("projectTitle", () => {
  it("the browser tab names the project first, then the section (a tab of bakery-shop is not one of five tabs called Projects)", () => {
    expect(projectTitle("local/bakery-shop", "Projects")).toBe("bakery-shop · Projects");
    expect(projectTitle("shop", "Projects")).toBe("shop · Projects");
  });
});
