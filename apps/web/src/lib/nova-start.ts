// D-813 (live test 30.11.2026): Nova's start on stage — the proxy's signed session, the microphone, then ElevenLabs —
// stayed on "connecting" with no word and no cause. A start now has a limit and ends with the step it was on.

export type NovaStep = "session" | "mic" | "connect";
export const NOVA_START_MS = 20_000;

/** `start` reports each step it reaches; past `ms` the result is the step it was on (the start itself is abandoned) */
export async function startWithin<T>(start: (step: (s: NovaStep) => void) => Promise<T>, ms: number): Promise<{ ok: true; value: T } | { ok: false; step: NovaStep }> {
  let at: NovaStep = "session";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ ok: false; step: NovaStep }>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, step: at }), ms);
  });
  try {
    return await Promise.race([start((s) => (at = s)).then((value) => ({ ok: true as const, value })), late]);
  } finally {
    clearTimeout(timer);
  }
}
