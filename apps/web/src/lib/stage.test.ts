import { describe, expect, it } from "vitest";
import type { StageFeed } from "@mandat/contract";
import { stageFeedOf, stagePreflight } from "./stage";
import type { ConversationFeed } from "./conversation-types";

// D-807 (Simo 30.11.2026): before the show the stage checks the two tasks it will show; the feed gives it the numbers.
const feed = (o: Partial<StageFeed> = {}): StageFeed => ({ criteria: 6, tests: 18, job: null, ...o });
const verified: StageFeed["job"] = { status: "sealed", verdict: "VERIFIED", gates: [{ id: "D5.hidden", status: "pass" }] };

describe("before the show (D-807)", () => {
  it("ready: a task in words, a live task with its oracle and no job yet, a finished VERIFIED task", () => {
    expect(stagePreflight({ task: "доставка", live: feed(), done: feed({ job: verified }) })).toEqual([]);
  });

  it("names what is missing: the words, an already started live task, no oracle, a finished task that is not VERIFIED", () => {
    expect(stagePreflight({ task: " ", live: null, done: null })).toEqual(["stage.pre.task", "stage.pre.live", "stage.pre.done"]);
    expect(stagePreflight({ task: "x", live: feed({ job: { status: "running", verdict: null, gates: [] } }), done: feed({ job: verified }) })).toEqual(["stage.pre.liveStarted"]);
    expect(stagePreflight({ task: "x", live: feed({ tests: 0 }), done: feed({ job: verified }) })).toEqual(["stage.pre.liveOracle"]);
    expect(stagePreflight({ task: "x", live: feed(), done: feed({ job: { status: "sealed", verdict: "UNKNOWN", gates: [] } }) })).toEqual(["stage.pre.doneVerified"]);
  });
});

describe("the stage's view of a conversation (D-807)", () => {
  it("criteria are the oracle's criteria, tests its hidden tests; the job carries its verdict and gates", () => {
    const f = {
      conversation: {},
      turns: [],
      oracle: { red_on_base: [{ criterion_id: "AC-1", red: true }, { criterion_id: "AC-2", red: true }], tests: 9 },
      job: { status: "sealed", seal: { verdict: "VERIFIED" }, gates: [{ id: "D5.hidden", status: "pass" }] },
    } as unknown as ConversationFeed;
    expect(stageFeedOf(f)).toEqual({ criteria: 2, tests: 9, job: { status: "sealed", verdict: "VERIFIED", gates: [{ id: "D5.hidden", status: "pass" }] } });
    expect(stageFeedOf(null)).toEqual({ criteria: 0, tests: 0, job: null });
  });
});
