import { parseMandatYml } from "@mandat/contract";
import type { Key } from "../i18n/t";

// D-845 (night before NETIT 2026, part C): while Harnova is shown to a room, the stage sets data-presenting="1" on <html>
// and sends `harnova:presenting` (detail: boolean). Then the screen is clean and large: no email next to the agent, no
// list of tasks, no test projects, the spec as short lines, the exam as red points, the checks open. Everyday work does
// not change. These are the pure parts; lib/client/presenting.ts is the hook and the CSS variant `presenting:` the rest.

export const PRESENTING_EVENT = "harnova:presenting";
export const PRESENTING_ATTR = "data-presenting";
export const presentingOn = (v: string | null | undefined): boolean => v === "1";

const EMAIL = /[^\s@·()]+@[^\s@·()]+\.[^\s@·()]+/g;
const ACCOUNT = /^(claude|codex)@/;

/** D-846: the agent as a room sees it — a subscription's provider and plan, then the word ("subscription"); the email or
 * the account's own name never shows. Any other agent keeps its name, without an email if one is in it. */
export function presentingAgentLabel(id: string, label: string, word: string): string {
  if (ACCOUNT.test(id)) return `${(label.split(" · ")[0] ?? label).trim()} · ${word}`;
  return label.replace(EMAIL, word);
}

// the EARS words in English and Bulgarian ("when", "the system shall"), as escapes: no Cyrillic outside the catalog
const WHEN_WORDS = /^\s*(when|\u043a\u043e\u0433\u0430\u0442\u043e|\u043a\u043e\u0433\u0430)\s+/iu;
const SYS = "\u0441\u0438\u0441\u0442\u0435\u043c\u0430\u0442\u0430";
const MUST = "\u0442\u0440\u044f\u0431\u0432\u0430";
const SHALL_WORDS = new RegExp(`^\\s*(the system shall|the system|${SYS} ${MUST} \u0434\u0430|${SYS} ${MUST}|${SYS})\\s+`, "iu");

function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const at = cut.lastIndexOf(" ");
  return `${(at > max / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:]+$/, "")}…`;
}

function core(s: string, words: RegExp, max: number): string {
  const plain = s.replace(words, "").trim();
  // the details: in brackets after a space, or after a semicolon
  const short = plain.split(/\s\(|;/)[0]?.replace(/[.\s,]+$/, "").trim() ?? "";
  return clip(short === "" ? plain : short, max);
}

/** D-847: an EARS criterion as one short line for a room ("When … → …"); the full text stays behind "Show all" */
export function shortCriterion(c: { when: string; shall: string }, max = 80): { when: string; shall: string } {
  return { when: core(c.when, WHEN_WORDS, max), shall: core(c.shall, SHALL_WORDS, max) };
}

export interface RedPoint { id: string; text: string | null; tests: number }
/** D-848: the exam — each criterion red on the old code (from the oracle's own red_on_base), its words and how many hidden
 * tests check it (all of them red: tests is their sum); null when the oracle gave no such data (nothing is made up) */
export function oracleRed(cells: readonly { criterion_id: string; red: boolean }[], titles: readonly { id: string }[], criteria: readonly { id: string; text: string }[]): { red: RedPoint[]; of: number; tests: number } | null {
  if (cells.length === 0) return null;
  const words = new Map(criteria.map((c) => [c.id, c.text]));
  const red = cells.filter((c) => c.red).map((c) => ({ id: c.criterion_id, text: words.get(c.criterion_id) ?? null, tests: titles.filter((x) => x.id === c.criterion_id).length }));
  // core/oracle.ts: a criterion is red only when every one of its tests failed on the old code, so each of its tests is red
  return { red, of: cells.length, tests: red.reduce((n, r) => n + r.tests, 0) };
}

/** D-849: a room sees only the projects that went through their interview (an approved brief); test projects and a
 * personal site are not shown. Outside presenting every project shows. */
export function shownProjects<P extends { brief: boolean }>(ps: readonly P[], presenting: boolean): P[] {
  return presenting ? ps.filter((p) => p.brief) : [...ps];
}

export interface ProjectRules { allowed: { type: string; paths: string[] }[]; protected: string[]; usd: number; minutes: number; checks: string[] }
/** D-850: the project's approved rules (.mandat.yml) as a room reads them: what each kind of task may touch, what no
 * agent ever touches, the budget of a task and the checks every task must pass */
export function projectRules(yaml: string | null): ProjectRules | null {
  if (!yaml) return null;
  const p = parseMandatYml(yaml);
  if (!p.ok) return null;
  const pol = p.policy;
  return {
    allowed: Object.entries(pol.task_types).flatMap(([type, x]) => (x ? [{ type, paths: [...x.allowed_paths] }] : [])),
    protected: [...pol.protected_paths],
    usd: pol.budgets.task_usd,
    minutes: pol.budgets.task_minutes,
    checks: [...pol.harness.required_detectors],
  };
}

// D-850: the profile's definition of done is written by onboard's propose-profile in fixed English phrases; the room
// reads them in its language. A phrase this list does not know is shown as written.
const DONE: Record<string, Key> = {
  "a test that failed before passes": "presenting.done.failedPasses",
  "no test removed or weakened": "presenting.done.noWeakened",
  "only documentation files change": "presenting.done.docsOnly",
};
export type DoneItem = { key: Key } | { text: string };
/** D-850: "when is a task done" per kind of task, from the approved profile (layer G) */
export function doneItems(dod: unknown): { type: string; items: DoneItem[] }[] {
  if (!dod || typeof dod !== "object") return [];
  return Object.entries(dod as Record<string, unknown>).flatMap(([type, xs]) => {
    if (!Array.isArray(xs)) return [];
    const items = xs.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x): DoneItem => (DONE[x] ? { key: DONE[x] } : { text: x }));
    return items.length > 0 ? [{ type, items }] : [];
  });
}

