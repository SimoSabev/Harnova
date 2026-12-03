"use client";
import { useState } from "react";
import { useT } from "../i18n/client";
import { DONE_STEP, doneShown } from "../lib/side-list";
import { ListRow } from "./workspace";
import type { WsSub } from "./workspace";

// D-881 (Simo 3.12.2026): the rows of one group on a project's page. The done group shows its first few, as the side list
// does; "Show N more done" opens the rest right here, a page at a time (before, "and N more done" was plain text and the
// project's older finished tasks could not be reached from its page). The rows not asked for are not drawn.
export function ProjectTaskRows({ rows, fold }: { rows: readonly (WsSub & { /** the line under the title */ note: string })[]; /** the done group: only its first few show */ fold: boolean }) {
  const t = useT();
  const [more, setMore] = useState(0);
  const shown = fold ? rows.slice(0, doneShown(false, more)) : rows;
  const hidden = rows.length - shown.length;
  return (
    <>
      <ul>{shown.map((x) => <li key={x.id} className="flex"><ListRow x={x} selected={null} note={x.note} /></li>)}</ul>
      {(hidden > 0 || more > 0) && (
        <button type="button" onClick={() => setMore(hidden > 0 ? more + 1 : 0)} className="mt-0.5 w-full rounded-md px-2 py-1 text-left text-xs text-mute transition hover:bg-raised hover:text-ink">
          {hidden > 0 ? t("ws.showDone", { n: Math.min(hidden, DONE_STEP) }) : t("ws.fewerDone")}
        </button>
      )}
    </>
  );
}
