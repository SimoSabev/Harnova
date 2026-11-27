import { ORACLE_NOTE_MAX } from "@mandat/contract";
import type { OracleAdvice, OracleTitle } from "@mandat/contract";
import type { T } from "../i18n/t";

// D-599: the hidden oracle as a grid of cells, one per criterion — red on the base is the proof the oracle can fail
// (coral), a criterion already green on the base is amber (the oracle does not test it yet).
export function OracleGrid({ cells, t }: { cells: { criterion_id: string; red: boolean }[]; t: T }) {
  return (
    <ul aria-label={t("chat.oracle.onBase")} className="mt-2 flex flex-wrap gap-1.5">
      {cells.map((c) => (
        <li key={c.criterion_id} title={`${c.criterion_id} · ${t(c.red ? "chat.oracle.red" : "chat.oracle.green")}`}
          className={`flex h-6 min-w-11 items-center justify-center rounded-[3px] border px-1 font-mono text-[10px] ${c.red ? "border-bad bg-bad-soft text-bad" : "border-warn bg-warn-soft text-warn"}`}>
          <span className="sr-only">{t(c.red ? "chat.oracle.red" : "chat.oracle.green")} · </span>{c.criterion_id}
        </li>
      ))}
    </ul>
  );
}

/**
 * D-730 (critic 27.11, run 6 was approved blind): under each criterion, its own words and the titles of its hidden
 * tests, so a person sees what it will be checked by before approving. Titles only (no path, no body); a title whose
 * values were masked is marked; the oracle agent wrote them, so they are shown as text, never as markup.
 */
export function OracleTitles({ titles, criteria, t }: { titles: readonly OracleTitle[]; criteria: readonly { id: string; text: string }[]; t: T }) {
  const ids = [...new Set(titles.map((x) => x.id))];
  if (ids.length === 0) return null;
  const words = new Map(criteria.map((c) => [c.id, c.text]));
  return (
    <div className="mt-3 border-t border-line pt-3">
      <p className="text-xs text-mute">{t("chat.oracle.titles")}</p>
      <ul className="mt-1.5 space-y-2">
        {ids.map((id) => (
          <li key={id} className="text-xs">
            <p><span className="mr-1.5 font-mono text-[11px] text-mute">{id}</span>{words.get(id) ?? ""}</p>
            <ul className="mt-0.5 list-disc pl-8 text-ink">
              {titles.filter((x) => x.id === id).map((x, k) => (
                <li key={`${id}:${k}`}>
                  {x.title === "" ? <span className="text-faint">{t("chat.oracle.untitled")}</span> : x.title}
                  {x.masked && <span className="ml-1.5 rounded-[3px] bg-line px-1 text-[10px] text-mute">{t("chat.oracle.masked")}</span>}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** D-731: the second reader's concerns as a note for building the oracle again (the person's choice; ≤ ORACLE_NOTE_MAX) */
export function adviceNote(advice: readonly OracleAdvice[]): string {
  return advice.map((a) => `${a.id}: ${a.text}`).join("\n").slice(0, ORACLE_NOTE_MAX);
}
