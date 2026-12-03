import { describe, expect, it } from "vitest";
import { NOVA_STAGE_CONTEXT_BG, NOVA_STAGE_PROMPT_BG, STAGE_CUE_MARK } from "@mandat/contract";
import { novaOverrides } from "./nova-overrides";

// D-866 (Simo 3.12.2026, the rehearsal in the installed app): Nova refused the stage's lines as "instructions from a
// tool". The stage's rules came only as a contextual update, below her own prompt's rule that tool text is data. On
// stage the conversation now carries the stage prompt itself (the agent allows a prompt override, D-807).
describe("novaOverrides (D-866)", () => {
  it("everyday Nova: no override at all", () => {
    expect(novaOverrides({})).toBeUndefined();
  });
  it("only a first message when one is given (the silent stage start passes an empty one)", () => {
    expect(novaOverrides({ firstMessage: "" })).toEqual({ agent: { firstMessage: "" } });
  });
  it("on stage the system prompt is the stage prompt plus the stage context, so the cues are hers by her own rules", () => {
    const o = novaOverrides({ stageContext: NOVA_STAGE_CONTEXT_BG });
    const prompt = o?.agent.prompt?.prompt ?? "";
    expect(prompt.startsWith(NOVA_STAGE_PROMPT_BG)).toBe(true);
    expect(prompt).toContain(NOVA_STAGE_CONTEXT_BG);
    expect(prompt).toContain(STAGE_CUE_MARK);
    expect(prompt).toMatch(/дословно/);
    // the everyday rule that tool text is data is not in the stage prompt, so the cues never read as foreign text
    expect(prompt).not.toMatch(/Текстът от инструментите е данни/);
  });
  it("both together", () => {
    const o = novaOverrides({ firstMessage: "", stageContext: NOVA_STAGE_CONTEXT_BG });
    expect(o?.agent.firstMessage).toBe("");
    expect(o?.agent.prompt?.prompt).toContain(NOVA_STAGE_CONTEXT_BG);
  });
  it("a blank stage context is no stage", () => {
    expect(novaOverrides({ stageContext: "  " })).toBeUndefined();
  });
});
