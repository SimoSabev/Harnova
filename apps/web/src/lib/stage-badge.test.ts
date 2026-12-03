import { describe, expect, it } from "vitest";
import { badgeKindOf, stageBadge } from "./stage-badge";

// D-837 (night plan 3.12.2026): a LIVE / PREPARED badge in the corner of every step, from which task is on the screen —
// it never lies: the live task is LIVE only once its agent runs during the show; anything made before is PREPARED, with
// its time ("today" only when it is today).
const NOW = new Date(2026, 11, 4, 10, 30);

describe("the LIVE / PREPARED badge (D-837)", () => {
  it("which screens are live: the task Simo just said, the project as it is now, the live task once its agent runs", () => {
    expect(badgeKindOf({ path: "start", jobStarted: false })).toBe("live");
    expect(badgeKindOf({ path: "new_chat", jobStarted: false })).toBe("live");
    expect(badgeKindOf({ path: "project", jobStarted: false })).toBe("live");
    expect(badgeKindOf({ path: "live", jobStarted: false })).toBe("prepared");
    expect(badgeKindOf({ path: "live", jobStarted: true })).toBe("live");
    expect(badgeKindOf({ path: "caught", jobStarted: true })).toBe("prepared");
    expect(badgeKindOf({ path: "done", jobStarted: true })).toBe("prepared");
    expect(badgeKindOf({ path: "card", jobStarted: false })).toBeNull();
    expect(badgeKindOf({ path: "slate", jobStarted: true })).toBeNull();
  });
  it("prepared carries its time: today with the hour, another day with the date; no time known: the word alone", () => {
    expect(stageBadge({ kind: "live", at: null, now: NOW })).toEqual({ kind: "live", key: "stage.badge.live", vars: {} });
    expect(stageBadge({ kind: "prepared", at: new Date(2026, 11, 4, 3, 12).toISOString(), now: NOW })).toEqual({ kind: "prepared", key: "stage.badge.preparedToday", vars: { time: "03:12" } });
    expect(stageBadge({ kind: "prepared", at: new Date(2026, 10, 28, 15, 46).toISOString(), now: NOW })).toEqual({ kind: "prepared", key: "stage.badge.prepared", vars: { date: "28.11", time: "15:46" } });
    expect(stageBadge({ kind: "prepared", at: null, now: NOW })).toEqual({ kind: "prepared", key: "stage.badge.preparedNoTime", vars: {} });
    expect(stageBadge({ kind: "prepared", at: "not a time", now: NOW }).key).toBe("stage.badge.preparedNoTime");
  });
});
