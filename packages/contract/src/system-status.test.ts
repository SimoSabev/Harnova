import { describe, expect, it } from "vitest";
import { SystemStatus, systemHealth } from "./system-status.js";

const base = { now: "2026-12-07T10:00:00Z", workers_online: 2, workers_draining: 0, capacity: 4, running: 1, proxy_ok: 2, proxy_bad: 0, last_beat_at: "2026-12-07T09:59:58Z", queued: 3, queued_org: 1, oldest_queued_org_s: 4, stranded_org: 0 };

describe("SystemStatus (D-944)", () => {
  it("parses the database's numbers (bigint counts come as strings) and refuses a negative count", () => {
    expect(SystemStatus.parse({ ...base, queued: "3" }).queued).toBe(3);
    expect(SystemStatus.safeParse({ ...base, running: -1 }).success).toBe(false);
  });
  it("health: no worker, degraded by a stranded task or a proxy a worker cannot reach, else ok", () => {
    expect(systemHealth(SystemStatus.parse(base))).toBe("ok");
    expect(systemHealth(SystemStatus.parse({ ...base, workers_online: 0 }))).toBe("no_worker");
    expect(systemHealth(SystemStatus.parse({ ...base, stranded_org: 1 }))).toBe("degraded");
    expect(systemHealth(SystemStatus.parse({ ...base, proxy_bad: 1 }))).toBe("degraded");
  });
});
