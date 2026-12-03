import { spokenNumber } from "@mandat/contract";
import type { StageFeed, VerdictResult } from "@mandat/contract";
import { translate } from "../i18n/t";
import type { Key, Params } from "../i18n/t";

// D-868 (Simo 3.12.2026, after the rehearsal in the installed app: "much less talk, no slideshow, show it on the real
// screens, fast, it must never freeze"): Nova's part of the talk as a quick walk through the real app, pure. No dark
// cards, no big words, no slate, no made-for-stage view: every step is a screen of Harnova with one module outlined and
// one short line — an assistant that does things, not a presenter. Every number in a line comes from the task on the
// screen. Every step has a hard time budget (components/stage.tsx clips each of its waits to it). The lines are
// Bulgarian only and live in the catalog (i18n/bg.ts, "stage.say.*"); the steps live here, in apps/web, because a
// change under packages/ changes the tags of the sandbox images and makes the next start of the app build them again.
//
// D-869 (Simo 3.12.2026, after the rehearsal with the real voice: "present how it works — the tests and so on — so it is
// clear to a person who does not know what a harness or a test is; no analogies; terse, with a bit more feeling"): the
// lines now explain the mechanism in plain words on the screens that show it — the goal becomes points; each point has a
// test (said once what a test is, on one real point of the exam); the tests are written before the agent starts, so they
// are red now; the agent never sees them; Harnova runs everything again by itself; the verdict comes from the checks.
// Every line of the tour — the greeting and "tell me the task" too — is the stage's own, made ahead in one voice; the
// live agent only listens (components/stage.tsx, lib/stage-gate.ts).
//
// D-870 (Simo 3.12.2026, after the rehearsal of D-869: "it is good, but you cannot understand how one task works"): the
// tour has a new shape. (1) A quick pass through every page of the app — one short line each: what is done there and
// what it is for. (2) One task, run by her: she says she takes it from Simo, he says it, she sends it, shows that
// Harnova first asks, opens the same task prepared earlier (said as such), explains its criteria and tests, starts the
// agent and says each step as the job's real state changes — nothing is sped up and nothing is played back.
// (3) When the job is sealed she says so by herself and shows its result: the change, how the checks went and why the
// verdict is what it is, and what remains — the merge, which stays Simo's press. (4) She hands back to Simo. If the
// live task gives no result in time (or stops), she says its state and shows the same task finished earlier, as such.
// Simo's two answers the same day: (a) the approval of the start is his press, never hers — a person approves, never the
// assistant: she outlines the button, asks him (the catalog's "stage.say.launch"), waits for his press and only then says that she
// starts; (b) the task the check caught (D-836) stays: it is shown for about a quarter of a minute while the agent
// works, then she is back on the live run.
// Simo after the rehearsal with a real run ("far too long a wait for the real task": a minute on the planning screen
// with nothing said): there is no dead waiting any more. Right after the start she says where the agent is and leaves
// its screen: the caught task, then the walk through the same task finished earlier (said as such) — the change, the
// checks, why, what remains. Then back to the live run: if it is sealed she says so and shows its verdict; if not, she
// names each new state (a state that lasts gets one more line), is never silent there for more than RUN_QUIET_MS, and after RUN_BACK_MS at most says that it
// still works. The live result is a bonus, not a wait.

/** where a step happens: a page of the side bar, the new-task box (the live task's project), the conversation Simo's
 * task just started, the live task, the task the check caught, the result that is walked through — the live task's
 * own if it is sealed by then, else the same task finished earlier — and "here": the screen she is on */
export type TourPath = "home" | "research" | "projects" | "memory" | "settings" | "start" | "new_chat" | "live" | "caught" | "result" | "here";
/** run: a look at the agent that has just started; aside: another task, shown while it works; run_on: back on the live
 * run — its seal, or how it stands; live_verdict: the live task's own verdict, when it was sealed after the walk
 * through the earlier one */
export type TourAction = "ask_task" | "wait_turn" | "launch" | "run" | "aside" | "run_on" | "live_verdict" | "ready" | "verdict" | "approve" | "end";
export interface TourStep {
  id: string;
  path: TourPath;
  /** the modules outlined, one after another while the line is said (a data-stage name, or "css:<selector>"; "a|b": the
   * first found; "{repo}" is the live task's project) */
  focus: readonly string[];
  action?: TourAction;
  /** the step's hard budget; without it STEP_BUDGET_MS */
  budgetMs?: number;
}

