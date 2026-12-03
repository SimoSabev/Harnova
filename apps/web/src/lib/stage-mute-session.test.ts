import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { muteSession } from "./stage-mute-session";

// D-869 (Simo: "only her real voice ever speaks on stage"): when the live Nova cannot start, no other voice stands in
// (D-838's browser voice is gone). The stage's own lines still play in her voice when they can be made; a line that
// cannot is shown as her caption for the time it takes to say, so the screens keep their pace and Simo talks over them.
describe("the session without a live Nova (D-869)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a line is a caption and the mode events of its length — no sound, no other voice", () => {
    const modes: string[] = [];
    const captions: string[] = [];
    const s = muteSession({ onMode: (m) => modes.push(m), onEnd: () => undefined }, { caption: (x) => captions.push(x) });
    expect(s.deaf).toBe(true);
    s.say("[СЦЕНА] Кажи: Harnova не започва веднага. Първо пита, докато целта стане ясна.");
    vi.advanceTimersByTime(200);
    expect(captions).toEqual(["Harnova не започва веднага. Първо пита, докато целта стане ясна."]);
    expect(modes).toEqual(["speaking"]);
    vi.advanceTimersByTime(2500);
    expect(modes).toEqual(["speaking"]);
    vi.advanceTimersByTime(1000);
    expect(modes).toEqual(["speaking", "listening"]);
  });

  it("a new line ends the one before it; ended, nothing more comes", () => {
    const modes: string[] = [];
    const s = muteSession({ onMode: (m) => modes.push(m), onEnd: () => undefined }, { caption: () => undefined });
    s.say("[СЦЕНА] Кажи: Едно две три четири пет шест.");
    vi.advanceTimersByTime(500);
    s.say("[СЦЕНА] Кажи: Пращам я на Harnova.");
    vi.advanceTimersByTime(5000);
    expect(modes).toEqual(["speaking", "listening", "speaking", "listening"]);
    s.say("[СЦЕНА] Кажи: Още.");
    void s.end();
    vi.advanceTimersByTime(5000);
    expect(modes).toHaveLength(4);
  });

  it("it has no microphone, no sound and nothing to signal", () => {
    const s = muteSession({ onMode: () => undefined, onEnd: () => undefined }, { caption: () => undefined });
    expect(() => {
      s.mute(false);
      s.volume(1);
      s.activity();
    }).not.toThrow();
  });
});
