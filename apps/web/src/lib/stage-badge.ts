import type { TourPath } from "@mandat/contract";
import type { Key } from "../i18n/t";

// D-837 (night plan, Simo 3.12.2026): the LIVE / PREPARED badge in the corner of every step of the tour, pure. It comes
// from which task is on the screen and never lies: the task Simo just said and the project page are what they are now;
// the live task is LIVE only once its agent was started during the show (its spec and exam were prepared before);
// the caught and the finished task are PREPARED, with the time of their verdict — "today" only when it is today.

export type BadgeKind = "live" | "prepared";
export function badgeKindOf(o: { path: TourPath; jobStarted: boolean }): BadgeKind | null {
  switch (o.path) {
    case "start":
    case "new_chat":
    case "project":
      return "live";
    case "live":
      return o.jobStarted ? "live" : "prepared";
    case "caught":
    case "done":
      return "prepared";
    default:
      return null;
  }
}

const two = (n: number): string => String(n).padStart(2, "0");
export function stageBadge(o: { kind: BadgeKind; at: string | null; now: Date }): { kind: BadgeKind; key: Key; vars: Record<string, string> } {
  if (o.kind === "live") return { kind: "live", key: "stage.badge.live", vars: {} };
  const at = o.at ? new Date(o.at) : null;
  if (!at || Number.isNaN(at.getTime())) return { kind: "prepared", key: "stage.badge.preparedNoTime", vars: {} };
  const time = `${two(at.getHours())}:${two(at.getMinutes())}`;
  const today = at.getFullYear() === o.now.getFullYear() && at.getMonth() === o.now.getMonth() && at.getDate() === o.now.getDate();
  return today ? { kind: "prepared", key: "stage.badge.preparedToday", vars: { time } } : { kind: "prepared", key: "stage.badge.prepared", vars: { date: `${two(at.getDate())}.${two(at.getMonth() + 1)}`, time } };
}
