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

/** where a step happens: the new-task box (the live task's project), the conversation Simo's task just started, the live
 * task's project page, the live task, the caught task, the finished task */
export type TourPath = "start" | "new_chat" | "project" | "live" | "caught" | "done";
export type TourAction = "ask_task" | "wait_turn" | "launch" | "verdict" | "back";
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
/** the most words in a line of hers (D-869: a little longer than D-868's eight — a line now explains something) */
export const TOUR_LINE_WORDS = 14;

// the project's own section on the projects page, when the page has no stage markers of its own
const PROJECT = "css:section[aria-labelledby='r-{repo}']";

export const TOUR: readonly TourStep[] = [
  // the task, in Simo's own voice: his words (9 s for them), the typing, the send
  { id: "ask", path: "start", focus: ["composer"], action: "ask_task", budgetMs: 36_000 },
  // Simo's own words, now a real conversation
  { id: "interview", path: "new_chat", focus: ["interview|path"], action: "wait_turn", budgetMs: 10_000 },
  // the project's frame (its built-in rules): one line, three quick outlines
  { id: "frame", path: "project", focus: [`project-brief|${PROJECT}|css:main section`, "project-rules", "project-plan|project-profile"], budgetMs: 14_000 },
  // the prepared task: the goal as points
  { id: "spec", path: "live", focus: ["spec"] },
  // the exam: one real point with its hidden tests (what a test is), then the whole of it, red
  { id: "exam-point", path: "live", focus: ["oracle-point|oracle-red|oracle"] },
  { id: "exam-red", path: "live", focus: ["oracle-red|oracle"] },
  // only Simo starts the agent (8 s for his press; one more line once it runs)
  { id: "launch", path: "live", focus: ["oracle-start"], action: "launch", budgetMs: 26_000 },
  // meanwhile, on their own real pages. The task the check caught: what the agent itself reported (its units, each
  // "passed"), then Harnova's own checks, then the screen's words for the failure and the one check that failed. Then the
  // same task as the live one, run earlier: its verdict, its checks — and where a verdict comes from
  { id: "caught", path: "caught", focus: ["units|seal|job"], action: "verdict" },
  { id: "caught-rerun", path: "caught", focus: ["checks|gates|job"], action: "verdict" },
  { id: "caught-why", path: "caught", focus: ["job-question|check-bad|checks|gates|job", "check-bad"], action: "verdict" },
  { id: "done", path: "done", focus: ["seal|job", "checks|gates"], action: "verdict", budgetMs: 14_000 },
  { id: "rule", path: "done", focus: ["seal|job"], action: "verdict" },
  // back, and the word goes to Simo
  { id: "back", path: "live", focus: ["seal|job"], action: "back", budgetMs: 14_000 },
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
/** her answer to Simo's go-ahead */
export const TOUR_GO_AHEAD = sayText({ key: "stage.say.goAhead" });
/** she asks for the task (the microphone opens for Simo's answer) */
export const TOUR_ASK = sayText({ key: "stage.say.ask" });
/** she heard the task: the stage types and sends it */
export const TOUR_HEARD = sayText({ key: "stage.say.heard" });
/** the voice did not bring the task (the key T, or no words in time): the stage types the prepared one, said as such */
export const TOUR_TYPED = sayText({ key: "stage.say.typed" });
/** the agent runs (Simo pressed, or it ran already): where it works */
export const TOUR_STARTED = sayText({ key: "stage.say.running" });
/** the lines before any task data is read: made first (at Arm), so the greeting is there the moment she wakes */
export const TOUR_FIRST_LINES: readonly string[] = [TOUR_HELLO, TOUR_GO_AHEAD, TOUR_ASK, TOUR_HEARD, TOUR_TYPED];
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
  live: StageFeed;
  /** the task the check caught; null: none to show */
  caught: VerdictFacts | null;
  /** the same task as the live one, run earlier; null: none to show */
  done: VerdictFacts | null;
  /** D-843: the start is held by the second reader's note (a person decides over it) */
  held?: boolean;
}

const counts = (f: VerdictFacts): Params => ({ passed: spokenNumber(f.passed, "f"), of: spokenNumber(f.of, "f") });

function seen(f: VerdictFacts): Say {
  if (f.verdict === "FAILED") return f.why ? { key: "stage.say.caughtWhy", params: { why: translate("bg", f.why) } } : { key: "stage.say.caughtFailed" };
  if (f.verdict === "VERIFIED") return { key: "stage.say.seen.verified", params: counts(f) };
  return { key: f.noted ? "stage.say.seen.noted" : "stage.say.seen.unknown", params: counts(f) };
}

function earlier(f: VerdictFacts): Say {
  if (f.verdict === "FAILED") return { key: "stage.say.done.failed" };
  if (f.verdict === "VERIFIED") return { key: "stage.say.done.verified", params: counts(f) };
  return { key: f.noted ? "stage.say.done.noted" : "stage.say.done.unknown", params: counts(f) };
}

function back(live: StageFeed): Say {
  const j = live.job;
  if (!j) return { key: "stage.say.back.none" };
  if (!j.verdict) return { key: "stage.say.back.running" };
  if (j.verdict === "VERIFIED") return { key: "stage.say.back.verified" };
  if (j.verdict === "FAILED") return { key: "stage.say.back.failed" };
  return { key: j.noted ? "stage.say.back.noted" : "stage.say.back.unknown" };
}

/** the step's line; null: nothing to say (its task is not there — the step is skipped) */
export function tourSay(step: TourStep, d: TourData): Say | null {
  switch (step.id) {
    case "interview":
      return { key: "stage.say.interview" };
    case "frame":
      return { key: "stage.say.frame" };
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
      return d.live.job ? { key: "stage.say.running" } : { key: d.held ? "stage.say.launchHeld" : "stage.say.launch" };
    case "caught":
      return d.caught ? { key: "stage.say.caught" } : null;
    case "caught-rerun":
      return d.caught ? { key: "stage.say.rerun" } : null;
    case "caught-why":
      return d.caught ? seen(d.caught) : null;
    case "done":
      return d.done ? earlier(d.done) : null;
    case "rule":
      return d.done ? { key: "stage.say.rule" } : null;
    case "back":
      return back(d.live);
    default:
      return null;
  }
}

/** the line as words */
export function tourLine(step: TourStep, d: TourData): string {
  if (step.action === "ask_task") return TOUR_ASK;
  const s = tourSay(step, d);
  return s ? sayText(s) : "";
}

/** every line of the tour — to make them in the stage's one voice ahead, each ready the moment its screen is (D-869: the
 * greeting, her answer to the go-ahead and "tell me the task" as well; the live agent says a line only when its audio
 * could not be made) */
export function tourLinesAhead(d: TourData): string[] {
  const out = new Set<string>(TOUR_FIRST_LINES);
  const idle = { ...d, live: { ...d.live, job: null } };
  for (const st of TOUR) out.add(tourLine(st, idle));
  for (const key of ["stage.say.launch", "stage.say.launchHeld", "stage.say.running", "stage.say.back.none", "stage.say.back.running"] as const) out.add(sayText({ key }));
  if (d.live.job) out.add(tourLine({ id: "back", path: "live", focus: ["seal|job"], action: "back" }, d));
  return [...out].filter((l) => l.trim() !== "");
}
