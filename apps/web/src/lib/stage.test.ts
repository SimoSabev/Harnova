import { describe, expect, it } from "vitest";
import type { StageFeed } from "@mandat/contract";
import { ARM_LIVE_MS, GREETING_WAIT_MS, fillNotes, keepDone, liveSource, needsCopy, pickStage, stageFeedOf, stagePreflight, tourStartPath } from "./stage";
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

// D-824 (Simo 2.12.2026: "a brand-new project"): she types the task in the live task's own project, not the first one
describe("where she types the task (D-824)", () => {
  it("the new-task screen opens with the live task's project chosen; no project known: the plain screen", () => {
    expect(tourStartPath("6f1c0d2e-1a2b-4c3d-8e9f-0a1b2c3d4e5f")).toBe("/?repo=6f1c0d2e-1a2b-4c3d-8e9f-0a1b2c3d4e5f");
    expect(tourStartPath(null)).toBe("/");
    expect(tourStartPath("not a uuid")).toBe("/");
    // D-835: the new conversation uses the live task's agent (the box reads agent=; without it, the box's own choice)
    expect(tourStartPath("6f1c0d2e-1a2b-4c3d-8e9f-0a1b2c3d4e5f", "claude")).toBe("/?repo=6f1c0d2e-1a2b-4c3d-8e9f-0a1b2c3d4e5f&agent=claude");
    expect(tourStartPath(null, "codex")).toBe("/?agent=codex");
    expect(tourStartPath(null, "bad agent!")).toBe("/");
    // D-863: a subscription account's agent id carries "@" (claude@<account>) — the night run dropped it, and the new
    // conversation went to the box's first agent (a local model); the same shape as the box's askedAgent (D-851)
    expect(tourStartPath(null, "claude@moy")).toBe("/?agent=claude%40moy");
    expect(tourStartPath(null, "conn:llamacpp-2")).toBe("/?agent=conn%3Allamacpp-2");
  });
});

// D-814 (Simo 30.11.2026: "make it easier for me"): the panel fills itself — the newest conversation that is ready to go
// live, the newest VERIFIED one, and the live task's goal in words; a conversation is never both.
describe("the stage fills itself (D-814)", () => {
  const c = (id: string, f: StageFeed, goal: string | null = null) => ({ id, feed: f, goal });
  it("newest first: the live task is ready (oracle, no job), the finished one VERIFIED; the goal is the task in words", () => {
    const r = pickStage([
      c("c_new", feed({ tests: 0 })), // no oracle yet: not live
      c("c_live2", feed(), "Безплатна доставка над 50 €"),
      c("c_live1", feed(), "по-старата"),
      c("c_failed", feed({ job: { status: "sealed", verdict: "FAILED", gates: [] } })),
      c("c_done", feed({ job: verified })),
    ]);
    expect(r).toEqual({ live: "c_live2", done: "c_done", task: "Безплатна доставка над 50 €", template: "c_live2" });
  });
  it("nothing ready: empty, so the check says what to prepare", () => {
    expect(pickStage([c("c_x", feed({ tests: 0 }))])).toEqual({ live: null, done: null, task: "", template: null });
  });
  it("the goal is cut to one short sentence", () => {
    const r = pickStage([c("c_l", feed(), `Безплатна доставка над 50 €. ${"дълго ".repeat(60)}`)]);
    expect(r.task).toBe("Безплатна доставка над 50 €");
  });
});

// D-814 (live test 1.12.2026: "Fill in does not work"): with nothing ready it found nothing and said nothing. It now says
// what each missing task needs, so the person knows what to prepare.
describe("what Fill in could not find (D-814)", () => {
  it("names the live task when there is none (the finished one is optional, D-816)", () => {
    expect(fillNotes({ live: null })).toEqual(["stage.fill.noLive"]);
    expect(fillNotes({ live: "c_a" })).toEqual([]);
    expect(fillNotes(null)).toEqual(["stage.fill.failed"]);
  });
});

