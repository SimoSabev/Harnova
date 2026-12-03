import { stageLineOf } from "@mandat/contract";
import type { VoiceMode } from "./stage-say";

// D-869 (Simo 3.12.2026: "only her real voice ever speaks on stage"): the session the stage uses when the live Nova
// cannot start (no network, ElevenLabs down, her start stuck). It replaces D-838's browser voice — no other voice ever
// stands in for her. The stage's lines still play in her voice when their audio can be made (lib/stage-voice.ts); a
// line that cannot is only her caption, for the time it takes to say, with the mode events the stage times its steps
// by. It has no microphone: Simo's task comes from the key T or the prepared task.

export interface MuteSession { say(cue: string): void; mute(on: boolean): void; volume(v: number): void; activity(): void; end(): Promise<void>; fake?: boolean; deaf: true }

const WORDS_PER_SEC = 3;
const LEAD_MS = 150;

export function muteSession(h: { onMode(m: VoiceMode): void; onEnd(): void }, o: { caption(text: string): void }): MuteSession {
  let timers: ReturnType<typeof setTimeout>[] = [];
  let speaking = false;
  let ended = false;
  const stop = () => {
    timers.forEach(clearTimeout);
    timers = [];
    if (speaking) {
      speaking = false;
      h.onMode("listening");
    }
  };
  return {
    deaf: true,
    say: (cue) => {
      const text = stageLineOf(cue);
      if (!text || ended) return;
      stop();
      const dur = (text.split(/\s+/).filter(Boolean).length / WORDS_PER_SEC) * 1000;
      timers.push(setTimeout(() => {
        speaking = true;
        o.caption(text);
        h.onMode("speaking");
      }, LEAD_MS), setTimeout(() => {
        speaking = false;
        h.onMode("listening");
      }, LEAD_MS + dur));
    },
    mute: () => undefined,
    volume: () => undefined,
    activity: () => undefined,
    end: async () => {
      ended = true;
      timers.forEach(clearTimeout);
      timers = [];
      speaking = false;
    },
  };
}
