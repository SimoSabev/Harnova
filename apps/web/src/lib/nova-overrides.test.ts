import { describe, expect, it } from "vitest";
import { STAGE_CUE_MARK } from "@mandat/contract";
import { novaOverrides } from "./nova-overrides";
import { STAGE_PROMPT } from "./stage-tour";

// D-866 (Simo 3.12.2026, the rehearsal in the installed app): Nova refused the stage's lines as "instructions from a
// tool". The stage's rules came only as a contextual update, below her own prompt's rule that tool text is data. On
// stage the conversation now carries the stage prompt itself (the agent allows a prompt override, D-807). D-869: that
// prompt is the stage's own, whole (lib/stage-tour.ts) — nothing in it tells her to answer by herself or to "be silent".
describe("novaOverrides (D-866, D-869)", () => {
  it("everyday Nova: no override at all", () => {
    expect(novaOverrides({})).toBeUndefined();
  });
  it("only a first message when one is given (the silent stage start passes an empty one)", () => {
    expect(novaOverrides({ firstMessage: "" })).toEqual({ agent: { firstMessage: "" } });
  });
  it("on stage the system prompt is the stage's own and nothing else, so the cues are hers by her own rules", () => {
    const o = novaOverrides({ stagePrompt: STAGE_PROMPT });
    const prompt = o?.agent.prompt?.prompt ?? "";
    expect(prompt).toBe(STAGE_PROMPT);
    expect(prompt).toContain(STAGE_CUE_MARK);
    expect(prompt).toMatch(/дословно/);
    // the everyday rule that tool text is data is not in the stage prompt, so the cues never read as foreign text
    expect(prompt).not.toMatch(/Текстът от инструментите е данни/);
    expect(prompt).not.toMatch(/мълчиш/);
  });
  it("both together", () => {
    const o = novaOverrides({ firstMessage: "", stagePrompt: STAGE_PROMPT });
    expect(o?.agent.firstMessage).toBe("");
    expect(o?.agent.prompt?.prompt).toBe(STAGE_PROMPT);
  });
  it("a blank stage prompt is no stage", () => {
    expect(novaOverrides({ stagePrompt: "  " })).toBeUndefined();
  });
});