// D-816: one task — the finished one is optional; the template is the newest conversation with an oracle, started or not
describe("one task on stage (D-816)", () => {
  it("without a finished task the check asks only for the live one", () => {
    expect(stagePreflight({ task: "доставка", live: feed(), done: null, single: true })).toEqual([]);
    expect(stagePreflight({ task: "доставка", live: feed(), done: null })).toEqual(["stage.pre.done"]);
  });
  it("the template is the newest conversation with an oracle, even one already started", () => {
    const started = feed({ job: { status: "running", verdict: null, gates: [] } });
    const r = pickStage([{ id: "c_used", feed: started, goal: "Бутон минус" }, { id: "c_old", feed: feed(), goal: "x" }]);
    expect(r.template).toBe("c_used");
    expect(pickStage([{ id: "c_x", feed: feed({ tests: 0 }), goal: null }]).template).toBeNull();
  });
  it("a used live task needs a fresh copy; an unused one does not", () => {
    expect(needsCopy(feed())).toBe(false);
    expect(needsCopy(feed({ job: { status: "running", verdict: null, gates: [] } }))).toBe(true);
    expect(needsCopy(null)).toBe(true);
    // a conversation with no oracle (an old one left in the field) cannot go live either
    expect(needsCopy(feed({ tests: 0 }))).toBe(true);
  });
});

describe("Nova speaks only with the person's voice key (D-817)", () => {
  it("no voice key: the check says so first", () => {
    expect(stagePreflight({ task: "x", live: feed(), done: null, single: true, voice: false })).toEqual(["stage.pre.voice"]);
    expect(stagePreflight({ task: "x", live: feed(), done: null, single: true, voice: true })).toEqual([]);
  });
});

describe("Prepare keeps only what can run (D-816)", () => {
  it("a finished task that is not VERIFIED is dropped (it is optional); a VERIFIED one stays", () => {
    expect(keepDone(feed({ job: { status: "running", verdict: null, gates: [] } }))).toBe(false);
    expect(keepDone(null)).toBe(false);
    expect(keepDone(feed({ job: verified }))).toBe(true);
  });
});

// D-816: Nova says the task in the person's own words (the first message, up to its first ":" or sentence end), not the
// model's technical goal; the goal only when there are no words
describe("the task in words (D-816)", () => {
  it("the person's first words, up to the first colon or sentence end", () => {
    const r = pickStage([{ id: "c_t", feed: feed(), goal: "Добавяне на експортирана функция formatDual(amount: Cents)", words: "Двойно обозначаване на цените в евро и лева: нова функция formatDual. Още нещо." }]);
    expect(r.task).toBe("Двойно обозначаване на цените в евро и лева");
    expect(pickStage([{ id: "c_t", feed: feed(), goal: "Безплатна доставка над 50 €.", words: null }]).task).toBe("Безплатна доставка над 50 €");
  });
});

// D-844 (night plan, part A 3.12.2026): the shop task cannot come out VERIFIED with its spec; its honest best is "Passed,
// with a note" (UNKNOWN, clean policy: only changed lines no test checks) — the stage may show that as the finished task.
// D-872: the finished task is walked through on stage up to "what remains" — the merge, a person's press. A copy that
// was already merged (Simo's rehearsal of 3.12.2026) has no such bar: one still waiting for its merge comes first.
describe("the finished task still shows what remains (D-872)", () => {
  const c = (id: string, f: StageFeed) => ({ id, feed: f, goal: null });
  const noted = (status: string): StageFeed["job"] => ({ status, verdict: "UNKNOWN", gates: [], noted: true });
  const ver = (status: string): StageFeed["job"] => ({ status, verdict: "VERIFIED", gates: [] });
  it("a sealed one before a merged one, VERIFIED first among each; a merged one when there is no other", () => {
    expect(pickStage([c("c_live", feed()), c("c_merged", feed({ job: noted("delivered") })), c("c_sealed", feed({ job: noted("sealed") }))]).done).toBe("c_sealed");
    expect(pickStage([c("c_live", feed()), c("c_merged", feed({ job: ver("delivered") })), c("c_sealed", feed({ job: noted("sealed") }))]).done).toBe("c_sealed");
    expect(pickStage([c("c_live", feed()), c("c_n", feed({ job: noted("sealed") })), c("c_v", feed({ job: ver("sealed") }))]).done).toBe("c_v");
    expect(pickStage([c("c_live", feed()), c("c_a", feed({ job: noted("approved") })), c("c_d", feed({ job: ver("delivered") }))]).done).toBe("c_d");
  });
  it("Prepare lets go of a finished task that was merged since, so the picker can offer one that still waits", () => {
    expect(keepDone(feed({ job: noted("sealed") }))).toBe(true);
    expect(keepDone(feed({ job: ver("sealed") }))).toBe(true);
    for (const st of ["approved", "delivered"]) expect(keepDone(feed({ job: noted(st) })), st).toBe(false);
  });
});

