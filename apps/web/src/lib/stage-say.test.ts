import { describe, expect, it } from "vitest";
import { LONG_QUIET_MS, STALL_MS, START_LIMIT_MS, VOICE_IDLE, lineCapMs, lineState, markOf, quietFor, voiceStep } from "./stage-say";
import type { VoiceTrack } from "./stage-say";

// D-820 (Simo 1.12.2026: "she does not finish her sentences"): ElevenLabs says "listening" whenever its playback buffer
// runs dry — also in the middle of a line when the speech arrives slower than it plays. The stage sent the next cue at
// that moment and the new message cut her off. A line is over only after a real pause, and only once she has spoken
// long enough for its words; a cue is never sent while she is talking.
const LINE = "Това е Harnova. С един поглед: какво чака теб, какво върви и какво е готово."; // 14 words

function play(events: [number, "speaking" | "listening"][]): VoiceTrack {
  return events.reduce((t, [at, m]) => voiceStep(t, m, at), VOICE_IDLE);
}

describe("when a line of Nova's is over (D-820)", () => {
  it("not before she starts; a cue she never answers ends after its start limit", () => {
    const mark = markOf(VOICE_IDLE, 0);
    expect(lineState(VOICE_IDLE, mark, LINE, 3000)).toBe("wait");
    expect(lineState(VOICE_IDLE, mark, LINE, 9000)).toBe("silent");
  });
  it("a dry buffer in the middle of the line is not its end", () => {
    const mark = markOf(VOICE_IDLE, 0);
    const t = play([[700, "speaking"], [2500, "listening"]]);
    // 300 ms of quiet after 1.8 s of a ~5 s line
    expect(lineState(t, mark, LINE, 2800)).toBe("wait");
    // even a full quiet second is not enough this early in a long line
    expect(lineState(t, mark, LINE, 3600)).toBe("wait");
    const back = voiceStep(t, "speaking", 3700);
    expect(lineState(back, mark, LINE, 5000)).toBe("wait");
  });
  it("over after a real pause once she has spoken long enough for its words", () => {
    const mark = markOf(VOICE_IDLE, 0);
    const t = play([[700, "speaking"], [2500, "listening"], [2800, "speaking"], [5600, "listening"]]);
    expect(lineState(t, mark, LINE, 5900)).toBe("wait");
    expect(lineState(t, mark, LINE, 6600)).toBe("done");
  });
  it("a short line spoken quickly is over after the pause; a long quiet ends any line", () => {
    const mark = markOf(VOICE_IDLE, 0);
    const t = play([[500, "speaking"], [1200, "listening"]]);
    expect(lineState(t, mark, "Пиша задачата.", 2200)).toBe("done");
    expect(lineState(t, mark, LINE, 2200)).toBe("wait");
    // D-867: too little of a long line said — a stall of a slow network, not its end: she gets STALL_MS
    expect(lineState(t, mark, LINE, 4000)).toBe("wait");
    expect(lineState(t, mark, LINE, 1200 + STALL_MS)).toBe("done");
  });
  it("D-867 (Simo 3.12.2026, slow internet): a 2.5 s stall in the middle of a line does not end it and cut her off", () => {
    const mark = markOf(VOICE_IDLE, 0);
    const t = play([[700, "speaking"], [2500, "listening"]]);
    expect(lineState(t, mark, LINE, 2500 + 2500)).toBe("wait");
    const back = voiceStep(t, "speaking", 5200);
    const end = voiceStep(back, "listening", 8500);
    // she finished the line after the stall: over after the short pause as before
    expect(lineState(end, mark, LINE, 8500 + 800)).toBe("done");
  });
  it("D-867: once she has said enough of the line, a long quiet ends it as before", () => {
    const mark = markOf(VOICE_IDLE, 0);
    const t = play([[500, "speaking"], [4500, "listening"]]);
    expect(lineState(t, mark, LINE, 4500 + LONG_QUIET_MS)).toBe("done");
    expect(STALL_MS).toBeGreaterThan(LONG_QUIET_MS);
    expect(STALL_MS).toBeLessThanOrEqual(4000);
  });
  it("speech that started before the cue does not count for it", () => {
    const before = play([[0, "speaking"]]);
    const mark = markOf(before, 1000);
    const t = voiceStep(before, "listening", 1500);
    expect(lineState(t, mark, LINE, 3000)).toBe("wait");
    expect(lineState(t, mark, LINE, 9500)).toBe("silent");
  });
  it("a line that never ends is cut loose by the hard limit", () => {
    const mark = markOf(VOICE_IDLE, 0);
    const t = play([[500, "speaking"]]);
    expect(lineState(t, mark, LINE, 10_000)).toBe("wait");
    expect(lineState(t, mark, LINE, 15_500)).toBe("over");
  });
  it("D-868 (Simo 3.12.2026: \"it froze\"): no line can hold the tour — a short one is over in 8 s at most, a silent cue in 6 s", () => {
    const SHORT = "Симо, пусни го.";
    // a line that used to get 30 s (and 20 s more before it) now has a cap by its own length
    expect(lineCapMs(SHORT)).toBe(8000);
    expect(lineCapMs(LINE)).toBeLessThanOrEqual(15_000);
    expect(START_LIMIT_MS).toBeLessThanOrEqual(6000);
    const mark = markOf(VOICE_IDLE, 0);
    expect(lineState(VOICE_IDLE, mark, SHORT, START_LIMIT_MS + 1)).toBe("silent");
    // she started and the "speaking" never ends (a stuck stream)
    const stuck = play([[500, "speaking"]]);
    expect(lineState(stuck, mark, SHORT, 7900)).toBe("wait");
    expect(lineState(stuck, mark, SHORT, 8001)).toBe("over");
  });
  it("quiet: how long she has been silent (0 while she speaks)", () => {
    const t = play([[0, "speaking"], [1000, "listening"]]);
    expect(quietFor(t, 1800)).toBe(800);
    expect(quietFor(voiceStep(t, "speaking", 1900), 2500)).toBe(0);
    expect(quietFor(VOICE_IDLE, 5000)).toBe(Number.POSITIVE_INFINITY);
  });
  it("a repeated mode is not a new start", () => {
    const t = play([[0, "speaking"], [100, "speaking"], [900, "listening"], [950, "listening"]]);
    expect(t.starts).toBe(1);
    expect(t.spokenMs).toBe(900);
    expect(t.since).toBe(900);
  });
});
