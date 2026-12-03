import type { Tone } from "./status";
import { shortProject } from "./side-list";
import { groupTasks } from "./task-groups";

// D-867 (Simo 3.12.2026): the projects as cards — the name, the state, the last task with its verdict and one line of
// what the project is (from its approved brief); a card opens the project's own page (/projects/<id>). Pure: the page
// gathers the data from the sources it already had (the repos, the briefs, the task list of D-624).
export type ProjectState = "meet" | "stale" | "rules" | "ready";
export interface CardRepo { id: string; full_name: string; harness_stale: boolean; proposal: { status: string } | null }
export interface CardTask { id: string; href: string; text: string; tone: Tone; label: string; ago: string; when?: string; project: string | null }
export interface ProjectCard {
  id: string; name: string; fullName: string; state: ProjectState; about: string | null;
  last: { id: string; href: string; text: string; tone: Tone; label: string; when: string } | null;
  waiting: number; running: number; done: number;
}

/** what the person does next about the project: get to know it (no task before its interview, D-600), look at its
 * rules again (the project changed under them), approve its rules, or nothing — it is ready for tasks */
export function projectState(r: CardRepo, briefApproved: boolean): ProjectState {
  if (!briefApproved) return "meet";
  if (r.harness_stale) return "stale";
  if (r.proposal?.status !== "approved") return "rules";
  return "ready";
}

/** the browser tab of a project's page: the project first, then the section (people read beginnings) */
export function projectTitle(fullName: string, section: string): string {
  return `${shortProject(fullName) || fullName} · ${section}`;
}

export function projectCards(repos: readonly CardRepo[], about: ReadonlyMap<string, string | null>, briefs: ReadonlySet<string>, tasks: readonly CardTask[]): ProjectCard[] {
  const order = new Map<string, number>();
  tasks.forEach((x, i) => { if (x.project && !order.has(x.project)) order.set(x.project, i); });
  const cards = repos.map((r): ProjectCard => {
    const mine = tasks.filter((x) => x.project === r.id);
    const g = Object.fromEntries(groupTasks(mine).map((x) => [x.id, x.items.length]));
    const first = mine[0];
    return {
      id: r.id, name: shortProject(r.full_name) || r.full_name, fullName: r.full_name, state: projectState(r, briefs.has(r.id)), about: about.get(r.id) ?? null,
      last: first ? { id: first.id, href: first.href, text: first.text, tone: first.tone, label: first.label, when: first.when ?? first.ago } : null,
      waiting: g.waiting ?? 0, running: g.running ?? 0, done: g.done ?? 0,
    };
  });
  const at = (c: ProjectCard) => order.get(c.id) ?? Number.POSITIVE_INFINITY;
  return cards.sort((a, b) => at(a) - at(b) || a.name.localeCompare(b.name));
}
