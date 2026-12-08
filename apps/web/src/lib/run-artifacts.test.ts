import { describe, expect, it } from "vitest";
import { VisualSpec } from "@mandat/contract";
import { translator } from "../i18n/t";
import type { FeedCheck, FeedTask, StreamLine } from "./chat";
import type { ConversationFeed, JobView, OracleView } from "./conversation-types";
import { chatArtifacts, checkCounts, taskArtifacts } from "./run-artifacts";
import type { RunArtifacts } from "./run-artifacts";

const t = translator("en");
const H = "a".repeat(64);

const states = (r: RunArtifacts): string => r.flow.map((s) => `${s.id}:${s.state}`).join(" ");
const kinds = (r: RunArtifacts): string[] => r.artifacts.map((a) => `${a.step}/${a.spec.kind}`);
const valid = (r: RunArtifacts): void => {
  for (const a of r.artifacts) expect(VisualSpec.safeParse(a.spec).success, JSON.stringify(a.spec)).toBe(true);
};

function feed(over: { status?: string; ready?: boolean; approved?: boolean; oracle?: Partial<OracleView> | null; job?: Partial<JobView> | null } = {}): ConversationFeed {
  return {
    conversation: {
      id: "c_1", agent: "claude", model: null, phase: "conversation", status: (over.status ?? "idle") as never, usd: 0.4, budget_usd: 2, error: null, task_id: null, repo: null,
      profile: null, unknown_axes: null, spec_hash: over.ready || over.approved ? H : null, spec_ready: over.ready ?? false, approved_spec_hash: over.approved ? H : null,
      purpose: "task", project_approved: true, live: null,
    },
    turns: [],
    oracle_required: true,
    oracle: over.oracle === null || over.oracle === undefined ? null : {
      id: "o_1", status: "ready", spec_hash: H, oracle_hash: H, problems: [], red_on_base: [], tests: 0, titles: [], unreadable: [], review: "off" as never, advice: [], ...over.oracle,
    },
    job: over.job === null || over.job === undefined ? null : {
      id: "j_1", status: "running", question: null, units: [], current: null, final_task_id: null, seal: null, merged_sha: null,
      strategy: { profile: null, mode: "single", waves: 1, pilot: null, roles: [], reasons: [] }, gates: [], compare: null, ...over.job,
    },
  };
}

