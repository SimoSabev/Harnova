import type { TourPath } from "./stage-tour";
import type { Key } from "../i18n/t";

// D-837 (night plan, Simo 3.12.2026): the LIVE / PREPARED badge in the corner of every step of the tour, pure. It comes
// from which task is on the screen and never lies: the app's pages and the task Simo just said are what they are now;
// the live task is LIVE only once its agent was started during the show (its spec and tests were prepared before), and
// so is its result; the same task finished earlier is PREPARED, with the time of its verdict — "today" only when it is
// today.

export type BadgeKind = "live" | "prepared";
/** D-870: ranHere — the task on the screen is the live one and its agent was started during the show */
export function badgeKindOf(o: { path: Exclude<TourPath, "here">; ranHere: boolean }): BadgeKind {
  switch (o.path) {
    case "live":
    case "result":
      return o.ranHere ? "live" : "prepared";
    // the task the check caught: another task, from before
    case "caught":
      return "prepared";
    default:
      return "live";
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
