// D-821: the stage's sound, on the one audio context of the page: Nova's voice and three small effects (a whoosh when the
// screen moves, a click, a key tick). D-869 (Simo 3.12.2026, after the rehearsal with the real voice: "at one point there
// is buzzing"): the music bed is gone. It was a pad of detuned sawtooth oscillators at 65–260 Hz made here in code — the
// buzzing — lowered only under a ready-made line and back at its full level in every pause. Nothing here sounds on its
// own any more; no other voice.

export interface StageSound {
  readonly voice: AudioNode;
  whoosh(): void;
  click(): void;
  tick(): void;
  close(): void;
}

export function stageSound(ctx: AudioContext): StageSound {
  const master = ctx.createGain();
  master.gain.value = 1;
  master.connect(ctx.destination);
  const voice = ctx.createGain();
  voice.connect(master);
  const fx = ctx.createGain();
  fx.gain.value = 0.7;
  fx.connect(master);

  let noise: AudioBuffer | null = null;
  const noiseBuf = () => {
    if (noise) return noise;
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return noise;
  };
  const env = (g: GainNode, t: number, peak: number, attack: number, decay: number) => {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  };

  return {
    voice,
    whoosh: () => {
      const t = ctx.currentTime;
      const s = ctx.createBufferSource();
      s.buffer = noiseBuf();
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.Q.value = 1.2;
      bp.frequency.setValueAtTime(300, t);
      bp.frequency.exponentialRampToValueAtTime(3200, t + 0.35);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.12, t + 0.15);
      g.gain.linearRampToValueAtTime(0.0001, t + 0.42);
      s.connect(bp).connect(g).connect(fx);
      s.start(t, 0, 0.45);
    },
    click: () => {
      const t = ctx.currentTime;
      const o = ctx.createOscillator();
      o.frequency.value = 1800;
      const g = ctx.createGain();
      env(g, t, 0.12, 0.001, 0.04);
      o.connect(g).connect(fx);
      o.start(t);
      o.stop(t + 0.06);
    },
    tick: () => {
      const t = ctx.currentTime;
      const s = ctx.createBufferSource();
      s.buffer = noiseBuf();
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 3200;
      const g = ctx.createGain();
      env(g, t, 0.05, 0.001, 0.025);
      s.connect(bp).connect(g).connect(fx);
      s.start(t, Math.random() * 0.5, 0.04);
    },
    close: () => {
      master.disconnect();
    },
  };
}