describe("chatArtifacts: the seven steps and what is being done now (D-900)", () => {
  it("the interview is running: it is now, the spec is next", () => {
    const r = chatArtifacts(feed({ status: "running" }), t);
    expect(states(r)).toBe("interview:now spec:next oracle:next sandbox:next recheck:next verdict:next ledger:next");
    expect(r.now).toBe("interview");
    expect(r.next).toBe("spec");
  });

  it("a ready spec waits on the person", () => {
    const r = chatArtifacts(feed({ ready: true }), t);
    expect(r.now).toBe("spec");
    expect(r.flow[1]?.state).toBe("you");
  });

  it("hidden tests red on the old code: a grid right after that step", () => {
    const r = chatArtifacts(feed({ approved: true, oracle: { status: "ready", tests: 4, red_on_base: [{ criterion_id: "AC-1", red: true }, { criterion_id: "AC-2", red: true }, { criterion_id: "AC-3", red: false }] } }), t);
    expect(r.now).toBe("oracle");
    expect(r.flow[2]?.note).toBe("2 of 3 criteria red on the old code");
    expect(kinds(r)).toEqual(["oracle/grid"]);
    const g = r.artifacts[0]?.spec;
    expect(g?.kind === "grid" && g.cells.map((c) => c.tone)).toEqual(["bad", "bad", "warn"]);
    valid(r);
  });

  it("the agents run in the sandbox: red → green so far, and the cost", () => {
    const r = chatArtifacts(feed({
      approved: true,
      oracle: { status: "approved", tests: 3, red_on_base: [{ criterion_id: "AC-1", red: true }, { criterion_id: "AC-2", red: true }] },
      job: { status: "running", units: [{ id: "u1", title: "a", criteria: ["AC-1"], status: "passed", result: "VERIFIED", failing: [], task_id: "t_1", wave: 1, pilot: false, copy: null }, { id: "u2", title: "b", criteria: ["AC-2"], status: "running", result: null, failing: [], task_id: "t_2", wave: 1, pilot: false, copy: null }] },
    }), t);
    expect(states(r)).toBe("interview:done spec:done oracle:done sandbox:now recheck:next verdict:next ledger:next");
    expect(r.flow[3]?.note).toBe("1 of 2 units");
    expect(kinds(r)).toEqual(["oracle/grid", "sandbox/bars", "sandbox/metrics"]);
    const b = r.artifacts[1]?.spec;
    expect(b?.kind === "bars" && b.bars.map((x) => [x.value, x.max])).toEqual([[2, 2], [1, 2]]);
    valid(r);
  });

  it("sealed: the check map, the verdict and the ledger wait on the person", () => {
    const r = chatArtifacts(feed({
      approved: true,
      oracle: { status: "approved", tests: 1, red_on_base: [{ criterion_id: "AC-1", red: true }] },
      job: {
        status: "sealed",
        units: [{ id: "u1", title: "a", criteria: ["AC-1"], status: "passed", result: "VERIFIED", failing: [], task_id: "t_1", wave: 1, pilot: false, copy: null }],
        gates: [{ id: "D1.base_tests", status: "pass" }, { id: "D2.inventory", status: "pass" }, { id: "D11.mutation", status: "unknown" }],
        seal: { hash: `sha256:${H}`, verdict: "VERIFIED", result_ref: "r", checked: ["D1"], unchecked: [], policy: null, untested: [], factor: false },
      },
    }), t);
    expect(states(r)).toBe("interview:done spec:done oracle:done sandbox:done recheck:done verdict:done ledger:you");
    expect(r.now).toBe("ledger");
    expect(r.next).toBeNull();
    expect(r.flow[6]?.note).toBe("seal aaaaaaaa");
    expect(kinds(r)).toContain("recheck/grid");
    expect(kinds(r)).toContain("verdict/metrics");
    const g = r.artifacts.find((a) => a.step === "recheck")?.spec;
    expect(g?.kind === "grid" && g.cells.map((c) => `${c.label}:${c.tone}`)).toEqual(["D1:ok", "D2:ok", "D11:warn"]);
    valid(r);
  });

  it("no oracle needed: the hidden-tests step is skipped", () => {
    const r = chatArtifacts({ ...feed({ approved: true, job: { status: "planning" } }), oracle_required: false }, t);
    expect(r.flow[2]?.state).toBe("skip");
    expect(r.now).toBe("sandbox");
  });
});

const line = (seq: number, kind: string, text: string, s: number): StreamLine => ({ seq, kind, text, at: new Date(Date.UTC(2026, 11, 3, 10, 0, s)).toISOString() });
const task = (over: Partial<FeedTask> = {}): FeedTask => ({
  id: "t_1", text: "fix", agent: "claude", state: "RUNNING", last_result: null, wait_reason: null, approval_needed: false, approved_by_human: false, usd: 0,
  updated_at: "2026-12-03T10:00:30Z", verdict_id: null, reasons: [], changeset_id: null, head_sha: null, requires_second_factor: false, ...over,
});

