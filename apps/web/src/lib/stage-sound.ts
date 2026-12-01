// D-821 (Simo 1.12.2026: "boring — like those AI OS demo videos"): the stage's sound, on the one audio context of the
// page. Three buses: Nova's voice, the music bed (made here in code — a slow pad over four chords and a soft pulse, no
// file, no licence), the effects (a whoosh when the screen moves, a click, a key tick, a low hit for the verdict). The
// music ducks under her voice and falls silent before the verdict. No other voice: the music has none.

export const BPM = 92;
/** A minor – F – C – G, each two bars (8 beats); frequencies of a soft, low voicing */
export const CHORDS: readonly (readonly number[])[] = [
  [110, 164.81, 220, 261.63],
  [87.31, 130.81, 174.61, 220],
  [65.41, 130.81, 196, 261.63],
  [98, 146.83, 196, 246.94],
];
const BEATS_PER_CHORD = 8;

/** what plays at a beat (halves are the ticks between beats) */
export function musicAt(beat: number): { chord: number; pulse: boolean; tick: boolean; newChord: boolean } {
  const whole = Number.isInteger(beat);
  const b = Math.floor(beat);
  return { chord: Math.floor(b / BEATS_PER_CHORD) % CHORDS.length, pulse: whole, tick: !whole, newChord: whole && b % BEATS_PER_CHORD === 0 };
}

const MUSIC_LEVEL = 0.16;
const DUCKED = 0.05;
const LOOKAHEAD_S = 0.25;

export interface StageSound {
  readonly voice: AudioNode;
  musicStart(): void;
  musicStop(fadeS?: number): void;
  duck(on: boolean): void;
  /** the music falls silent for a moment (the verdict lands in the quiet) */
  hush(ms: number): Promise<void>;
  whoosh(): void;
  click(): void;
  tick(): void;
  hit(): void;
  close(): void;
}

export function stageSound(ctx: AudioContext): StageSound {
  const master = ctx.createGain();
  master.gain.value = 1;
  master.connect(ctx.destination);
  const voice = ctx.createGain();
  voice.connect(master);
  const music = ctx.createGain();
  music.gain.value = 0;
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = "lowpass";
  lowpass.frequency.value = 1400;
  music.connect(lowpass).connect(master);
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

  // the music: a scheduler a little ahead of time
  let timer: number | null = null;
  let beat = 0;
  let next = 0;
  let level = MUSIC_LEVEL;
  const pad = (t: number, chord: readonly number[], len: number) => {
    for (const f of chord) {
      for (const detune of [-6, 6]) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = f;
        o.detune.value = detune;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.035, t + 1.2);
        g.gain.setValueAtTime(0.035, t + len - 0.8);
        g.gain.linearRampToValueAtTime(0.0001, t + len + 0.4);
        o.connect(g).connect(music);
        o.start(t);
        o.stop(t + len + 0.5);
      }
    }
  };
  const pulse = (t: number) => {
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(90, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
    const g = ctx.createGain();
    env(g, t, 0.5, 0.005, 0.25);
    o.connect(g).connect(music);
    o.start(t);
    o.stop(t + 0.3);
  };
  const hat = (t: number) => {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf();
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 7000;
    const g = ctx.createGain();
    env(g, t, 0.06, 0.002, 0.05);
    s.connect(hp).connect(g).connect(music);
    s.start(t, Math.random() * 0.5, 0.08);
  };
  const schedule = () => {
    const spb = 60 / BPM / 2;
    while (next < ctx.currentTime + LOOKAHEAD_S) {
      const m = musicAt(beat);
      if (m.newChord) pad(next, CHORDS[m.chord] as readonly number[], BEATS_PER_CHORD * (60 / BPM));
      if (m.pulse) pulse(next);
      if (m.tick) hat(next);
      beat += 0.5;
      next += spb;
    }
  };
  const setLevel = (v: number, s: number) => {
    const t = ctx.currentTime;
    music.gain.cancelScheduledValues(t);
    music.gain.setValueAtTime(music.gain.value, t);
    music.gain.linearRampToValueAtTime(v, t + s);
  };

  return {
    voice,
    musicStart: () => {
      if (timer !== null) return;
      beat = 0;
      next = ctx.currentTime + 0.05;
      level = MUSIC_LEVEL;
      setLevel(level, 1.5);
      schedule();
      timer = window.setInterval(schedule, 60);
    },
    musicStop: (fadeS = 1.2) => {
      setLevel(0, fadeS);
      const id = timer;
      timer = null;
      if (id !== null) window.setTimeout(() => window.clearInterval(id), fadeS * 1000 + 100);
    },
    duck: (on) => {
      if (timer === null) return;
      level = on ? DUCKED : MUSIC_LEVEL;
      setLevel(level, on ? 0.15 : 0.6);
    },
    hush: async (ms) => {
      if (timer !== null) setLevel(0, 0.12);
      await new Promise((r) => window.setTimeout(r, ms));
    },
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
    hit: () => {
      const t = ctx.currentTime;
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.setValueAtTime(70, t);
      o.frequency.exponentialRampToValueAtTime(38, t + 0.7);
      const g = ctx.createGain();
      env(g, t, 0.55, 0.004, 0.9);
      o.connect(g).connect(fx);
      o.start(t);
      o.stop(t + 1);
    },
    close: () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      master.disconnect();
    },
  };
}