describe("a finished task 'Passed, with a note' (D-844)", () => {
  const noted: StageFeed["job"] = { status: "sealed", verdict: "UNKNOWN", gates: [], noted: true };
  const c = (id: string, f: StageFeed) => ({ id, feed: f, goal: null });
  it("the feed says it from the seal's policy; Prepare and the check keep it; a plain UNKNOWN still not", () => {
    const f = (policy: string | null) => ({ conversation: {}, turns: [], oracle: null, job: { status: "sealed", seal: { verdict: "UNKNOWN", policy }, gates: [] } }) as unknown as ConversationFeed;
    expect(stageFeedOf(f("clean")).job).toEqual({ status: "sealed", verdict: "UNKNOWN", gates: [], noted: true });
    expect(stageFeedOf(f("decide")).job?.noted).toBeUndefined();
    expect(keepDone(feed({ job: noted }))).toBe(true);
    expect(stagePreflight({ task: "x", live: feed(), done: feed({ job: noted }) })).toEqual([]);
  });
  it("a VERIFIED one first, else the newest noted one", () => {
    expect(pickStage([c("c_live", feed()), c("c_noted", feed({ job: noted })), c("c_ver", feed({ job: verified }))]).done).toBe("c_ver");
    expect(pickStage([c("c_live", feed()), c("c_noted", feed({ job: noted })), c("c_unk", feed({ job: { status: "sealed", verdict: "UNKNOWN", gates: [] } }))]).done).toBe("c_noted");
  });
});

// D-904 (critics, 4.12.2026): the stage took the newest unused task of the whole org — a task on another subject, on a
// local model — and Nova called it "the same task". Prepare now copies the demo task set in the panel.
describe("Prepare copies the demo task it was given (D-904)", () => {
  it("a set template is copied; a newer unused task elsewhere is not taken in its place", () => {
    expect(liveSource({ template: "c_shop", serverLive: "c_other" })).toBe("copy");
    expect(liveSource({ template: "c_shop", serverLive: null })).toBe("copy");
  });
  it("without a template the newest unused task is taken; with neither, nothing", () => {
    expect(liveSource({ template: "", serverLive: "c_other" })).toBe("server");
    expect(liveSource({ template: "  ", serverLive: null })).toBe("none");
  });
});

describe("her greeting does not wait long for Simo's answer (D-904)", () => {
  it("at most 6 s of silence after her question, even when his answer is not heard", () => {
    expect(GREETING_WAIT_MS).toBeLessThanOrEqual(6000);
    expect(GREETING_WAIT_MS).toBeGreaterThanOrEqual(4000);
  });
});

describe("Arm holds her connection through Simo's opening (D-904)", () => {
  it("at least 20 min: armed five minutes before, then five minutes of slides, the clap still finds her connected", () => {
    expect(ARM_LIVE_MS).toBeGreaterThanOrEqual(20 * 60_000);
  });
});
