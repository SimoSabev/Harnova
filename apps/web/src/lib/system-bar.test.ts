import { describe, expect, it } from "vitest";
import { barLine, taskWait, waitsForWorker } from "./system-bar";
import type { RunnerView } from "./runners";

const s = { now: "x", workers_online: 1, workers_draining: 0, capacity: 2, running: 0, proxy_ok: 1, proxy_bad: 0, last_beat_at: null, queued: 0, queued_org: 0, oldest_queued_org_s: 0, stranded_org: 0 };

describe("the system bar (D-944)", () => {
  it("says nothing when all is well; no worker → that sentence; degraded → why", () => {
    expect(barLine(null)).toBeNull();
    expect(barLine({ status: s, health: "ok" })).toBeNull();
    expect(barLine({ status: { ...s, workers_online: 0 }, health: "no_worker" })).toEqual({ key: "system.bar.no_worker" });
    expect(barLine({ status: { ...s, stranded_org: 2, proxy_bad: 1 }, health: "degraded" })).toEqual({ key: "system.bar.degraded", vars: { why: "stranded:2,proxy" } });
  });
  it("a queued task waits for a worker only when none is online", () => {
    expect(waitsForWorker("CREATED", { health: "no_worker" })).toBe(true);
    expect(waitsForWorker("CREATED", { health: "ok" })).toBe(false);
    expect(waitsForWorker("RUNNING", { health: "no_worker" })).toBe(false);
    expect(waitsForWorker("CREATED", null)).toBe(false);
  });
});

describe("whom a queued task waits for (D-944, D-1027)", () => {
  const pc: RunnerView = { id: "r1", name: "simo-mac", kinds: ["task"], live: true, lastSeen: null, createdAt: "", agents: [{ ref: "claude@simo", kind: "subscription", status: "ready", model: null, label: "Claude Code · simo" }] };
  it("a subscription task names the computer when it is offline; nothing while it is online; a key task waits for a worker", () => {
    expect(taskWait("CREATED", "claude@simo", { health: "ok", runners: [{ ...pc, live: false }] })).toEqual({ key: "system.wait_computer", vars: { name: "simo-mac" } });
    expect(taskWait("CREATED", "claude@simo", { health: "no_worker", runners: [pc] })).toBeNull();
    // D-1075: a subscription signed in on the hosted server waits for a worker, never for a computer
    expect(taskWait("CREATED", "claude@simo", { health: "ok", runners: [{ ...pc, live: false }], hosted: ["claude@simo"] })).toBeNull();
    expect(taskWait("CREATED", "claude@simo", { health: "no_worker", runners: [], hosted: ["claude@simo"] })).toEqual({ key: "system.wait_worker" });
    expect(taskWait("CREATED", "codex@work", { health: "ok", runners: [] })).toEqual({ key: "system.wait_any_computer" });
    expect(taskWait("CREATED", "claude", { health: "no_worker", runners: [] })).toEqual({ key: "system.wait_worker" });
    expect(taskWait("CREATED", "claude", { health: "ok", runners: [] })).toBeNull();
    expect(taskWait("RUNNING", "claude@simo", { health: "ok", runners: [] })).toBeNull();
    expect(taskWait("CREATED", "claude@simo", null)).toBeNull();
  });
});
