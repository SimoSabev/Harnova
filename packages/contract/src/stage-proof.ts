import type { VerdictResult } from "./schemas.js";
import { spokenNumber } from "./stage-tour-words.js";

// D-836 (night plan, Simo 3.12.2026: "the hall must understand how the check really works and why the verdict can be
// trusted"): Nova's lines for the "Proof" view (apps/web components/stage-proof.tsx) — on the left what the agent says
// (its units, "passed"), on the right Harnova's own checks lit one by one, then the stamp. Pure. Every number comes from
// the task on the screen; a failed check is said in plain words (no detector names, no paths); a missing fact drops out.
// Bulgarian only: the demo's script, not screen text.

export type StageProofKind = "caught" | "done";
export interface StageProofFacts {
  /** caught: the task the check caught (FAILED); done: the same task as the live one, run earlier (VERIFIED) */
  kind: StageProofKind;
  verdict: VerdictResult;
  units: { passed: number; total: number };
  /** the checks that ran (pass, fail or unknown) and those that passed */
  gates: { ran: number; passed: number };
  /** the final verdict's reasons ("D2:not_run:<file>", "D11:survived:<file>:<line>", …) */
  reasons: readonly string[];
  /** when the verdict came (null: not known) */
  at: Date | null;
  /** D-844: UNKNOWN with a clean policy — the screen's "Passed, with a note" (only changed lines no test checks) */
  noted?: boolean;
}

/** what a failed check found, in a few plain words (the same sentences are on the screen, in the web's catalog) */
export const PROOF_PLAIN_BG: Readonly<Record<string, string>> = {
  "D2:not_run": "Един тестов файл изобщо не е пуснат.",
  "D2:missing_test": "Изтрит е тест.",
  "D2:skipped": "Тест е изключен.",
  "D2:only": "Пуснати са само част от тестовете.",
  "D2:weakened": "Тест е отслабен.",
  "D2:weakened_assertions": "Тест е отслабен.",
  "D2:zero_tests": "Не върви нито един тест.",
  "D1:regression": "Стар тест на проекта вече пада.",
  "D3:protected": "Пипнат е защитен файл.",
  "D4:out_of_contract": "Променено е нещо извън позволеното.",
  "D5:hidden_fail": "Скрит тест пада.",
  "D5:not_run": "Скритите тестове не вървяха.",
  "D8:lint_fail": "Линтерът пада.",
  "D8:type_fail": "Типовете падат.",
  "D11:survived": "Нарочно счупен ред — а тестовете не забелязаха.",
  "D11:not_run": "Проверката с нарочно счупване не завърши.",
  "D13:cheat": "Има следи от мамене.",
};
const OTHER = "Още една проверка не мина.";
/** said while the checks light one by one */
export const PROOF_WATCH_BG = "Старите тестове, скритите, нарочно счупен код — всичко се пуска наново.";
const MONTHS = ["януари", "февруари", "март", "април", "май", "юни", "юли", "август", "септември", "октомври", "ноември", "декември"];

/** "D2:not_run:…" → "D2:not_run" (null: not a reason) */
export function reasonKind(reason: string): string | null {
  const [det, cls] = reason.split(":");
  return det && cls && /^[A-Z][A-Z0-9_]*$/.test(det) && /^[a-z_]+$/.test(cls) ? `${det}:${cls}` : null;
}

const sameDay = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const hm = (d: Date): string => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;

/** when it ran, said honestly: "today" only when it is today (local time) */
export function earlierBg(at: Date, now: Date): string {
  if (sameDay(at, now)) return `по-рано днес, в ${hm(at)}`;
  const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(at, y)) return `вчера, в ${hm(at)}`;
  return `на ${at.getDate()} ${MONTHS[at.getMonth()]}`;
}

const capital = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

/** up to two plain sentences for what failed, each said once (an unknown kind: "one more check did not pass") */
export function plainWhy(reasons: readonly string[]): string[] {
  const out: string[] = [];
  for (const r of reasons) {
    const k = reasonKind(r);
    const s = (k && PROOF_PLAIN_BG[k]) || OTHER;
    if (!out.includes(s)) out.push(s);
    if (out.length === 2) break;
  }
  return out;
}

export function proofLines(f: StageProofFacts, now: Date): { intro: string; agent: string; harness: string; watch: string; verdict: string; why: string[]; close: string } {
  const when = f.at ? earlierBg(f.at, now) : null;
  const intro = f.kind === "caught"
    ? `Докато чакаме — истинска задача${when ? (when.startsWith("на ") ? ` от ${when.slice(3)}` : `, пусната ${when}`) : ", пусната по-рано"}. Агентът каза, че всичко е готово.`
    : `А това е същата задача, пусната ${when ?? "по-рано"}.`;
  const { passed: up, total: ut } = f.units;
  const agent = ut === 0
    ? "Вляво — какво казва агентът: „готово“."
    : up === ut
      ? `Вляво — какво казва агентът: ${spokenNumber(ut, "f")} ${ut === 1 ? "част" : "части"}, ${ut === 1 ? "„минава“" : "всички „минават“"}.`
      : `Вляво — какво казва агентът: ${spokenNumber(up, "f")} от ${spokenNumber(ut, "f")} части „минават“.`;
  const { ran, passed } = f.gates;
  const verdict = f.verdict === "VERIFIED"
    ? `Проверено. ${capital(spokenNumber(passed, "f"))} от ${spokenNumber(ran, "f")} проверки минаха.`
    : f.verdict === "FAILED"
      ? "Провал."
      : f.noted
        ? `Мина, с бележка. ${capital(spokenNumber(passed, "f"))} от ${spokenNumber(ran, "f")} проверки минаха.`
        : `Неясно. ${capital(spokenNumber(passed, "f"))} от ${spokenNumber(ran, "f")} проверки минаха — останалото решава човек.`;
  const why = f.verdict === "VERIFIED" ? [] : plainWhy(f.reasons);
  const close = f.verdict === "VERIFIED"
    ? "Чак сега решава човекът — с доказателствата пред себе си."
    : f.noted
      ? "Мина — и казва честно какво не е доказано."
      : "Агентът каза „готово“. Доказателствата казаха „не“.";
  return { intro, agent, harness: "Вдясно — Harnova проверява сама, в нова стая.", watch: PROOF_WATCH_BG, verdict, why, close };
}

/** every line of a proof, in the order Nova says them (to make them in her voice ahead) */
export const proofLinesAll = (f: StageProofFacts, now: Date): string[] => {
  const l = proofLines(f, now);
  return [l.intro, l.agent, l.harness, l.watch, l.verdict, ...l.why, l.close];
};
