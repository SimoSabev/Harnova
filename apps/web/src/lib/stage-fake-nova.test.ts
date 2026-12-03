import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FAKE_REPLY, FAKE_SIMO, FAKE_TASK, fakeNova, fakeNovaWanted } from "./stage-fake-nova";

// D-820: a silent Nova for tests — the whole tour runs in a browser without ElevenLabs. She makes no sound (there is no
// other voice, D-817): she shows her line as a caption and emits the mode events of a real session with realistic
// durations, a dry buffer in the middle of every line included; she answers the greeting like Simo would, replies by
// herself, and records every line — and any line a new cue cut off.
const GREETING = "Здравей, Симо! На демото ли сме? Мой ред ли е вече?";

describe("the fake Nova (D-820)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = () => {
    const modes: string[] = [];
    const heard: string[] = [];
    const captions: string[] = [];
    const nova = fakeNova({ onMode: (m) => modes.push(m), onHeard: (x) => heard.push(x), onEnd: () => undefined }, { scale: 1, caption: (x) => captions.push(x) });
    return { nova, modes, heard, captions };
  };

  it("says her first message by herself, then each cue's line with a dry buffer in the middle", () => {
    const { nova, modes, captions } = make();
    vi.advanceTimersByTime(3000);
    expect(captions).toEqual(["Тук съм. Слушам."]);
    expect(modes).toEqual(["speaking", "listening", "speaking", "listening"]);
    nova.session.say("[СЦЕНА] Кажи: Това е Harnova. С един поглед: какво чака теб, какво върви и какво е готово.");
    vi.advanceTimersByTime(10_000);
    expect(captions.at(-1)).toMatch(/^Това е Harnova/);
    expect(modes.slice(4)).toEqual(["speaking", "listening", "speaking", "listening"]);
    const line = nova.log.lines.at(-1)!;
    expect(line.end! - line.start!).toBeGreaterThan(4000);
    expect(nova.log.cut).toEqual([]);
  });

  it("a cue sent while she speaks cuts her off — and it is recorded", () => {
    const { nova } = make();
    vi.advanceTimersByTime(3000);
    nova.session.say("[СЦЕНА] Кажи: Нова задача започва оттук — с едно изречение, като към колега.");
    vi.advanceTimersByTime(2000);
    nova.session.say("[СЦЕНА] Кажи: Пиша задачата.");
    vi.advanceTimersByTime(5000);
    expect(nova.log.cut).toEqual([{ line: "Нова задача започва оттук — с едно изречение, като към колега.", by: "Пиша задачата." }]);
  });

  it("after her stage greeting Simo answers, and she replies by herself; muted, she hears nothing", () => {
    const { nova, heard, captions } = make();
    vi.advanceTimersByTime(3000);
    nova.session.say(`[СЦЕНА] Кажи: ${GREETING}`);
    vi.advanceTimersByTime(12_000);
    expect(heard).toEqual([FAKE_SIMO]);
    expect(captions.at(-1)).toBe(FAKE_REPLY);
    nova.session.mute(true);
    expect(nova.log.muted).toBe(true);
  });

  it("D-835: after she asks for the task and the microphone opens, Simo says it and she answers with one short line", () => {
    const { nova, heard, captions } = make();
    vi.advanceTimersByTime(3000);
    nova.session.mute(true);
    nova.session.say("[СЦЕНА] Кажи: Кажи ми задачата.");
    vi.advanceTimersByTime(4000);
    expect(heard).toEqual([]);
    nova.session.mute(false);
    vi.advanceTimersByTime(6000);
    expect(heard).toEqual([FAKE_TASK]);
    expect(captions.at(-1)).toBe("Пускам я.");
  });

  it("D-835: a quiet Simo (the test of the key T) never says the task", () => {
    const heard: string[] = [];
    const nova = fakeNova({ onMode: () => undefined, onHeard: (x) => heard.push(x), onEnd: () => undefined }, { scale: 1, caption: () => undefined, quiet: true });
    vi.advanceTimersByTime(3000);
    nova.session.say("[СЦЕНА] Кажи: Кажи ми задачата.");
    vi.advanceTimersByTime(3000);
    nova.session.mute(false);
    vi.advanceTimersByTime(8000);
    expect(heard).toEqual([]);
  });

  it("D-822: connected ahead she is silent until the stage hands her a line", () => {
    const captions: string[] = [];
    const nova = fakeNova({ onMode: () => undefined, onHeard: () => undefined, onEnd: () => undefined }, { scale: 1, caption: (x) => captions.push(x), silent: true });
    vi.advanceTimersByTime(5000);
    expect(captions).toEqual([]);
    nova.session.say("[СЦЕНА] Кажи: Здравей, Симо!");
    vi.advanceTimersByTime(3000);
    expect(captions).toEqual(["Здравей, Симо!"]);
  });

  it("ended, she says nothing more", () => {
    const { nova, captions } = make();
    void nova.session.end();
    vi.advanceTimersByTime(5000);
    expect(captions).toEqual([]);
    expect(nova.log.ended).toBe(true);
  });

  it("wanted only with ?nova=fake (kept for the tab), never otherwise", () => {
    const store = new Map<string, string>();
    const s = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(fakeNovaWanted("", s)).toBe(false);
    expect(fakeNovaWanted("?nova=fake", s)).toBe(true);
    expect(fakeNovaWanted("", s)).toBe(true);
    expect(fakeNovaWanted("?nova=real", s)).toBe(false);
    expect(fakeNovaWanted("", s)).toBe(false);
  });
});
