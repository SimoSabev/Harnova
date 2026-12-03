/** what a Nova conversation overrides at ElevenLabs (the agent allows first_message and prompt, D-807) */
export interface NovaOverrides {
  agent: { firstMessage?: string; prompt?: { prompt: string } };
}

/** D-866: everyday Nova overrides nothing; on stage the system prompt of the conversation is the stage's own, so its
 * cues are hers by her own rules and never read as text from a tool. D-869: the whole of it comes from the stage
 * (lib/stage-tour.ts STAGE_PROMPT) — the older stage prompt told her to answer Simo by herself and to "be silent" when
 * nobody speaks, which the model said aloud in the tour's pauses */
export function novaOverrides(o: { firstMessage?: string; stagePrompt?: string }): NovaOverrides | undefined {
  const prompt = o.stagePrompt?.trim() ?? "";
  const agent: NovaOverrides["agent"] = {
    ...(o.firstMessage !== undefined ? { firstMessage: o.firstMessage } : {}),
    ...(prompt ? { prompt: { prompt } } : {}),
  };
  return Object.keys(agent).length > 0 ? { agent } : undefined;
}