/** a step that waits for nobody: the screen, the outline and one short line */
export const STEP_BUDGET_MS = 12_000;
/** a page of the quick pass: a glance */
export const PAGE_BUDGET_MS = 10_000;
/** the most words in a line of hers (D-869: a little longer than D-868's eight — a line now explains something) */
export const TOUR_LINE_WORDS = 14;
/** D-870: back on the live run, the longest she stays for its seal (the live result is a bonus, not a wait)… */
export const RUN_BACK_MS = 40_000;
/** …and the longest silence there: after it, with nothing new to say, she says that it still works and hands over… */
export const RUN_QUIET_MS = 10_000;
/** …a state that lasts this long gets its one more line (runMoreSay) — the real run of 3.12.2026 was sealed 17 s after
 * the final check began, a second past the silence that the state's first line leaves */
export const RUN_MORE_MS = 6000;

// the project's own section on the projects page, when the page has no stage markers of its own
const PROJECT = "css:section[aria-labelledby='r-{repo}']";

export const TOUR: readonly TourStep[] = [
  // 1. the quick pass: every page of the side bar, the tasks page last (the task is given there)
  { id: "page-home", path: "home", focus: ["home-tiles|home-next|css:main"], budgetMs: PAGE_BUDGET_MS },
  { id: "page-research", path: "research", focus: ["research|research-form|css:main"], budgetMs: PAGE_BUDGET_MS },
  { id: "page-projects", path: "projects", focus: [`project-brief|${PROJECT}|css:main section`, "project-rules"], budgetMs: PAGE_BUDGET_MS },
  { id: "page-memory", path: "memory", focus: ["memory|css:main"], budgetMs: PAGE_BUDGET_MS },
  { id: "page-settings", path: "settings", focus: ["settings-hub|css:main"], budgetMs: PAGE_BUDGET_MS },
  { id: "page-tasks", path: "start", focus: ["composer"], budgetMs: PAGE_BUDGET_MS },
  // 2. the task, in Simo's own voice: his words (9 s for them), the typing, the send
  { id: "ask", path: "start", focus: ["composer"], action: "ask_task", budgetMs: 36_000 },
  // Simo's own words, now a real conversation: Harnova asks first
  { id: "interview", path: "new_chat", focus: ["interview|path"], action: "wait_turn", budgetMs: 10_000 },
  // the same task, prepared earlier: the goal as points
  { id: "spec", path: "live", focus: ["spec"] },
  // one real point with its hidden tests (what a test is), then all of them, red
  { id: "exam-point", path: "live", focus: ["oracle-point|oracle-red|oracle"] },
  { id: "exam-red", path: "live", focus: ["oracle-red|oracle"] },
  // the approval of the start is Simo's press (12 s for it); then she says that she starts
  { id: "launch", path: "live", focus: ["oracle-start"], action: "launch", budgetMs: 32_000 },
  // the agent has really started: where it is now, in one line — and on (no waiting on its screen)
  { id: "run", path: "live", focus: ["units|job"], action: "run" },
  // meanwhile, a task the check caught: what it is, how its checks went, why
  { id: "caught", path: "caught", focus: ["seal|job"], action: "aside" },
  { id: "caught-verdict", path: "caught", focus: ["checks|gates|job"], action: "aside" },
  { id: "caught-why", path: "caught", focus: ["check-bad|job-question|checks|gates"], action: "aside" },
  // 3. a result to walk through — the same task finished earlier (the live one's own, if it is already sealed): what
  // was done, how the checks went and why, what remains
  { id: "ready", path: "result", focus: ["seal|job"], action: "ready" },
  { id: "change", path: "result", focus: ["diff"], action: "verdict" },
  { id: "verdict", path: "result", focus: ["checks|gates"], action: "verdict" },
  { id: "why", path: "result", focus: ["check-bad"], action: "verdict" },
  { id: "rule", path: "result", focus: ["seal|job"], action: "verdict" },
  // the merge is a person's: the bar is outlined and named, never pressed
  { id: "remains", path: "result", focus: ["job-approve"], action: "approve", budgetMs: 16_000 },
  // back on the live run: sealed — she says so and shows its verdict; else its new states, then how it stands
  { id: "run-on", path: "live", focus: ["units|seal|job"], action: "run_on", budgetMs: RUN_BACK_MS + 15_000 },
  { id: "live-verdict", path: "live", focus: ["checks|gates|seal|job"], action: "live_verdict" },
  // 4. the word goes back to Simo (on the screen she is on)
  { id: "end", path: "here", focus: ["seal|job|css:main"], action: "end" },
];

