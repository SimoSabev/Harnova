import type { T } from "../i18n/t";
import type { FeedCheck } from "../lib/chat";
import { checkLabel } from "../lib/status";
import type { Tone } from "../lib/status";
import { SIGNAL, TONE } from "./ui";

// D-1053 (design concept "Дневник"): the verdict is the page. One block on top of a finished task: the verdict word,
// one sentence, the reasons, what was checked (each check by name and result) and the decision. A status is a shape + a
// word + a colour (D-599), so it reads without colour vision.
const EDGE: Record<Tone, string> = { green: "border-t-ok", red: "border-t-bad", amber: "border-t-warn", blue: "border-t-info", gray: "border-t-line-strong" };
const RESULT: Record<string, { tone: Tone; word: "mark.pass" | "mark.fail" | "mark.unknown" }> = {
  pass: { tone: "green", word: "mark.pass" },
  fail: { tone: "red", word: "mark.fail" },
  unknown: { tone: "amber", word: "mark.unknown" },
};
const number = (detector: string): number => Number(/^D(\d+)/.exec(detector)?.[1] ?? 99);

export function VerdictPanel({ t, tone, word, headline, checks, children, actions }: { t: T; tone: Tone; word: string; headline: string; checks: readonly FeedCheck[]; children?: React.ReactNode; actions?: React.ReactNode }) {
  const ran = checks.filter((c) => /^D\d/.test(c.detector) && c.status !== "n/a").sort((a, b) => number(a.detector) - number(b.detector) || a.detector.localeCompare(b.detector));
  return (
    <section aria-label={t("ws.outcome")} data-verdict={tone} className={`rounded-[10px] border border-line border-t-4 bg-panel ${EDGE[tone]}`}>
      <div className="px-5 py-4">
        <p className={`flex items-center gap-3 text-[28px] font-bold leading-9 ${TONE[tone].text}`}>
          <span aria-hidden="true" className={`${SIGNAL[tone].shape} inline-block size-5 shrink-0 ${TONE[tone].mark.replace(" animate-pulse", "")}`} />
          {word}
        </p>
        <div className="mt-1 max-w-[46rem] space-y-1 text-[15px] text-ink">
          <p>{headline}</p>
          {children}
        </div>
      </div>
      {ran.length > 0 && (
        <ul aria-label={t("task.checked")} className="grid border-t border-line sm:grid-cols-2">
          {ran.map((c) => {
            const r = RESULT[c.status] ?? RESULT.unknown!;
            return (
              <li key={c.detector} data-check={c.detector} className={`flex min-w-0 items-center gap-3 border-line px-5 py-2.5 text-sm not-last:border-b ${c.status === "fail" ? "bg-bad-soft" : ""}`}>
                <span aria-hidden="true" className={`${SIGNAL[r.tone].shape} inline-block size-2.5 shrink-0 ${TONE[r.tone].mark}`} />
                <span className="w-7 shrink-0 font-mono text-xs text-mute">{c.detector.split(".")[0]}</span>
                <span className="min-w-0 flex-1">{checkLabel(c.detector, t.lang)}</span>
                <span className={`shrink-0 text-xs font-medium ${TONE[r.tone].text}`}>{t(r.word)}</span>
              </li>
            );
          })}
        </ul>
      )}
      {actions && <div className="border-t border-line px-5 py-4 empty:hidden">{actions}</div>}
    </section>
  );
}
