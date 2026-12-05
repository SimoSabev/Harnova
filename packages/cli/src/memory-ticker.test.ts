import { describe, expect, it } from "vitest";
import type { MemorySleepTick } from "@mandat/worker";
import { memoryTicker } from "./commands/worker.js";

// ML4: the night sleep of memory runs beside the worker's other ticks and never blocks them (an ablation runs Docker):
// in the background, never twice at once, at most every 30 min; after an error it waits an hour; MANDAT_MEMORY_SLEEP=0 off.
describe("memory sleep ticker (ML4)", () => {
  it("runs in the background, never overlapping, logs the sleeps, waits after an error, and can be turned off", async () => {
    let t = 0;
    const logs: string[] = [];
    let release!: () => void;
    let calls = 0;
    const tick = memoryTicker({
      env: {}, now: () => t, log: (l) => logs.push(l),
      tick: () => {
        calls++;
        if (calls === 1) return new Promise<MemorySleepTick>((r) => (release = () => r({ slept: [{ repo: "r1", status: "applied", generalized: 1 }], ablated: 1 })));
        return Promise.reject(new Error("db down"));
      },
    });
    tick();
    t = 31 * 60_000;
    tick();
    expect(calls).toBe(1);
    release();
    await new Promise((r) => setTimeout(r, 0));
    expect(logs).toEqual(["[memory] slept 1 project(s): applied; ablations 1"]);
    t = 62 * 60_000;
    tick();
    await new Promise((r) => setTimeout(r, 0));
    expect(logs.at(-1)).toBe("[memory] paused for 1 h: db down");
    t = 100 * 60_000;
    tick();
    expect(calls).toBe(2);
    let off = 0;
    memoryTicker({ env: { MANDAT_MEMORY_SLEEP: "0" }, now: () => 0, log: () => undefined, tick: () => (off++, Promise.resolve({ slept: [], ablated: 0 })) })();
    expect(off).toBe(0);
  });
});