export const tourBudgetMs = (s: TourStep): number => s.budgetMs ?? STEP_BUDGET_MS;

/** how long each outlined module of a step stays while its line is said: the line's time in her real voice (about three
 * words a second, a third slower to be safe, and the moment before she starts) shared between the modules — so the
 * outline moves with her words, never ahead of them; 0.9 s at least (no flicker), 2.4 s at most (no stall) */
export function hopMs(line: string, modules: number): number {
  const said = (wordsOf(line) / 3) * 1000 * 1.3 + 800;
  return Math.round(Math.min(2400, Math.max(900, said / Math.max(1, modules))));
}

/** a line of hers: a key of the catalog and its numbers */
export interface Say { key: Key; params?: Params }
/** the words she says (always Bulgarian, whatever language the screens are in) */
export const sayText = (s: Say): string => translate("bg", s.key, s.params);
/** the words of a line: a dash or a quote mark alone is not one */
export const wordsOf = (line: string): number => line.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/** her greeting after the clap (Simo answers it) */
export const TOUR_HELLO = sayText({ key: "stage.say.hello" });
/** her answer to Simo's go-ahead: the pages first */
export const TOUR_GO_AHEAD = sayText({ key: "stage.say.goAhead" });
/** she takes the task from Simo (the microphone opens for his answer) */
export const TOUR_ASK = sayText({ key: "stage.say.ask" });
/** she heard the task: the stage types and sends it */
export const TOUR_HEARD = sayText({ key: "stage.say.heard" });
/** after Simo's press on the approval, once the job is really there */
export const TOUR_STARTED = sayText({ key: "stage.say.started" });
/** back on the live run, once it is sealed (after the walk through the earlier task) */
export const TOUR_LIVE_READY = sayText({ key: "stage.say.liveReady" });
/** the voice did not bring the task (the key T, or no words in time): the stage types the prepared one, said as such */
export const TOUR_TYPED = sayText({ key: "stage.say.typed" });
const PAGE_KEYS = ["stage.say.page.home", "stage.say.page.research", "stage.say.page.projects", "stage.say.page.memory", "stage.say.page.settings", "stage.say.page.tasks"] as const;
/** the lines before any task data is read, in the order she needs them: made first (at Arm), so the greeting and the
 * pages are there the moment she wakes */
export const TOUR_FIRST_LINES: readonly string[] = [TOUR_HELLO, TOUR_GO_AHEAD, ...PAGE_KEYS.map((key) => sayText({ key })), TOUR_ASK, TOUR_HEARD, TOUR_TYPED, TOUR_STARTED];
/** D-869: the whole system prompt of Nova on stage (an override of this one conversation, lib/nova-overrides.ts): she
 * says a cue's words and nothing else — she never answers, asks, confirms or announces that she waits */
export const STAGE_PROMPT = translate("bg", "stage.prompt");

/** a finished task as its real page shows it: the verdict, the two numbers of its "Checks" tile (those that passed, of
 * all that apply — a check not run yet counts), and the plain words of the check that failed (else of the first unclear
 * one): the row the page marks data-stage="check-bad" (components/job-card.tsx) */
export interface VerdictFacts { verdict: VerdictResult; noted: boolean; passed: number; of: number; why: Key | null }
export function verdictFacts(v: { verdict: VerdictResult; noted: boolean; rows: readonly { status: "pass" | "fail" | "unknown"; why: Key | null }[]; checks: { pass: number; of: number } } | null): VerdictFacts | null {
  if (!v) return null;
  const bad = v.rows.find((r) => r.status === "fail") ?? v.rows.find((r) => r.status !== "pass");
  return { verdict: v.verdict, noted: v.noted, passed: v.checks.pass, of: v.checks.of, why: bad?.why ?? null };
}