export type ParkedWhy = { key: Key; where: string } | { raw: string };
export type Parked = { key: Key; result: string; reasons: ParkedWhy[] } | { key: Key; n: number; ids: string };
const FINAL = /^The final check of the whole job did not pass: the result was ([A-Z]+) \((.*)\)\.$/s;
const STILL = /^The final check of the whole job did not pass: criteria still failing after (\d+) extra round\(s\): (.+)\.$/s;
const WHY: Record<string, Key> = { "D2:not_run": "presenting.why.notRun", "D11:survived": "presenting.why.survived" };

/** D-853: the worker parks a job with an English sentence (apps/worker online/job.ts); the final check's stop — the moment
 * the room waits for — is read back into the page's words: the verdict and each reason short (a test never run, a
 * deliberately broken line that survives, with its file). Any other stop stays as written. */
export function parkedReason(q: string | null): Parked | null {
  if (!q) return null;
  const still = STILL.exec(q);
  if (still) return { key: "presenting.job.stillFailing", n: Number(still[1]), ids: still[2] ?? "" };
  const f = FINAL.exec(q);
  if (!f) return null;
  const reasons = (f[2] ?? "").split(/, (?=D\d+[.:])/).filter((r) => r !== "" && r !== "no reason").map((r): ParkedWhy => {
    const m = /^(D\d+:[a-z_]+):([^\s|:]+)/.exec(r);
    const key = m ? WHY[m[1] ?? ""] : undefined;
    return key && m?.[2] ? { key, where: m[2] } : { raw: r };
  });
  return { key: "presenting.job.finalFailed", result: f[1] ?? "", reasons };
}

const DETECTORS = ["D1.base_tests", "D2.inventory", "D3.protected", "D4.contract", "D5.hidden", "D7", "D8.static", "D10.lockfile", "D11.mutation", "D12.ui", "D13.cheat", "D14.perf"];
/** D-850: a required check of the rules ("D3") as the detector whose name the catalog knows ("D3.protected") */
export function detectorOf(d: string): string {
  return DETECTORS.find((x) => x === d || x.startsWith(`${d}.`)) ?? d;
}
