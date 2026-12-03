import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FAKE_REPLY, FAKE_SIMO, FAKE_STRAY, FAKE_TASK, fakeNova, fakeNovaWanted } from "./stage-fake-nova";
import { TOUR_HEARD } from "./stage-tour";

// D-820: a silent Nova for tests — the whole tour runs in a browser without ElevenLabs. She makes no sound (there is no
// other voice, D-817): she shows her line as a caption and emits the mode events of a real session with realistic
// durations, a dry buffer in the middle of every line included; she answers the greeting like Simo would, replies by
// herself, and records every line — and any line a new cue cut off.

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

  it("D-869: the microphone opens — Simo gives the go-ahead and she answers by herself; the second time it is the task", () => {
    const { nova, heard, captions } = make();
    vi.advanceTimersByTime(3000);
    nova.session.mute(true);
    expect(nova.log.muted).toBe(true);
    nova.session.mute(false);
    vi.advanceTimersByTime(5000);
    expect(heard).toEqual([FAKE_SIMO]);
    expect(captions.at(-1)).toBe(FAKE_REPLY);
    nova.session.mute(true);
    nova.session.mute(false);
    vi.advanceTimersByTime(6000);
    expect(heard).toEqual([FAKE_SIMO, FAKE_TASK]);
    expect(captions.at(-1)).toBe(TOUR_HEARD);
    expect(nova.log.lines.slice(-2).map((l) => l.own)).toEqual([true, true]);
  });

  it("D-835: a quiet Simo (the test of the key T) gives the go-ahead but never says the task", () => {
    const heard: string[] = [];
    const nova = fakeNova({ onMode: () => undefined, onHeard: (x) => heard.push(x), onEnd: () => undefined }, { scale: 1, caption: () => undefined, quiet: true, silent: true });
    nova.session.mute(false);
    vi.advanceTimersByTime(4000);
    nova.session.mute(true);
    nova.session.mute(false);
    vi.advanceTimersByTime(6000);
    expect(heard).toEqual([FAKE_SIMO]);
  });

  it("D-869: with her sound off, what she says by herself is never a caption — it goes to onStray, and is not loud", () => {
    const captions: string[] = [];
    const stray: string[] = [];
    const nova = fakeNova({ onMode: () => undefined, onHeard: () => undefined, onEnd: () => undefined, onStray: (x) => stray.push(x) }, { scale: 1, caption: (x) => captions.push(x), silent: true });
    nova.session.volume(0);
    nova.session.mute(false);
    vi.advanceTimersByTime(5000);
    expect(captions).toEqual([]);
    expect(stray).toEqual([FAKE_REPLY]);
    expect(nova.log.lines.map((l) => l.loud)).toEqual([false]);
  });

  it("D-869: seven seconds without a turn and without the stage's presence signal — she re-engages by herself", () => {
    const stray: string[] = [];
    const nova = fakeNova({ onMode: () => undefined, onHeard: () => undefined, onEnd: () => undefined, onStray: (x) => stray.push(x) }, { scale: 1, caption: () => undefined, silent: true });
    nova.session.volume(0);
    vi.advanceTimersByTime(6900);
    expect(stray).toEqual([]);
    vi.advanceTimersByTime(1000);
    expect(stray).toEqual([FAKE_STRAY]);
  });

  it("D-869: the presence signal every three seconds keeps her from re-engaging at all", () => {
    const stray: string[] = [];
    const nova = fakeNova({ onMode: () => undefined, onHeard: () => undefined, onEnd: () => undefined, onStray: (x) => stray.push(x) }, { scale: 1, caption: () => undefined, silent: true });
    nova.session.volume(0);
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(3000);
      nova.session.activity();
    }
    expect(stray).toEqual([]);
    expect(nova.log.lines).toEqual([]);
  });

  it("D-869: a chatty agent re-engages whatever the stage signals; a cue cuts her own words without a record of a cut line", () => {
    const captions: string[] = [];
    const stray: string[] = [];
    const nova = fakeNova({ onMode: () => undefined, onHeard: () => undefined, onEnd: () => undefined, onStray: (x) => stray.push(x) }, { scale: 1, caption: (x) => captions.push(x), silent: true, chatty: true });
    nova.session.volume(0);
    vi.advanceTimersByTime(2000);
    nova.session.activity();
    vi.advanceTimersByTime(1400);
    expect(stray).toEqual([FAKE_STRAY]);
    // the stage hands her a line in the middle of it and opens her sound a moment later
    nova.session.say("[СЦЕНА] Кажи: Пращам я на Harnova.");
    vi.advanceTimersByTime(300);
    nova.session.volume(1);
    vi.advanceTimersByTime(3000);
    nova.session.volume(0);
    expect(captions).toEqual(["Пращам я на Harnova."]);
    expect(nova.log.cut).toEqual([]);
    expect(nova.log.lines.filter((l) => l.loud).map((l) => l.text)).toEqual(["Пращам я на Harnova."]);
  });

  it("D-869: sound that comes on in the middle of a line of hers makes it a line that was heard", () => {
    const nova = fakeNova({ onMode: () => undefined, onHeard: () => undefined, onEnd: () => undefined }, { scale: 1, caption: () => undefined, silent: true, chatty: true });
    nova.session.volume(0);
    vi.advanceTimersByTime(3300);
    nova.session.volume(1);
    expect(nova.log.lines.map((l) => l.loud)).toEqual([true]);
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
