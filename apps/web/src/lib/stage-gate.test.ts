import { describe, expect, it } from "vitest";
import { AFTER_CUE_MS, GATE_SHUT, OPEN_AFTER_CUE_MS, PING_EVERY_MS, notStageLines, pingDue } from "./stage-gate";

// D-869 (Simo 3.12.2026, after the rehearsal with the real voice: "in the pauses a slightly changed voice says 'Мълча и
// слушам' — this must not exist in the demo"). The tour's lines were played ready-made (one TTS path) while the live
// agent stayed connected and silent; after seven seconds without a turn ElevenLabs asks her to re-engage, and the model
// said the stage's own rule aloud, in her live voice (another TTS model: "slightly changed"). The gate: the live agent
// can be heard only while the stage waits for a line it handed her; all other time her sound is off, her words are not
// shown, and the stage tells ElevenLabs the person is there so she is not asked to re-engage at all.
describe("the stage's voice gate (D-869)", () => {
  it("shut by default: nothing of the live agent is heard before the stage hands her a line", () => {
    expect(GATE_SHUT.open).toBe(false);
  });

  it("while shut, the person's presence is signalled every three seconds — well inside the seven of her turn timeout", () => {
    expect(PING_EVERY_MS).toBeLessThanOrEqual(3500);
    expect(pingDue(GATE_SHUT, 1000)).toBe(true);
    expect(pingDue({ open: false, lastPing: 1000, cueEnd: Number.NEGATIVE_INFINITY }, 1000 + PING_EVERY_MS - 1)).toBe(false);
    expect(pingDue({ open: false, lastPing: 1000, cueEnd: Number.NEGATIVE_INFINITY }, 1000 + PING_EVERY_MS)).toBe(true);
  });

  it("never around a line she says herself: a signal then keeps her from speaking for two seconds", () => {
    expect(pingDue({ open: true, lastPing: Number.NEGATIVE_INFINITY, cueEnd: Number.NEGATIVE_INFINITY }, 5000)).toBe(false);
    expect(pingDue({ open: false, lastPing: Number.NEGATIVE_INFINITY, cueEnd: 5000 }, 5000 + AFTER_CUE_MS - 1)).toBe(false);
    expect(pingDue({ open: false, lastPing: Number.NEGATIVE_INFINITY, cueEnd: 5000 }, 5000 + AFTER_CUE_MS)).toBe(true);
    // …and the first signal after her line still comes before the turn timeout
    expect(AFTER_CUE_MS + 1000).toBeLessThan(7000);
  });

  it("her sound opens a moment after the cue: what she was saying by herself is cut by the cue first", () => {
    expect(OPEN_AFTER_CUE_MS).toBeGreaterThanOrEqual(200);
    expect(OPEN_AFTER_CUE_MS).toBeLessThanOrEqual(500);
  });

  it("the check of a run: every line heard aloud is a line of the stage", () => {
    const lines = ["Тук съм, Симо. Мой ред ли е?", "Пращам я на Harnova."];
    expect(notStageLines([{ text: "Пращам я на Harnova.", loud: true }, { text: "Мълча и слушам.", loud: false }], lines)).toEqual([]);
    expect(notStageLines([{ text: "Мълча и слушам.", loud: true }, { text: "Пращам я на Harnova.", loud: true }], lines)).toEqual(["Мълча и слушам."]);
  });
});
