import { jobStarted } from "@mandat/contract";
import type { StageFeed } from "@mandat/contract";
import type { Key } from "../i18n/t";
import type { ConversationFeed } from "./conversation-types";

// D-807 (Simo 30.11.2026): the stage's view of a conversation and the check before the show, pure. The script itself
// (steps and Nova's lines) is in packages/contract stage.ts.

/** what the stage needs from a conversation's feed: the criteria and hidden tests of its oracle, its job's verdict and gates */
export function stageFeedOf(f: ConversationFeed | null): StageFeed {
  if (!f) return { criteria: 0, tests: 0, job: null };
  const o = f.oracle ?? null;
  const j = f.job ?? null;
  return {
    criteria: o ? o.red_on_base.length : 0,
    tests: o ? o.tests : 0,
    job: j ? { status: j.status, verdict: j.seal?.verdict ?? null, gates: j.gates, ...(j.seal?.verdict === "UNKNOWN" && j.seal.policy === "clean" ? { noted: true } : {}) } : null,
  };
}

/** D-844: a finished task the stage may show — VERIFIED, or "Passed, with a note" (a clean UNKNOWN seal) */
const showable = (f: StageFeed): boolean => f.job?.verdict === "VERIFIED" || f.job?.noted === true;

/** before the show: what is not ready (empty: ready) */
export function stagePreflight(d: { task: string; live: StageFeed | null; done: StageFeed | null; /** D-816: no finished task (one task on stage) */ single?: boolean; /** D-817: the voice key is set (false: Nova cannot speak) */ voice?: boolean }): Key[] {
  const out: Key[] = [];
  if (d.voice === false) out.push("stage.pre.voice");
  if (!d.task.trim()) out.push("stage.pre.task");
  if (!d.live) out.push("stage.pre.live");
  else if (jobStarted(d.live)) out.push("stage.pre.liveStarted");
  else if (d.live.tests === 0) out.push("stage.pre.liveOracle");
  if (d.single) return out;
  if (!d.done) out.push("stage.pre.done");
  else if (!showable(d.done)) out.push("stage.pre.doneVerified");
  return out;
}

/** D-814: the panel fills itself — newest first, the first conversation ready to go live (its oracle, no job yet) and the
 * first VERIFIED one (never the same); the live task in words is its approved goal's first sentence (at most 140 chars) */
export function pickStage(cands: readonly { id: string; feed: StageFeed; goal: string | null; /** D-816: the person's first message */ words?: string | null }[]): { live: string | null; done: string | null; task: string; template: string | null } {
  const live = cands.find((x) => !jobStarted(x.feed) && x.feed.tests > 0) ?? null;
  // D-844: a VERIFIED one first, else "Passed, with a note". D-872: one still waiting for its merge before a merged one —
  // on stage the finished task is walked through up to what remains, and a merged one no longer shows that bar
  const others = cands.filter((x) => x.id !== live?.id && showable(x.feed));
  const verified = (x: (typeof cands)[number]): boolean => x.feed.job?.verdict === "VERIFIED";
  const waiting = others.filter((x) => x.feed.job?.status === "sealed");
  const done = waiting.find(verified) ?? waiting[0] ?? others.find(verified) ?? others[0] ?? null;
  const tpl = cands.find((x) => x.feed.tests > 0) ?? null;
  const pick = live ?? tpl;
  // D-816: the person's own words first (up to the first colon or sentence end), else the model's goal
  const own = (pick?.words ?? "").trim().split(/:|(?<=[.!?])\s+/)[0]?.trim() ?? "";
  const first = own || ((pick?.goal ?? "").trim().split(/(?<=[.!?])\s+/)[0] ?? "");
  const task = first.replace(/[.!?]$/, "").slice(0, 140).trim();
  // D-816: the template — the newest conversation with an oracle, started or not (a fresh copy of it is the live task)
  const template = tpl?.id ?? null;
  return { live: live?.id ?? null, done: done?.id ?? null, task, template };
}

/** D-816: the live task was used (its job started) or is missing — the stage makes a fresh copy of the template */
export const needsCopy = (live: StageFeed | null): boolean => live === null || jobStarted(live) || live.tests === 0;
/** D-904 (critics, 4.12.2026): where Prepare takes a new live task from — a fresh copy of the demo task set in the panel
 * (its template, as the person left it before this Prepare); the server's newest unused task only when none was set. The
 * newest one may be any task of the
 * org (on 4.12 it was another subject, on a local model, and Nova called it "the same task") */
export function liveSource(o: { template: string; serverLive: string | null }): "copy" | "server" | "none" {
  if (o.template.trim()) return "copy";
  return o.serverLive ? "server" : "none";
}

/** D-904: how long her greeting waits for Simo's answer — the hall hears nothing meanwhile (it was 15 s; an answer not
 * heard by the live agent left that whole silence before her "go ahead" line) */
export const GREETING_WAIT_MS = 6000;

/** D-822: how long Nova stays connected ahead after Arm without a clap. D-904 (critics, 4.12.2026): 10 → 20 min — the
 * script arms five minutes before the talk and the clap comes about five minutes into it; past this a clap connects her
 * again (up to 20 s of a still screen before her first word) */
export const ARM_LIVE_MS = 20 * 60_000;

/** D-816: the finished task stays only while it is VERIFIED (it is optional: one task on stage without it).
 * D-872: and only while it still waits for its merge — a merged one is let go, and the picker offers what there is */
export const keepDone = (done: StageFeed | null): boolean => done !== null && showable(done) && done.job?.status === "sealed";

/** D-814 / D-816: what Prepare says it could not find (null: the request itself failed); the finished task is optional */
export function fillNotes(r: { live: string | null } | null): Key[] {
  if (!r) return ["stage.fill.failed"];
  return r.live ? [] : ["stage.fill.noLive"];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** D-863: the shape the box itself accepts (askedAgent, D-851): a subscription account is claude@<name> */
const AGENT = /^[a-z0-9][a-z0-9@+:._-]{0,63}$/;
/** D-824: the new-task screen of the tour, with the live task's project chosen (else the first project, as before);
 * D-835: and the live task's agent (the box reads agent=; a box without it keeps its own choice) */
export function tourStartPath(repo: string | null, agent: string | null = null): string {
  const q = new URLSearchParams();
  if (repo && UUID.test(repo)) q.set("repo", repo);
  if (agent && AGENT.test(agent)) q.set("agent", agent);
  const s = q.toString();
  return s ? `/?${s}` : "/";
}
