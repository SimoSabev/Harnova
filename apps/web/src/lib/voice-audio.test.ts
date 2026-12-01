import { describe, expect, it } from "vitest";
import { bytesOf } from "./voice-audio";

// D-821: Nova's pre-rendered lines come as mp3 in base64; the desktop window allows no blob: media (CSP media-src 'self'),
// so they are decoded and played through the Web Audio API.
describe("Nova's audio (D-821)", () => {
  it("base64 → the bytes, as an ArrayBuffer of its own", () => {
    const b = bytesOf(Buffer.from([0x49, 0x44, 0x33, 4, 0]).toString("base64"));
    expect(Array.from(new Uint8Array(b))).toEqual([0x49, 0x44, 0x33, 4, 0]);
    expect(b.byteLength).toBe(5);
  });
});
