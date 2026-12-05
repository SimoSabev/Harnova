import { z } from "zod";
import { CHAT_TEXT_MAX } from "./conversation.js";
import { Sha256 } from "./schemas.js";
import type { Spec } from "./task-spec.js";
import { HIDDEN_SEGMENT } from "./hidden-path.js";

// D-534 (М1 Х3, docs/prd/heavy-process.md §3): the oracle. After a person approves a spec, a separate agent writes the
// hidden acceptance tests from its criteria; the writer never sees them. Shared here: the oracle agent's instruction,
// the test tags it must use, the oracle's states and the approve body.

export { HIDDEN_SEGMENT, hiddenFileOf, hiddenRootPath, isHiddenPath } from "./hidden-path.js";
export { ORACLE_TITLES_MAX, OracleTitle } from "./task-spec.js";

/** D-536: the oracle agent writes its tests into `__hidden__` folders at any depth; the stored paths are from the repo root */
export const ORACLE_GLOB = `**/${HIDDEN_SEGMENT}/**`;

/** "AC-<n>:" tags a criterion test, "U-<n>:" a test that pins the n-th unchanged behavior (1-based) */
const TAG = /(?:^| > )((?:AC|U)-[1-9]\d{0,3}):/;
export function oracleTag(testId: string): string | null {
  return TAG.exec(testId)?.[1] ?? null;
}
export const unchangedId = (n: number): string => `U-${n + 1}`;

/** D-566: the public API the oracle fixed (its API.md): one item per top-level "- " line, at most 60 */
export const ORACLE_API_MAX = 60;
/** D-571: an item keeps the lines under it (its rules, nested points), joined, up to this many chars */
export const ORACLE_API_ITEM_MAX = 1000;
export function parseOracleApi(md: string): string[] {
  const items: string[][] = [];
  let open = false;
  for (const line of md.split(/\r?\n/)) {
    if (line.startsWith("- ")) {
      items.push([line.slice(2).trim()]);
      open = true;
    } else if (line.trim() === "" || line.startsWith("#")) open = line.trim() === "" && open;
    else if (open && /^\s/.test(line)) items[items.length - 1]?.push(line.trim());
    else open = false;
  }
  return items
    .map((parts) => parts.filter((p) => p !== "").join(" ").slice(0, ORACLE_API_ITEM_MAX))
    .filter((l) => l !== "")
    .slice(0, ORACLE_API_MAX);
}

/** D-566: a writer's text with the API the hidden checks use, as a requirement (the tests themselves stay hidden) */
export function withApi(text: string, api: readonly string[], max: number = CHAT_TEXT_MAX): string {
  const block = apiBlock(api, max);
  if (block === "") return text;
  // the API always fits: the end of the text (the list of other criteria) gives way to it
  return `${text.slice(0, max - block.length)}${block}`;
}

/** D-571: the API block takes up to 3/4 of a text of `max` chars; it keeps whole items and says how many did not fit
 *  (half the text cut the live test's 2349-char API in the middle of its fourth item) */
export function apiBlock(api: readonly string[], max: number): string {
  if (api.length === 0) return "";
  const cap = Math.floor((max * 3) / 4);
  const lines = api.map((a) => `- ${a}`);
  const render = (k: number): string =>
    ["\nPublic API the hidden checks use (provide exactly these exports):", ...lines.slice(0, k), ...(k < lines.length ? [`- … ${lines.length - k} more item(s) did not fit`] : [])].join("\n");
  let k = lines.length;
  while (k > 0 && render(k).length > cap) k--;
  return render(k).slice(0, cap);
}

/** real apps 5.12.2026: the oracle's task takes the room of a job's (the tasks table and the contract take 16000, D-604);
 *  at 4000 a 14-criterion spec was cut to ~80 characters a line, the response shapes were lost and the oracle guessed them */
export const ORACLE_TEXT_MAX = 16000;

