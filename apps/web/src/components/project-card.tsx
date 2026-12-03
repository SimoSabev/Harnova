import Link from "next/link";
import type { Key, T } from "../i18n/t";
import type { ProjectCard, ProjectState } from "../lib/project-cards";
import { cleanTitle } from "../lib/task-groups";
import { Hex, StatusBadge } from "./ui";

// D-867: a project as a card — its name, its state, one line of what it is, the last task with its verdict and how many
// wait, run and are done. The whole card opens the project's page.
export const STATE_TONE: Record<ProjectState, "green" | "amber" | "red"> = { ready: "green", meet: "amber", rules: "amber", stale: "red" };
export const stateLabel = (t: T, s: ProjectState) => t(`projects.state.${s}` as Key);

export function ProjectCardView({ c, t }: { c: ProjectCard; t: T }) {
  const counts = ([["waiting", c.waiting], ["running", c.running], ["done", c.done]] as const).filter(([, n]) => n > 0);
  return (
    <Link href={`/projects/${c.id}`} aria-label={t("projects.open", { name: c.name })}
      className="group flex h-full flex-col gap-3 rounded-xl border border-line bg-panel p-5 transition-colors hover:border-accent focus-visible:border-accent focus-visible:outline-none">
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span title={c.fullName} className="block truncate font-display text-lg font-semibold text-ink">{c.name}</span>
          <span className="block truncate font-mono text-xs text-faint">{c.fullName}</span>
        </span>
        <StatusBadge tone={STATE_TONE[c.state]} label={stateLabel(t, c.state)} />
      </span>
      <span className={`line-clamp-2 text-sm ${c.about ? "text-ink/90" : "text-mute"}`}>{c.about ?? t("projects.aboutNone")}</span>
      <span className="mt-auto flex flex-col gap-1 border-t border-line pt-3">
        {c.last ? (
          <>
            <span className="text-xs text-mute">{t("projects.last")}</span>
            <span className="flex min-w-0 items-center gap-2">
              <Hex tone={c.last.tone} className="size-2" />
              <span className="min-w-0 flex-1 truncate text-sm text-ink">{cleanTitle(c.last.text)}</span>
              <span className="shrink-0 text-xs tabular-nums text-faint">{c.last.when}</span>
            </span>
            <span className="truncate pl-4 text-xs text-mute">{c.last.label}</span>
          </>
        ) : <span className="text-sm text-mute">{t("projects.noTasks")}</span>}
        {counts.length > 0 && (
          <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-mute">
            {counts.map(([k, n]) => <span key={k} className={k === "waiting" ? "text-warn" : ""}>{t(`projects.counts.${k}`, { n })}</span>)}
          </span>
        )}
      </span>
    </Link>
  );
}