export interface TourData {
  /** the live task as it is now */
  live: StageFeed;
  /** the live task's own result, read once it is sealed; null before that */
  own: VerdictFacts | null;
  /** the same task as the live one, finished earlier — shown, as such, when the live one gives no result in time */
  done: VerdictFacts | null;
  /** D-836: a task the check caught, shown while the live one works; null: none chosen */
  caught: VerdictFacts | null;
  /** D-843: the start is held by the second reader's note (a person decides over it) */
  held?: boolean;
  /** the live task was already started before the show (never said as started or finished now) */
  earlier?: boolean;
  /** the result the walk-through shows, chosen once at its first step (the choice never changes under her words);
   * undefined: not chosen yet */
  walked?: "live" | "done" | null;
}

/** how the live task's run stands: not started, working, stopped with a question, stopped without a result, sealed */
export type RunEnd = "none" | "running" | "parked" | "failed" | "sealed";
export function runEnd(live: StageFeed): RunEnd {
  const j = live.job;
  if (!j) return "none";
  if (j.verdict !== null) return "sealed";
  if (j.status === "failed") return "failed";
  return j.status === "parked" ? "parked" : "running";
}

/** the result she shows: the live task's own once it is sealed (never another task's numbers in its place); else the
 * same task finished earlier; null: none to show */
export function resultOf(d: TourData): { from: "live" | "done"; facts: VerdictFacts } | null {
  if (runEnd(d.live) === "sealed") return d.own ? { from: "live", facts: d.own } : null;
  return d.done ? { from: "done", facts: d.done } : null;
}

/** the result her walk-through shows: the one chosen at its first step; before that, the one that would be chosen now */
function walkOf(d: TourData): { from: "live" | "done"; facts: VerdictFacts } | null {
  const from = d.walked !== undefined ? d.walked : (resultOf(d)?.from ?? null);
  if (from === "live") return d.own ? { from, facts: d.own } : null;
  return from === "done" && d.done ? { from, facts: d.done } : null;
}

/** her line for a state of the working job (the screen's own status, in plain words); null: nothing to say */
export function runSay(status: string): Say | null {
  switch (status) {
    case "planning":
      return { key: "stage.say.run.planning" };
    case "running":
      return { key: "stage.say.run.running" };
    case "converging":
      return { key: "stage.say.run.converging" };
    default:
      return null;
  }
}

/** one more line for a state that lasts (what the job's own card says of it), said once; null: none */
export function runMoreSay(status: string): Say | null {
  switch (status) {
    case "running":
      return { key: "stage.say.run.runningMore" };
    case "converging":
      return { key: "stage.say.run.convergingMore" };
    default:
      return null;
  }
}

const counts = (f: VerdictFacts): Params => ({ passed: spokenNumber(f.passed, "f"), of: spokenNumber(f.of, "f") });

function verdict(f: VerdictFacts): Say {
  if (f.verdict === "FAILED") return { key: "stage.say.verdict.failed", params: counts(f) };
  if (f.verdict === "VERIFIED") return { key: "stage.say.verdict.verified", params: counts(f) };
  return { key: f.noted ? "stage.say.verdict.noted" : "stage.say.verdict.unknown", params: counts(f) };
}

/** D-870: how a run without a result stands, said on the live task's own screen; null: it was sealed (the result
 * speaks) */
export function runEndSay(end: RunEnd): Say | null {
  return end === "sealed" ? null : { key: `stage.say.status.${end}` };
}

function ready(d: TourData): Say | null {
  const w = walkOf(d);
  if (!w) return null;
  if (w.from === "live") return { key: d.earlier ? "stage.say.readyEarlier" : "stage.say.ready" };
  // the live task is not done yet (or gave nothing): the same task finished earlier, said as such
  return { key: "stage.say.earlier" };
}

/** the live task's own result, when it was sealed after the walk through the earlier one */
const liveAfter = (d: TourData): VerdictFacts | null => (runEnd(d.live) === "sealed" && walkOf(d)?.from !== "live" ? d.own : null);

function launch(d: TourData): Say {
  if (d.live.job) return { key: "stage.say.launched" };
  return { key: d.held ? "stage.say.launchHeld" : "stage.say.launch" };
}

/** the caught task is shown only while the live one really works (never before its start, never after its end) */
const aside = (d: TourData): VerdictFacts | null => (runEnd(d.live) === "running" ? d.caught : null);
const why = (f: VerdictFacts): Say | null => (f.verdict !== "VERIFIED" && f.why ? { key: "stage.say.why", params: { why: translate("bg", f.why) } } : null);

