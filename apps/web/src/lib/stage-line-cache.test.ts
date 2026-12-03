import { describe, expect, it } from "vitest";
import { lineCache } from "./stage-line-cache";

// D-869: a line's audio, once made, is kept for the tab — the greeting is made at Arm (minutes before the clap), so it is
// there the moment she wakes, and a second rehearsal asks for nothing again. A line that could not be made is not kept.
describe("the stage's line audio cache (D-869)", () => {
  it("a line is asked for once; the same answer for everyone who asks", async () => {
    const asked: string[] = [];
    const c = lineCache(async (l) => {
      asked.push(l);
      return `audio:${l}`;
    });
    expect(await Promise.all([c.get("а"), c.get("а")])).toEqual(["audio:а", "audio:а"]);
    expect(await c.get("а")).toBe("audio:а");
    expect(asked).toEqual(["а"]);
  });

  it("a line that could not be made is asked for again the next time", async () => {
    let n = 0;
    const c = lineCache(async () => (++n === 1 ? null : "ok"));
    expect(await c.get("а")).toBeNull();
    expect(await c.get("а")).toBe("ok");
    expect(n).toBe(2);
  });

  it("a request that throws is a line that could not be made", async () => {
    const c = lineCache(async () => {
      throw new Error("network");
    });
    expect(await c.get("а")).toBeNull();
  });

  it("warm: one after another, and it stops at the first line that cannot be made (a voice that is not there)", async () => {
    const asked: string[] = [];
    const c = lineCache(async (l) => {
      asked.push(l);
      return l === "б" ? null : "ok";
    });
    expect(await c.warm(["а", "б", "в"])).toBe(1);
    expect(asked).toEqual(["а", "б"]);
  });

  it("it keeps only so many lines (the oldest goes first)", async () => {
    const c = lineCache(async (l) => l, 2);
    await c.get("1");
    await c.get("2");
    await c.get("3");
    expect(c.has("1")).toBe(false);
    expect(c.has("3")).toBe(true);
  });
});
