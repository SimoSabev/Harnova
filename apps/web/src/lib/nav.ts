import type { Key } from "../i18n/t";

// D-384: three sections; D-409 (E9d): research has its own place next to tasks; D-403: memory too (asked for in the
// side bar). Every other page still opens by its link, from the section it lives under (projects → rules; settings →
// accounts, system, tools, roles, local access); the side bar lights up that section.
export type Page = "home" | "tasks" | "overview" | "library" | "board" | "harness" | "new" | "task" | "login" | "keys" | "settings" | "agents" | "tools" | "night" | "research" | "system" | "memory" | "metrics";
export type Section = "home" | "tasks" | "research" | "projects" | "memory" | "settings";

// D-809: Home (the dashboard) first; a new task is the chat of the tasks page
export const NAV: readonly { id: Section; href: string; label: Key }[] = [
  { id: "home", href: "/home", label: "nav.home" },
  { id: "tasks", href: "/", label: "nav.tasks" },
  { id: "research", href: "/research", label: "nav.research" },
  { id: "projects", href: "/harness", label: "nav.projects" },
  { id: "memory", href: "/memory", label: "nav.memory" },
  { id: "settings", href: "/settings", label: "nav.settings" },
];

const UNDER: Record<Page, Section | null> = {
  home: "home",
  tasks: "tasks", task: "tasks", new: "tasks", overview: "tasks", library: "tasks", board: "tasks", agents: "tasks", night: "tasks", metrics: "tasks", research: "research",
  harness: "projects",
  memory: "memory",
  settings: "settings", keys: "settings", system: "settings", tools: "settings",
  login: null,
};

export function navActive(page: Page): Section | null {
  return UNDER[page];
}

/** D-386: one page per task — the tasks page with the task open (the old /tasks/:id redirects here). */
export function taskHref(id: string): string {
  return `/?task=${encodeURIComponent(id)}`;
}
