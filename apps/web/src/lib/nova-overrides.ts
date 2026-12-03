import { NOVA_STAGE_PROMPT_BG } from "@mandat/contract";

/** what a Nova conversation overrides at ElevenLabs (the agent allows first_message and prompt, D-807) */
export interface NovaOverrides {
  agent: { firstMessage?: string; prompt?: { prompt: string } };
}

/** D-866: everyday Nova overrides nothing; on stage the system prompt is the stage prompt plus the stage context, so
 * the stage's cues are hers by her own rules and never read as text from a tool */
export function novaOverrides(o: { firstMessage?: string; stageContext?: string }): NovaOverrides | undefined {
  const context = o.stageContext?.trim() ?? "";
  const agent: NovaOverrides["agent"] = {
    ...(o.firstMessage !== undefined ? { firstMessage: o.firstMessage } : {}),
    ...(context ? { prompt: { prompt: `${NOVA_STAGE_PROMPT_BG}\n${context}` } } : {}),
  };
  return Object.keys(agent).length > 0 ? { agent } : undefined;
}
