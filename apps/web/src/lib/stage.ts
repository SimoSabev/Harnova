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