/** the oracle agent's task text: tests only, one tag per test, only in __hidden__ folders the runner finds (≤ ORACLE_TEXT_MAX) */
export function oracleTaskText(s: Spec, max: number = ORACLE_TEXT_MAX): string {
  const head: string[] = [
    "Write hidden acceptance tests for the spec below. Do not implement anything.",
    `Write only new test files (*.spec.ts or *.test.ts) and put them in a ${HIDDEN_SEGMENT} folder inside a directory the project's test runner already discovers: look at the test config (e.g. vitest.workspace / vitest.config / jest config / the package test scripts); in a monorepo that is usually inside a package, e.g. packages/<name>/test/${HIDDEN_SEGMENT}/. Do not change any other file.`,
    // D-566 (live test 21.11): tests that guessed new names by regex could not pass whatever the writers built
    `Decide the public API of the new code yourself and import it by exact paths and names; never discover names with import.meta.glob, regular expressions or try/catch. Import modules that do not exist yet inside each test with await import("<exact relative path>"), so the file still loads on the current code and each test fails on its own; existing modules may be imported at the top. Write that API into ${HIDDEN_SEGMENT}/API.md next to your tests, one export per line: - \`path\`: \`name(args): result\` — what it does. List every new function your tests call (also new functions in existing modules) and every new field they read: the writers get only this list (never your tests), so a name you leave out keeps the oracle from being ready.`,
    "For each acceptance criterion write at least one test whose name starts with its id, e.g. it(\"AC-1: ...\").",
    "These tests must FAIL on the current code: they describe behavior that does not exist yet.",
    // real apps 5.12.2026: "404 for an unknown country" was green on base (the route is missing, so 404); told so, the
    // oracle made it 400 to go red and contradicted the spec
    "If the current code already answers with the expected status (e.g. 404 for a route that does not exist yet), make the test fail by the exact error body the criterion names, or by first checking in the same test that a valid request to the same route succeeds; never change the status the criterion names.",
    // real apps 5.12.2026: 3 oracles of 3 contradicted their spec (a nested shape, "400 or 404", null points the spec leaves out)
    "The criteria are exact: test the response shapes, status codes and values they name, as written (a field at the top level stays at the top level; a value the criterion leaves out stays out); never accept an alternative the criterion does not allow (no \"400 or 404\"), and compare exact numbers exactly.",
    // real apps 5.12.2026: with no unchanged behavior the oracle still wrote a U-1 test (unknown_tag, not ready)
    ...(s.unchanged.length > 0
      ? ["For each unchanged behavior write at least one test whose name starts with its id, e.g. it(\"U-1: ...\").", "These tests must PASS on the current code: they pin what must stay as it is."]
      : ["There is no unchanged behavior in this spec: write no U- tests."]),
    "Every test name starts with exactly one id; import the code under test by relative paths from your test file.",
    // real apps 5.12.2026: the AC-1 test called /api/me (AC-4) and assumed registering logs in (the spec never said so);
    // the job builds criteria unit by unit, so that unit could never pass and the job parked
    "A test for one criterion must not rely on behavior that only another criterion asks for (the work is built criterion by criterion); set up its state with the endpoints the spec gives, and assume nothing the spec does not say.",
    // D-730: the titles are shown to the person under each criterion before they approve the tests
    "After its id, name each test with one plain sentence of the behavior it checks, with no numbers and no quoted strings: a person reads these titles under each criterion before approving your tests.",
    `Goal: ${s.goal}`,
  ];
  const crit = s.criteria.map((c) => ({ id: c.id, text: `WHEN ${c.when.trim()} THE SYSTEM SHALL ${c.shall.trim()} (proof: ${c.proof})` }));
  const unch = s.unchanged.map((u, n) => ({ id: unchangedId(n), text: u.trim() }));
  const render = (cut: number | null): string => {
    const line = (x: { id: string; text: string }) => `${x.id}: ${cut !== null && x.text.length > cut ? `${x.text.slice(0, cut)}…` : x.text}`;
    return [...head, "Acceptance criteria:", ...crit.map(line), "Unchanged behavior:", ...(unch.length > 0 ? unch.map(line) : ["-"])].join("\n");
  };
  // live test 20.11: a long spec was cut at its end, so the last unchanged behaviors never reached the agent; now every
  // line keeps its id and long lines are shortened evenly until the whole text fits the task
  let text = render(null);
  for (let cut = 400; text.length > max && cut >= 20; cut -= 10) text = render(cut);
  return text.slice(0, max);
}

