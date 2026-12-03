// D-869 (Simo 3.12.2026, after the rehearsal with the real voice: "in the pauses a slightly changed voice says 'I am silent
// and listening' — this must not exist in the demo"): when the live agent may be heard. Pure.
//
// What happened: the tour's lines are played ready-made (/api/voice/say, one TTS path), so the live ElevenLabs agent sat
// connected and silent for the whole tour. After turn_timeout (7 s by default) without a turn the platform asks the agent
// to re-engage the user (elevenlabs.io/docs/api-reference/agents/create, "Maximum wait time for the user's reply before
// re-engaging the user", read 3.12.2026) — and the model said its stage rule aloud ("when nobody speaks you are silent"),
// in the live voice (eleven_v4_turbo at 1.1; the ready lines are eleven_v4 at 1: "slightly changed"). The stage's presence
// signal (user_activity: "Resets the turn timeout timer", elevenlabs.io/docs/agents-platform/customization/events/
// client-to-server-events, read 3.12.2026) was sent only three seconds after a line — and in the short tour a line comes
// every three seconds, so it was almost never sent.
//
// The rule now: the live agent can be heard only while the stage waits for a line it handed her (when that line's audio
// could not be made). All other time her output volume is 0 (setVolume, elevenlabs.io/docs/agents-platform/libraries/
// java-script, read 3.12.2026), her words are not shown, her speaking does not hold the tour, and the presence signal
// goes every three seconds so she is not asked to re-engage at all.

/** the presence signal while the gate is shut */
export const PING_EVERY_MS = 3000;
/** …but not this soon after a line she said herself ("The agent will not attempt to speak for at least 2 seconds after
 * the user activity is detected", the JS SDK page above) */
export const AFTER_CUE_MS = 2500;
/** her sound opens this long after the cue is sent: a cue cuts whatever she was saying by herself, and her answer to it
 * cannot come sooner (an LLM turn and the TTS) */
export const OPEN_AFTER_CUE_MS = 300;

/** open — the stage waits for a line it handed her; lastPing — the last presence signal; cueEnd — when her last own line ended */
export interface Gate { open: boolean; lastPing: number; cueEnd: number }
export const GATE_SHUT: Gate = { open: false, lastPing: Number.NEGATIVE_INFINITY, cueEnd: Number.NEGATIVE_INFINITY };

export function pingDue(g: Gate, now: number): boolean {
  return !g.open && now - g.lastPing >= PING_EVERY_MS && now - g.cueEnd >= AFTER_CUE_MS;
}

/** what was heard aloud in a run that is not a line of the stage (empty: nothing — the demo's rule) */
export function notStageLines(said: readonly { text: string; loud: boolean }[], lines: readonly string[]): string[] {
  const ok = new Set(lines);
  return said.filter((l) => l.loud && !ok.has(l.text)).map((l) => l.text);
}
