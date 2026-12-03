import { LOCALE, translate } from "../i18n/t";
import type { Lang, T } from "../i18n/t";
import type { Tone } from "./status";
import { GROUP_LABEL, groupTasks } from "./task-groups";
import type { GroupId } from "./task-groups";

// D-874 (Simo 3.12.2026: "the side bar is very messy"): the list in the order of what the person does — what waits for
// them, then what runs, then what is done (D-613's groups, used here instead of one group per project). One kind of row
// everywhere: the title with a short time beside it, the state and the project under it. Only the done group folds: its
// first few show, the rest open on a click; the open task always stays in sight.
export const DONE_SHOWN = 8;
export interface SideSection<T> { id: GroupId; items: T[]; /** done rows not shown yet */ hidden: number }

export function sideSections<T extends { id: string; tone: Tone }>(tasks: readonly T[], o: { allDone?: boolean; selected?: string | null } = {}): SideSection<T>[] {
  return groupTasks(tasks).map((g) => {
    if (g.id !== "done" || o.allDone || g.items.length <= DONE_SHOWN) return { id: g.id, items: g.items, hidden: 0 };
    const first = g.items.slice(0, DONE_SHOWN);
    const open = g.items.find((x, i) => i >= DONE_SHOWN && x.id === o.selected);
    const items = open ? [...first, open] : first;
    return { id: g.id, items, hidden: g.items.length - items.length };
  });
}

/** a project's own name without its owner ("local/bakery-shop" → "bakery-shop") */
export function shortProject(name: string): string {
  return name.split("/").filter(Boolean).pop() ?? "";
}

/** a compact time that fits beside a title: now, 5 min, 6 h, 3 d; past a week the date */
export function agoShort(iso: string, now: Date, lang: Lang): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const s = Math.max(0, Math.round((now.getTime() - at) / 1000));
  if (s < 60) return translate(lang, "ws.agoNow");
  const unit = (n: number, u: "minute" | "hour" | "day") => new Intl.NumberFormat(LOCALE[lang], { style: "unit", unit: u, unitDisplay: "narrow" }).format(n);
  if (s < 3600) return unit(Math.round(s / 60), "minute");
  if (s < 86400) return unit(Math.round(s / 3600), "hour");
  if (s < 7 * 86400) return unit(Math.round(s / 86400), "day");
  return new Intl.DateTimeFormat(LOCALE[lang], { day: "numeric", month: "numeric" }).format(new Date(at));
}

/** the line under a title: the state, unless it only repeats its group's heading ("Waiting for you" under "Waiting for
 * you"), and the project */
export function rowNote(label: string, group: GroupId, project: string, t: T): string {
  const state = label === t(GROUP_LABEL[group]) ? "" : group === "waiting" && label === t("task.conv.waiting") ? t("ws.rowConversation") : label;
  return state && project ? t("ws.rowState", { state, project }) : state || project;
}