/** the step's line; null: nothing to say (its task or its fact is not there — the step is skipped) */
export function tourSay(step: TourStep, d: TourData): Say | null {
  const shown = walkOf(d);
  switch (step.id) {
    case "page-home":
      return { key: "stage.say.page.home" };
    case "page-research":
      return { key: "stage.say.page.research" };
    case "page-projects":
      return { key: "stage.say.page.projects" };
    case "page-memory":
      return { key: "stage.say.page.memory" };
    case "page-settings":
      return { key: "stage.say.page.settings" };
    case "page-tasks":
      return { key: "stage.say.page.tasks" };
    case "ask":
      return { key: "stage.say.ask" };
    case "interview":
      return { key: "stage.say.interview" };
    case "spec": {
      const n = d.live.criteria;
      if (n <= 0) return { key: "stage.say.specNoCount" };
      return n === 1 ? { key: "stage.say.spec.one" } : { key: "stage.say.spec.other", params: { n: spokenNumber(n, "m") } };
    }
    case "exam-point":
      return { key: "stage.say.examPoint" };
    case "exam-red":
      return { key: "stage.say.examRed" };
    case "launch":
      return launch(d);
    case "caught":
      return aside(d) ? { key: "stage.say.caught" } : null;
    case "caught-verdict": {
      const f = aside(d);
      // a job the final check stopped shows its checks one by one, not the two numbers of a sealed one: none is said
      return f ? (f.verdict === "FAILED" ? { key: "stage.say.caughtVerdict" } : verdict(f)) : null;
    }
    case "caught-why": {
      const f = aside(d);
      return f ? why(f) : null;
    }
    case "ready":
      return ready(d);
    case "change":
      return shown ? { key: "stage.say.change" } : null;
    case "verdict":
      return shown ? verdict(shown.facts) : null;
    case "why":
      return shown ? why(shown.facts) : null;
    case "rule":
      return shown ? { key: "stage.say.rule" } : null;
    case "remains":
      // the live task's own merge is asked of Simo; on the earlier task it is only named (nothing is asked there)
      return shown ? { key: shown.from === "live" ? "stage.say.remains" : "stage.say.remainsShown" } : null;
    case "live-verdict": {
      const f = liveAfter(d);
      return f ? verdict(f) : null;
    }
    case "end":
      return { key: "stage.say.end" };
    default:
      return null;
  }
}

/** the line as words ("": none) */
export function tourLine(step: TourStep, d: TourData): string {
  const s = tourSay(step, d);
  return s ? sayText(s) : "";
}

/** every line of the tour that can be known now — to make them in the stage's one voice ahead, each ready the moment
 * its screen is (D-869: the live agent says a line only when its audio could not be made). With the live task not
 * sealed yet: every way its run may go, and the earlier task's numbers; once it is sealed: its own */
export function tourLinesAhead(d: TourData): string[] {
  const out = new Set<string>(TOUR_FIRST_LINES);
  const add = (s: Say | null) => {
    if (s) out.add(sayText(s));
  };
  for (const st of TOUR) add(tourSay(st, d));
  const idle: TourData = { ...d, live: { ...d.live, job: null }, own: null, earlier: false };
  const launchStep = TOUR.find((s) => s.action === "launch");
  const working: StageFeed = { ...d.live, job: { status: "running", verdict: null, gates: [] } };
  if (launchStep) for (const o of [{}, { held: true }, { live: working }]) add(tourSay(launchStep, { ...idle, ...o }));
  // the caught task's lines, as they are said while the live one works
  for (const st of TOUR) if (st.path === "caught") add(tourSay(st, { ...idle, live: working }));
  for (const status of ["planning", "running", "converging"]) {
    add(runSay(status));
    add(runMoreSay(status));
  }
  for (const key of ["stage.say.ready", "stage.say.readyEarlier", "stage.say.liveReady", "stage.say.change", "stage.say.rule", "stage.say.remains"] as const) add({ key });
  for (const end of ["none", "running", "parked", "failed"] as const) add(runEndSay(end));
  // the walk through the earlier task (the live one is not done by then)
  for (const st of TOUR) if (st.path === "result") add(tourSay(st, { ...idle, walked: d.done ? "done" : null }));
  // the live task's own verdict, once it is known
  if (d.own) add(verdict(d.own));
  return [...out].filter((l) => l.trim() !== "");
}
