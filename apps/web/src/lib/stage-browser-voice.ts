import { stageLineOf } from "@mandat/contract";
import type { VoiceMode } from "./stage-say";

// D-838 (night plan, Simo's decision 2, 3.12.2026: "if the voice dies — the browser's voice"): when Nova cannot start
// (no network, ElevenLabs down, her start stuck), the tour goes on in the browser's Bulgarian voice (macOS: Daria) — the
// same lines and the same mode events the stage times its steps by. It has no microphone: Simo's task comes from the key
// T or the prepared task. D-817 ("there is no other voice") stays for the person's own talk with Nova; this is the
// stage's last resort only.

export interface BrowserUtterance { text: string; lang: string; voice: unknown; rate: number; onstart: (() => void) | null; onend: (() => void) | null; onerror: (() => void) | null }
export interface BrowserSynth { speak(u: BrowserUtterance): void; cancel(): void; getVoices(): readonly { lang: string; name: string }[] }
export interface BrowserVoiceSession { say(cue: string): void; mute(on: boolean): void; activity(): void; end(): Promise<void>; fake?: boolean; browser: true }

export function pickBulgarian<V extends { lang: string; name: string }>(voices: readonly V[]): V | null {
  return voices.find((v) => v.lang.toLowerCase().replace("_", "-").startsWith("bg")) ?? null;
}

export function browserVoiceSession(h: { onMode(m: VoiceMode): void; onEnd(): void }, o: { synth: BrowserSynth; utter(text: string): BrowserUtterance }): BrowserVoiceSession {
  let gen = 0;
  return {
    browser: true,
    say: (cue) => {
      const text = stageLineOf(cue);
      if (!text) return;
      const mine = ++gen;
      const u = o.utter(text);
      u.lang = "bg-BG";
      u.voice = pickBulgarian(o.synth.getVoices());
      u.rate = 1;
      const done = () => {
        if (mine === gen) h.onMode("listening");
      };
      u.onstart = () => {
        if (mine === gen) h.onMode("speaking");
      };
      u.onend = done;
      u.onerror = done;
      o.synth.speak(u);
    },
    mute: () => undefined,
    activity: () => undefined,
    end: async () => {
      gen += 1;
      o.synth.cancel();
    },
  };
}

/** the browser's own speech, or null where there is none */
export function browserSynth(): { synth: BrowserSynth; utter(text: string): BrowserUtterance } | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") return null;
  const ss = window.speechSynthesis;
  return {
    synth: { speak: (u) => ss.speak(u as unknown as SpeechSynthesisUtterance), cancel: () => ss.cancel(), getVoices: () => ss.getVoices() },
    utter: (text) => new SpeechSynthesisUtterance(text) as unknown as BrowserUtterance,
  };
}
