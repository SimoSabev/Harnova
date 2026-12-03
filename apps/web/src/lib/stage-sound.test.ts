import { describe, expect, it } from "vitest";
import { stageSound } from "./stage-sound";

// D-869 (Simo 3.12.2026, after the rehearsal with the real voice: "at one point there is buzzing"): the buzzing was the
// music bed of D-821 — a pad of detuned sawtooth oscillators at 65–260 Hz, made in code. It was on in his settings, came
// in after the greeting, was lowered only under a ready-made line and rose to its full level in every pause (longest in
// the 8 s wait for his press). The stage has no music now: Nova's voice, a click, a key tick and a whoosh — nothing that
// sounds on its own.
interface Node { kind: string; type?: string; started?: boolean }
const fakeCtx = () => {
  const made: Node[] = [];
  const param = () => ({ value: 0, setValueAtTime: () => undefined, linearRampToValueAtTime: () => undefined, exponentialRampToValueAtTime: () => undefined, cancelScheduledValues: () => undefined });
  const node = (kind: string): Node & Record<string, unknown> => {
    const n: Node & Record<string, unknown> = { kind, gain: param(), frequency: param(), detune: param(), Q: param(), connect: (x: unknown) => x, disconnect: () => undefined, start: () => {
      n.started = true;
    }, stop: () => undefined };
    made.push(n);
    return n;
  };
  const ctx = {
    currentTime: 0,
    sampleRate: 100,
    destination: {},
    createGain: () => node("gain"),
    createOscillator: () => node("osc"),
    createBiquadFilter: () => node("filter"),
    createBufferSource: () => node("source"),
    createBuffer: () => ({ getChannelData: () => new Float32Array(100) }),
  };
  return { ctx: ctx as unknown as AudioContext, made };
};

describe("the stage's sound (D-869: no music)", () => {
  it("has no music at all — nothing to start, lower or stop", () => {
    const s = stageSound(fakeCtx().ctx) as unknown as Record<string, unknown>;
    for (const k of ["musicStart", "musicStop", "duck", "hush"]) expect(s[k], k).toBeUndefined();
    expect(Object.keys(s).sort()).toEqual(["click", "close", "tick", "voice", "whoosh"]);
  });

  it("nothing sounds on its own: no oscillator runs until an effect is asked for, and none is a sawtooth", () => {
    const { ctx, made } = fakeCtx();
    const s = stageSound(ctx);
    expect(made.filter((n) => n.kind === "osc" || n.kind === "source")).toEqual([]);
    s.whoosh();
    s.click();
    s.tick();
    expect(made.filter((n) => n.kind === "osc").every((n) => n.type !== "sawtooth")).toBe(true);
    expect(made.filter((n) => n.started).length).toBe(3);
  });
});
