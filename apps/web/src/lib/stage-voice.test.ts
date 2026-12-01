import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePlayer, voicePlayer } from "./stage-voice";
import type { FakeLog } from "./stage-fake-nova";

// D-821 (Simo 1.12.2026: "slow, and the voice is not natural"): the tour's lines are made in Nova's voice ahead (the TTS,
// no LLM turn) and played the moment their screen is ready; one line at a time, never over another. A line that could
// not be made says so ("failed") and the stage hands it to the live agent instead.
const log = (): FakeLog => ({ lines: [], cut: [], muted: false, ended: false, activity: 0 });

describe("the tour's lines in her voice (D-821)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("made once each, ahead; played in turn; the start and the end are told", async () => {
    const asked: string[] = [];
    const told: string[] = [];
    const ends: (() => void)[] = [];
    const p = voicePlayer({
      fetchAudio: async (l) => (asked.push(l), `b64:${l}`),
      decode: async (b) => ({ b }) as unknown as AudioBuffer,
      play: () => {
        let done!: () => void;
        const ended = new Promise<void>((r) => (done = r));
        ends.push(done);
        return { ended, stop: done };
      },
      onStart: (l) => told.push(`start:${l}`),
      onEnd: (l) => told.push(`end:${l}`),
    });
    p.prepare(["Едно.", "Две.", "Едно."]);
    await vi.runAllTimersAsync();
    expect(asked).toEqual(["Едно.", "Две."]);
    const first = p.play("Едно.");
    await vi.runAllTimersAsync();
    expect(told).toEqual(["start:Едно."]);
    ends[0]?.();
    expect(await first).toBe("done");
    expect(told).toEqual(["start:Едно.", "end:Едно."]);
    expect(asked).toEqual(["Едно.", "Две."]);
  });

  it("a line that could not be made: failed (the agent says it instead); stop ends the one playing", async () => {
    const p = voicePlayer({
      fetchAudio: async (l) => (l === "Лошо." ? null : "x"),
      decode: async () => ({}) as AudioBuffer,
      play: () => {
        let done!: () => void;
        return { ended: new Promise<void>((r) => (done = r)), stop: () => done() };
      },
    });
    expect(await p.play("Лошо.")).toBe("failed");
    const going = p.play("Добро.");
    await vi.runAllTimersAsync();
    p.stop();
    expect(await going).toBe("stopped");
  });

  it("a stopped line tells no end; audio that cannot play now is failed; a line that never says it ended ends by its length", async () => {
    const told: string[] = [];
    let live = true;
    const p = voicePlayer({
      fetchAudio: async () => "x",
      decode: async () => ({ duration: 1 }) as AudioBuffer,
      play: () => ({ ended: new Promise<void>(() => undefined), stop: () => undefined }),
      ready: () => live,
      onEnd: (l) => told.push(l),
    });
    const a = p.play("Едно.");
    await vi.advanceTimersByTimeAsync(3500);
    expect(await a).toBe("done");
    const b = p.play("Две.");
    await vi.advanceTimersByTimeAsync(100);
    p.stop();
    await vi.advanceTimersByTimeAsync(3500);
    expect(await b).toBe("stopped");
    expect(told).toEqual(["Едно."]);
    live = false;
    expect(await p.play("Три.")).toBe("failed");
  });

  it("the silent test player: realistic time per line, each line recorded, a line over another recorded as cut", async () => {
    const l = log();
    const shown: string[] = [];
    const p = fakePlayer(l, { caption: (t) => shown.push(t) });
    const a = p.play("Това е Harnova. На един екран — какво ви чака.");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await a).toBe("done");
    const line = l.lines[0]!;
    expect(line.end! - line.start!).toBeGreaterThan(2500);
    expect(shown).toEqual(["Това е Harnova. На един екран — какво ви чака."]);
    void p.play("Едно.");
    void p.play("Две.");
    await vi.advanceTimersByTimeAsync(5000);
    expect(l.cut).toEqual([{ line: "Едно.", by: "Две." }]);
  });
});
