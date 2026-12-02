import { describe, expect, it } from "vitest";
import { browserVoiceSession, pickBulgarian } from "./stage-browser-voice";

// D-838 (night plan, Simo's decision 2: "if the voice dies — the browser's voice"): when Nova cannot start, the tour goes
// on in the browser's Bulgarian voice — the same lines, the same mode events the stage times its steps by; no microphone
// (the task comes from the key T or the prepared task).
interface Utter { text: string; lang: string; voice: unknown; rate: number; onstart: (() => void) | null; onend: (() => void) | null; onerror: (() => void) | null }
const synth = () => {
  const spoken: Utter[] = [];
  let cancelled = 0;
  return {
    spoken,
    get cancelled() {
      return cancelled;
    },
    api: {
      speak: (u: Utter) => spoken.push(u),
      cancel: () => {
        cancelled += 1;
      },
      getVoices: () => [{ lang: "en-US", name: "Samantha" }, { lang: "bg-BG", name: "Daria" }],
    },
    make: (text: string) => ({ text, lang: "", voice: null, rate: 1, onstart: null, onend: null, onerror: null }) as Utter,
  };
};

describe("the browser's voice as a stand-in for Nova (D-838)", () => {
  it("picks the Bulgarian voice; none: null (the line is still spoken in the default voice, lang bg-BG)", () => {
    expect(pickBulgarian([{ lang: "en-US", name: "A" }, { lang: "bg-BG", name: "Daria" }])?.name).toBe("Daria");
    expect(pickBulgarian([{ lang: "en-US", name: "A" }])).toBeNull();
  });
  it("says a cue's line in Bulgarian and reports speaking, then listening at its end", () => {
    const s = synth();
    const modes: string[] = [];
    const session = browserVoiceSession({ onMode: (m) => modes.push(m), onEnd: () => undefined }, { synth: s.api, utter: s.make });
    session.say("[СЦЕНА] Кажи: Кажи ми задачата.");
    expect(s.spoken).toHaveLength(1);
    expect(s.spoken[0]!.text).toBe("Кажи ми задачата.");
    expect(s.spoken[0]!.lang).toBe("bg-BG");
    s.spoken[0]!.onstart?.();
    s.spoken[0]!.onend?.();
    expect(modes).toEqual(["speaking", "listening"]);
    expect(session.fake).toBeUndefined();
  });
  it("an error ends the line too (the tour never waits on a dead voice); end cancels and tells the stage", async () => {
    const s = synth();
    const modes: string[] = [];
    let ended = 0;
    const session = browserVoiceSession({ onMode: (m) => modes.push(m), onEnd: () => (ended += 1) }, { synth: s.api, utter: s.make });
    session.say("[СЦЕНА] Кажи: Едно.");
    s.spoken[0]!.onstart?.();
    s.spoken[0]!.onerror?.();
    expect(modes).toEqual(["speaking", "listening"]);
    await session.end();
    expect(s.cancelled).toBe(1);
    expect(ended).toBe(0);
    session.mute(true);
    session.activity();
  });
});
