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
    job: j ? { status: j.status, verdict: j.seal?.verdict ?? null, gates: j.gates } : null,
  };
}

/** before the show: what is not ready (empty: ready) */
export function stagePreflight(d: { task: string; live: StageFeed | null; done: StageFeed | null }): Key[] {
  const out: Key[] = [];
  if (!d.task.trim()) out.push("stage.pre.task");
  if (!d.live) out.push("stage.pre.live");
  else if (jobStarted(d.live)) out.push("stage.pre.liveStarted");
  else if (d.live.tests === 0) out.push("stage.pre.liveOracle");
  if (!d.done) out.push("stage.pre.done");
  else if (d.done.job?.verdict !== "VERIFIED") out.push("stage.pre.doneVerified");
  return out;
}

/** D-814: the panel fills itself — newest first, the first conversation ready to go live (its oracle, no job yet) and the
 * first VERIFIED one (never the same); the live task in words is its approved goal's first sentence (at most 140 chars) */
export function pickStage(cands: readonly { id: string; feed: StageFeed; goal: string | null }[]): { live: string | null; done: string | null; task: string } {
  const live = cands.find((x) => !jobStarted(x.feed) && x.feed.tests > 0) ?? null;
  const done = cands.find((x) => x.id !== live?.id && x.feed.job?.verdict === "VERIFIED") ?? null;
  const first = (live?.goal ?? "").trim().split(/(?<=[.!?])\s+/)[0] ?? "";
  const task = first.replace(/[.!?]$/, "").slice(0, 140).trim();
  return { live: live?.id ?? null, done: done?.id ?? null, task };
}

/** D-814: what Fill in says it could not find (null: the request itself failed) */
export function fillNotes(r: { live: string | null; done: string | null } | null): Key[] {
  if (!r) return ["stage.fill.failed"];
  return [...(r.live ? [] : (["stage.fill.noLive"] as const)), ...(r.done ? [] : (["stage.fill.noDone"] as const))];
}