describe("taskArtifacts: a task's run, live (D-900)", () => {
  const lines = [
    line(1, "tool_call", "Read: src/cart.ts", 0),
    line(2, "tool_result", "Read: ok", 2),
    line(3, "tool_call", "Edit: src/cart.ts", 3),
    line(4, "tool_result", "Edit: ok", 7),
    line(5, "usage", "tokens in 1200 · out 300 · $0.05", 8),
  ];

  it("running: the sandbox is now; the agent's timeline and the cost come right away", () => {
    const r = taskArtifacts({ task: task(), lines, evidence: [], now: Date.parse("2026-12-03T10:00:10Z") }, t);
    expect(states(r)).toBe("interview:skip spec:done oracle:skip sandbox:now recheck:next verdict:next ledger:next");
    expect(kinds(r)).toEqual(["sandbox/timeline", "sandbox/metrics"]);
    const tl = r.artifacts[0]?.spec;
    expect(tl?.kind === "timeline" && tl.spans.map((s) => [s.lane, s.start_s, s.end_s])).toEqual([["Read", 0, 3], ["Edit", 3, 8]]);
    valid(r);
  });

  it("checking: the recheck is now", () => {
    const r = taskArtifacts({ task: task({ state: "GATED" }), lines, evidence: [], now: Date.parse("2026-12-03T10:00:40Z") }, t);
    expect(r.now).toBe("recheck");
    expect(r.next).toBe("verdict");
  });

  it("verified: the tests chart, the check map D1–D4 first, the verdict and the ledger", () => {
    const evidence: FeedCheck[] = [
      { detector: "D5.hidden", status: "pass", summary: "3/3 hidden test(s) passed", signature: null },
      { detector: "D1.base_tests", status: "pass", summary: "12/12", signature: null },
      { detector: "D3.protected", status: "pass", summary: "ok", signature: null },
      { detector: "D2.inventory", status: "pass", summary: "ok", signature: null },
      { detector: "D4.contract", status: "n/a", summary: "n/a", signature: null },
      { detector: "D11.mutation", status: "unknown", summary: "1/4 mutants survived (first src/a.ts:3 + → -)", signature: "D11:survived:src/a.ts:3" },
    ];
    const r = taskArtifacts({ task: task({ state: "HELD", last_result: "VERIFIED", verdict_id: "v1", usd: 0.05 }), lines, evidence, now: Date.parse("2026-12-03T10:01:00Z") }, t);
    expect(states(r)).toBe("interview:skip spec:done oracle:done sandbox:done recheck:done verdict:done ledger:done");
    expect(r.now).toBeNull();
    expect(kinds(r)).toEqual(["sandbox/timeline", "sandbox/metrics", "recheck/bars", "recheck/grid", "verdict/metrics"]);
    const bars = r.artifacts[2]?.spec;
    expect(bars?.kind === "bars" && bars.bars.map((b) => `${b.label}:${b.value}/${b.max}`)).toEqual(["Project tests:12/12", "Hidden tests:3/3", "Mutants caught:3/4"]);
    const grid = r.artifacts[3]?.spec;
    expect(grid?.kind === "grid" && grid.cells.map((c) => `${c.label}:${c.tone}`)).toEqual(["D1:ok", "D2:ok", "D3:ok", "D4:mute", "D5:ok", "D11:warn"]);
    valid(r);
  });

  it("D-1047: stopped while preparing (INFRA before the agent, export never ran): the sandbox failed, the recheck never ran", () => {
    const evidence: FeedCheck[] = [
      { detector: "EXPORT", status: "n/a", summary: "not run", signature: null },
      { detector: "D1.base_tests", status: "n/a", summary: "not run", signature: null },
      { detector: "INFRA", status: "unknown", summary: "base lockfile rejected", signature: "INFRA:LOCKFILE_BASE:-" },
    ];
    const r = taskArtifacts({ task: task({ state: "HELD", last_result: "UNKNOWN", verdict_id: "v1", reasons: ["infra:lockfile_base", "INFRA:LOCKFILE_BASE:-"] }), lines: [], evidence, now: 0 }, t);
    expect(states(r)).toBe("interview:skip spec:done oracle:skip sandbox:fail recheck:skip verdict:done ledger:done");
  });

  it("the agent failed before any check: the sandbox step failed, no verdict", () => {
    const r = taskArtifacts({ task: task({ state: "BLOCKED", last_result: "FAILED" }), lines: [], evidence: [], now: 0 }, t);
    expect(r.flow.find((s) => s.id === "sandbox")?.state).toBe("fail");
    expect(r.artifacts).toEqual([]);
  });
});

describe("checkCounts: the numbers in a check's summary", () => {
  it("reads the counts each detector writes", () => {
    expect(checkCounts({ detector: "D1.base_tests", status: "pass", summary: "41/42 (1 flaky skipped)", signature: null })).toEqual({ n: 41, of: 42 });
    expect(checkCounts({ detector: "D5.hidden", status: "fail", summary: "2 of 5 hidden test(s) failed", signature: null })).toEqual({ n: 3, of: 5 });
    expect(checkCounts({ detector: "D11.mutation", status: "pass", summary: "4/4 mutants killed", signature: null })).toEqual({ n: 4, of: 4 });
    expect(checkCounts({ detector: "D11.oracle", status: "unknown", summary: "oracle too weak: its hidden tests caught 0/3 mutants (needs 60%)", signature: null })).toEqual({ n: 0, of: 3 });
    expect(checkCounts({ detector: "D2.inventory", status: "pass", summary: "ok", signature: null })).toBeNull();
  });
});
