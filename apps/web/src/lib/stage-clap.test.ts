import { describe, expect, it } from "vitest";
import { CLAP_START, clapStep } from "./stage-clap";
import type { ClapFrame, ClapState } from "./stage-clap";

// D-807 (Simo 30.11.2026): Nova wakes on a double clap. Frames are 10 ms windows of the microphone (peak and rms of the
// samples); a clap is a sharp, short burst well above the room; two of them 150–800 ms apart wake her, once.
const FRAME = 10;
const quiet = (n: number, level = 0.01): number[] => Array.from({ length: n }, () => level);
const clap = (): number[] => [0.7, 0.5, 0.2, 0.05];

function run(levels: number[]): { fired: number[]; state: ClapState } {
  let s = CLAP_START;
  const fired: number[] = [];
  levels.forEach((level, i) => {
    const frame: ClapFrame = { t: i * FRAME, peak: level, rms: level * 0.5 };
    const r = clapStep(s, frame);
    s = r.state;
    if (r.fired) fired.push(frame.t);
  });
  return { fired, state: s };
}

describe("the double clap that wakes Nova (D-807)", () => {
  it("two claps 300 ms apart in a quiet room wake her once", () => {
    const { fired } = run([...quiet(100), ...clap(), ...quiet(26), ...clap(), ...quiet(100)]);
    expect(fired).toHaveLength(1);
  });

  it("one clap does nothing", () => {
    expect(run([...quiet(100), ...clap(), ...quiet(200)]).fired).toHaveLength(0);
  });

  it("claps too close (a rattle) or too far apart do nothing", () => {
    expect(run([...quiet(100), ...clap(), ...quiet(6), ...clap(), ...quiet(100)]).fired).toHaveLength(0);
    expect(run([...quiet(100), ...clap(), ...quiet(120), ...clap(), ...quiet(100)]).fired).toHaveLength(0);
  });

  it("applause (many claps in a row) does not wake her", () => {
    const applause: number[] = [...quiet(100)];
    for (let i = 0; i < 12; i++) applause.push(...clap(), ...quiet(14));
    applause.push(...quiet(100));
    expect(run(applause).fired).toHaveLength(0);
  });

  it("speech (long loud stretches) is not a clap", () => {
    const speech = [...quiet(100), ...Array.from({ length: 40 }, (_, i) => (i % 3 === 0 ? 0.6 : 0.4)), ...quiet(20), ...Array.from({ length: 40 }, () => 0.5), ...quiet(100)];
    expect(run(speech).fired).toHaveLength(0);
  });

  it("a loud room raises the bar: a clap must stand well above the noise", () => {
    const noisy = quiet(150, 0.3);
    expect(run([...noisy, 0.45, 0.3, ...quiet(26, 0.3), 0.45, 0.3, ...quiet(100, 0.3)]).fired).toHaveLength(0);
    expect(run([...noisy, 0.98, 0.6, 0.3, ...quiet(26, 0.3), 0.98, 0.6, 0.3, ...quiet(100, 0.3)]).fired).toHaveLength(1);
  });

  it("after waking, it rests: another double clap within 3 s does nothing", () => {
    const twice = [...quiet(100), ...clap(), ...quiet(26), ...clap(), ...quiet(150), ...clap(), ...quiet(26), ...clap(), ...quiet(100)];
    expect(run(twice).fired).toHaveLength(1);
  });
});

describe("the tail of speech (D-807)", () => {
  it("a long loud stretch that ends with two short bursts is still not a double clap", () => {
    const tail = [...quiet(100), ...Array.from({ length: 30 }, () => 0.5), 0.6, 0.1, ...quiet(20), 0.6, 0.1, ...quiet(100)];
    // the first short burst follows the loud stretch without a quiet frame: it belongs to the speech
    expect(run(tail).fired).toHaveLength(0);
  });
});
