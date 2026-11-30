import { describe, expect, it } from "vitest";
import { NOVA_START_MS, startWithin } from "./nova-start";

// D-813 (live test 30.11.2026): on stage Nova stayed on "connecting" with no word and no cause. Her start now has a
// limit and says which step it was on when the limit came: the proxy's session, the microphone or ElevenLabs.
describe("Nova's start within a limit (D-813)", () => {
  it("a start that finishes in time gives its value", async () => {
    const r = await startWithin(async (step) => (step("mic"), step("connect"), "session"), 50);
    expect(r).toEqual({ ok: true, value: "session" });
  });
  it("a start that hangs ends at the limit with the step it was on", async () => {
    const r = await startWithin((step) => (step("mic"), new Promise<string>(() => undefined)), 30);
    expect(r).toEqual({ ok: false, step: "mic" });
    const s = await startWithin(() => new Promise<string>(() => undefined), 30);
    expect(s).toEqual({ ok: false, step: "session" });
  });
  it("a start that fails gives its error to the caller", async () => {
    await expect(startWithin(() => Promise.reject(new Error("x")), 50)).rejects.toThrow("x");
  });
  it("the limit is long enough for a slow network and short enough for a stage", () => {
    expect(NOVA_START_MS).toBeGreaterThanOrEqual(15_000);
    expect(NOVA_START_MS).toBeLessThanOrEqual(30_000);
  });
});