/** a mutant of the work's code that every hidden test let through (D11.mutation evidence) */
export const SurvivedMutant = z.object({ path: z.string().max(400), line: z.number().int().min(1), from: z.string().max(400), to: z.string().max(400) });
export type SurvivedMutant = z.infer<typeof SurvivedMutant>;

/** live test 24.11.2026 (D-592): an oracle built again after a parked job learns which changes to the work's code its tests
 *  did not notice; at most 5, each part shortened, so the spec keeps its room */
export function survivedNote(ms: readonly SurvivedMutant[]): string {
  if (ms.length === 0) return "";
  const cut = (x: string, n: number) => (x.length > n ? `${x.slice(0, n)}…` : x);
  const list = ms.slice(0, 5).map((m) => `- ${cut(m.path, 120)}:${m.line} ${cut(m.from, 40)} → ${cut(m.to, 40)}`);
  return [
    "",
    "",
    "The last work on this spec passed every hidden test even with these changes to its code (surviving mutants), so the tests did not notice them:",
    ...list,
    "Add assertions that fail on each: check the exact values the API returns, also on error paths, not only side effects.",
  ].join("\n");
}

/** building → the oracle agent runs; not_ready → the result lists why; ready → a person may approve; failed → no output */
export const OracleStatus = z.enum(["building", "not_ready", "ready", "approved", "failed"]);
export type OracleStatus = z.infer<typeof OracleStatus>;

export const OracleProblemKind = z.enum(["no_tests", "non_test_change", "untagged_test", "unknown_tag", "untagged_criterion", "green_on_base", "unchanged_untagged", "unchanged_red", "not_run", "not_discovered", "no_api"]);
export const OracleProblem = z.object({ kind: OracleProblemKind, id: z.string().max(300) }).strict();
export type OracleProblem = z.infer<typeof OracleProblem>;

/** D-731: approving over the second reader's advice is the person's explicit choice */
export const OracleApproveBody = z.object({ oracle_hash: Sha256, over_advice: z.literal(true).optional() }).strict();

/** D-731: the second reader of a ready oracle (a model, an advisor only): none → not asked; queued/running → reading;
 *  done → its advice is stored; unavailable → no model or no usable answer (nothing blocks) */
export const OracleReviewStatus = z.enum(["none", "queued", "running", "done", "unavailable"]);
export type OracleReviewStatus = z.infer<typeof OracleReviewStatus>;
/** one concern of the second reader: its hidden tests contradict the criterion, or miss what it says. Untrusted text:
 *  shown to the person as the reader's words, never to the writer, never part of a verdict */
export const ORACLE_ADVICE_MAX = 20;
export const OracleAdvice = z.object({ id: z.string().regex(/^(?:AC|U)-[1-9]\d{0,3}$/), kind: z.enum(["contradicts", "misses"]), text: z.string().trim().min(1).max(400) }).strict();
export type OracleAdvice = z.infer<typeof OracleAdvice>;

/** D-593 (live test 24.11.2026): "Build oracle again" may carry a person's note on what the last oracle got wrong */
export const ORACLE_NOTE_MAX = 1000;
export const OracleBuildBody = z.object({ note: z.string().trim().max(ORACLE_NOTE_MAX).optional() }).strict();
export type OracleBuildBody = z.infer<typeof OracleBuildBody>;
/** the person's note as the oracle agent reads it (their words, after the spec); nothing for no note */
export function personNote(note: string | undefined): string {
  const n = note?.trim() ?? "";
  return n === "" ? "" : `\n\nA person who read the last oracle says what it got wrong; follow it where it agrees with the spec:\n${n}`;
}

/** D-534: a writer's mutants must be killed by the hidden tests at least this often, or the verdict is not VERIFIED */
export const ORACLE_MIN_KILL = 0.6;
