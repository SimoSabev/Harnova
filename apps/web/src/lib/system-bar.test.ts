import { describe, expect, it } from "vitest";
import { barLine, waitsForWorker } from "./system-bar";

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
