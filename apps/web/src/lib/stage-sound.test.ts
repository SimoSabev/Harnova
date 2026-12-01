import { describe, expect, it } from "vitest";
import { BPM, CHORDS, musicAt } from "./stage-sound";

// D-821: the music bed under the tour is made in code (no file, no licence): a slow pad over four chords and a soft
// pulse; it ducks under Nova's voice and goes silent for the verdict.
describe("the stage's music (D-821)", () => {
  it("four chords, two bars each, a pulse on every beat and a light tick between", () => {
    expect(CHORDS).toHaveLength(4);
    expect(musicAt(0)).toEqual({ chord: 0, pulse: true, tick: false, newChord: true });
    expect(musicAt(1).newChord).toBe(false);
    expect(musicAt(8)).toMatchObject({ chord: 1, newChord: true });
    expect(musicAt(32)).toMatchObject({ chord: 0, newChord: true });
    expect(musicAt(2.5)).toMatchObject({ pulse: false, tick: true });
    expect(60 / BPM).toBeGreaterThan(0.5);
  });
});
