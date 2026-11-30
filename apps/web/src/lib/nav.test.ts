import { describe, expect, it } from "vitest";
import { NAV, navActive, taskHref } from "./nav";

describe("the side bar (D-384, D-409, D-403)", () => {
  // D-809 (Simo 30.11.2026): the dashboard is its own page, Home; a new task is a clean chat on the tasks page
  it("has six sections: home, tasks, research, projects, memory, settings", () => {
    expect(NAV.map((n) => [n.id, n.href])).toEqual([["home", "/home"], ["tasks", "/"], ["research", "/research"], ["projects", "/harness"], ["memory", "/memory"], ["settings", "/settings"]]);
    expect(navActive("home")).toBe("home");
    expect(navActive("research")).toBe("research");
    expect(navActive("memory")).toBe("memory");
  });

  it("pages that left the bar light up the section they now live under", () => {
    expect(navActive("task")).toBe("tasks");
    expect(navActive("overview")).toBe("tasks");
    expect(navActive("harness")).toBe("projects");
    for (const p of ["keys", "system", "tools", "settings"] as const) expect(navActive(p)).toBe("settings");
    expect(navActive("login")).toBeNull();
  });
});

// D-386: one page per task — the tasks page with the task open.
describe("taskHref (D-386)", () => {
  it("every link to a task opens it on the tasks page", () => {
    expect(taskHref("t_ab_1")).toBe("/?task=t_ab_1");
  });
});
