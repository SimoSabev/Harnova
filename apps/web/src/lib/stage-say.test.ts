import { describe, expect, it } from "vitest";
import { VOICE_IDLE, lineState, markOf, quietFor, voiceStep } from "./stage-say";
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
    expect(lineState(t, mark, LINE, 4000)).toBe("done");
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
    expect(lineState(t, mark, LINE, 20_000)).toBe("wait");
    expect(lineState(t, mark, LINE, 60_000)).toBe("over");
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
