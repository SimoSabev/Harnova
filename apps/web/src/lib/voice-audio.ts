// D-821: Nova's pre-rendered lines (mp3, base64, from /api/voice/say) are played through the Web Audio API — the desktop
// window's CSP allows no blob: media — on one context the stage opens with a person's gesture (Arm, the audition).

export function bytesOf(base64: string): ArrayBuffer {
  const s = atob(base64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}

let shared: AudioContext | null = null;
/** the one audio context of the page (made or resumed inside a person's gesture) */
export function audioContext(): AudioContext {
  if (!shared || shared.state === "closed") shared = new AudioContext();
  if (shared.state === "suspended") void shared.resume();
  return shared;
}

export const decodeMp3 = (ctx: AudioContext, base64: string): Promise<AudioBuffer> => ctx.decodeAudioData(bytesOf(base64));

/** plays a decoded line into `to` (the speakers by default); `ended` resolves when it is over or stopped */
export function playBuffer(ctx: AudioContext, buf: AudioBuffer, to: AudioNode = ctx.destination): { ended: Promise<void>; stop(): void } {
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(to);
  const ended = new Promise<void>((resolve) => {
    src.onended = () => resolve();
  });
  src.start();
  return {
    ended,
    stop: () => {
      try {
        src.stop();
      } catch {
        // already over
      }
    },
  };
}
