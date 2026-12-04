import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LINE_READY_MS, fakePlayer, voicePlayer } from "./stage-voice";
import type { FakeLog } from "./stage-fake-nova";

// D-821 (Simo 1.12.2026: "slow, and the voice is not natural"): the tour's lines are made in Nova's voice ahead (the TTS,
// no LLM turn) and played the moment their screen is ready; one line at a time, never over another. A line that could
// not be made says so ("failed") and the stage hands it to the live agent instead.
const log = (): FakeLog => ({ lines: [], cut: [], muted: false, ended: false, activity: 0, volume: 1 });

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
    const first = p.play("Първо добро.");
    await vi.advanceTimersByTimeAsync(10);
    p.stop();
    expect(await first).toBe("stopped");
    expect(await p.play("Лошо.")).toBe("failed");
    const going = p.play("Добро.");
    await vi.advanceTimersByTimeAsync(10);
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

  it("D-868 (Simo 3.12.2026: \"it froze\"): a line whose audio is not ready in time is failed at once — the tour never waits for a slow network", async () => {
    let arrive!: (b: string) => void;
    const played: string[] = [];
    const p = voicePlayer({
      fetchAudio: () => new Promise<string>((r) => (arrive = r)),
      decode: async () => ({ duration: 1 }) as AudioBuffer,
      play: () => (played.push("x"), { ended: Promise.resolve(), stop: () => undefined }),
      readyMs: 1200,
    });
    const a = p.play("Бавно.");
    await vi.advanceTimersByTimeAsync(1199);
    let out: string | null = null;
    void a.then((r) => (out = r));
    await vi.advanceTimersByTimeAsync(2);
    expect(out).toBe("failed");
    // it comes later: never played over the line the agent is saying instead
    arrive("x");
    await vi.runAllTimersAsync();
    expect(played).toEqual([]);
  });

  it("D-904 (critics, 4.12.2026): a line still being made is waited for as long as the voice takes on a good link (1.1–2.8 s measured) — the live agent's stand-in is slower", async () => {
    expect(LINE_READY_MS).toBeGreaterThanOrEqual(3000);
    let arrive!: (b: string) => void;
    const played: string[] = [];
    const p = voicePlayer({
      fetchAudio: () => new Promise<string>((r) => (arrive = r)),
      decode: async () => ({ duration: 1 }) as AudioBuffer,
      play: () => (played.push("x"), { ended: Promise.resolve(), stop: () => undefined }),
    });
    const a = p.play("Бавничко.");
    await vi.advanceTimersByTimeAsync(2800);
    arrive("x");
    await vi.runAllTimersAsync();
    expect(await a).toBe("done");
    expect(played).toEqual(["x"]);
  });

  it("D-868: a voice that cannot make lines (the plan, the network) is asked once, not for every line", async () => {
    const asked: string[] = [];
    const p = voicePlayer({
      fetchAudio: async (l) => (asked.push(l), null),
      decode: async () => ({}) as AudioBuffer,
      play: () => ({ ended: Promise.resolve(), stop: () => undefined }),
    });
    p.prepare(["Едно.", "Две.", "Три.", "Четири."]);
    await vi.runAllTimersAsync();
    expect(asked).toEqual(["Едно."]);
    expect(await p.play("Две.")).toBe("failed");
    expect(await p.play("Пет.")).toBe("failed");
    expect(asked).toEqual(["Едно."]);
  });

  it("D-868: one line that failed among good ones does not turn the voice off; two in a row do", async () => {
    const asked: string[] = [];
    const bad = new Set(["Лошо.", "Пак лошо.", "Трето лошо."]);
    const p = voicePlayer({
      fetchAudio: async (l) => (asked.push(l), bad.has(l) ? null : "x"),
      decode: async () => ({ duration: 0.1 }) as AudioBuffer,
      play: () => ({ ended: Promise.resolve(), stop: () => undefined }),
    });
    expect(await p.play("Добро.")).toBe("done");
    expect(await p.play("Лошо.")).toBe("failed");
    expect(await p.play("Още добро.")).toBe("done");
    expect(await p.play("Пак лошо.")).toBe("failed");
    expect(await p.play("Трето лошо.")).toBe("failed");
    const n = asked.length;
    expect(await p.play("Ново.")).toBe("failed");
    expect(asked.length).toBe(n);
  });

  it("D-868: the silent test player can hold a line forever (a test of the step budget); stop ends it", async () => {
    const l = log();
    const p = fakePlayer(l, { caption: () => undefined, hang: () => "пусни" });
    const a = p.play("Симо, пусни го.");
    let out: string | null = null;
    void a.then((r) => (out = r));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(out).toBeNull();
    p.stop();
    expect(await a).toBe("stopped");
    const b = p.play("Първо пита.");
    await vi.advanceTimersByTimeAsync(5000);
    expect(await b).toBe("done");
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

  it("D-869: a test voice that cannot make lines answers failed at once (the live agent then says the line)", async () => {
    const l = log();
    const p = fakePlayer(l, { caption: () => undefined, fail: () => true });
    expect(await p.play("Пращам я на Harnova.")).toBe("failed");
    expect(l.lines).toEqual([]);
  });
});
