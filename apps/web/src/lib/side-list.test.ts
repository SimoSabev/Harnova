import { describe, expect, it } from "vitest";
import { translator } from "../i18n/t";
import { DONE_SHOWN, agoShort, rowNote, shortProject, sideSections } from "./side-list";

// D-874 (Simo 3.12.2026: "the side bar is very messy"): the list in the order of what the person does — what waits for
// them, then what runs, then what is done; one kind of row everywhere; the done ones folded after the first few.
const row = (id: string, tone: "amber" | "red" | "blue" | "green" | "gray") => ({ id, tone });

describe("sideSections", () => {
  it("waiting first, then running, then done, each keeping the list's order (newest first)", () => {
    const s = sideSections([row("d1", "green"), row("r1", "blue"), row("w1", "amber"), row("w2", "red"), row("d2", "gray")]);
    expect(s.map((x) => [x.id, x.items.map((i) => i.id)])).toEqual([["waiting", ["w1", "w2"]], ["running", ["r1"]], ["done", ["d1", "d2"]]]);
  });
  it("an empty group is left out", () => {
    expect(sideSections([row("r1", "blue")]).map((x) => x.id)).toEqual(["running"]);
    expect(sideSections([])).toEqual([]);
  });
  it("only the done group folds: its first few show, the rest are counted", () => {
    const done = Array.from({ length: DONE_SHOWN + 4 }, (_, i) => row(`d${i}`, "gray"));
    const waiting = Array.from({ length: DONE_SHOWN + 4 }, (_, i) => row(`w${i}`, "amber"));
    const s = sideSections([...waiting, ...done]);
    expect(s[0]).toMatchObject({ id: "waiting", hidden: 0 });
    expect(s[0]?.items).toHaveLength(DONE_SHOWN + 4);
    expect(s[1]).toMatchObject({ id: "done", hidden: 4 });
    expect(s[1]?.items).toHaveLength(DONE_SHOWN);
  });
  it("all done ones show once the person asked for them", () => {
    const done = Array.from({ length: DONE_SHOWN + 2 }, (_, i) => row(`d${i}`, "green"));
    expect(sideSections(done, { allDone: true })[0]).toMatchObject({ hidden: 0 });
    expect(sideSections(done, { allDone: true })[0]?.items).toHaveLength(DONE_SHOWN + 2);
  });
  it("the open task stays visible even when it is past the folded ones", () => {
    const done = Array.from({ length: DONE_SHOWN + 3 }, (_, i) => row(`d${i}`, "green"));
    const last = `d${DONE_SHOWN + 2}`;
    const s = sideSections(done, { selected: last })[0];
    expect(s?.items.map((x) => x.id)).toContain(last);
    expect(s?.hidden).toBe(2);
  });
});

describe("shortProject", () => {
  it("the repository's own name without its owner", () => {
    expect(shortProject("local/bakery-shop")).toBe("bakery-shop");
    expect(shortProject("acme/api")).toBe("api");
    expect(shortProject("plain")).toBe("plain");
    expect(shortProject("")).toBe("");
  });
});

describe("agoShort", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  const at = (s: number) => new Date(now.getTime() - s * 1000).toISOString();
  it("a compact time that fits beside a title, in the person's language", () => {
    expect(agoShort(at(5), now, "en")).toBe("now");
    expect(agoShort(at(5 * 60), now, "en")).toBe("5m");
    expect(agoShort(at(6 * 3600), now, "en")).toBe("6h");
    expect(agoShort(at(3 * 86400), now, "en")).toBe("3d");
    expect(agoShort(at(6 * 3600), now, "bg")).toBe("6 ч");
    expect(agoShort(at(5 * 60), now, "bg")).toBe("5 мин");
    expect(agoShort(at(5), now, "bg")).toBe("сега");
  });
  it("past a week the date itself", () => {
    expect(agoShort("2026-11-12T10:00:00Z", now, "en")).toBe("12/11");
    expect(agoShort("2026-11-12T10:00:00Z", now, "bg")).toBe("12.11");
  });
  it("a broken time says nothing", () => {
    expect(agoShort("nope", now, "en")).toBe("");
  });
});

describe("rowNote", () => {
  const en = translator("en");
  const bg = translator("bg");
  it("a state that only repeats its group's heading is left out; the project stays", () => {
    expect(rowNote("Waiting for you", "waiting", "bakery-shop", en)).toBe("bakery-shop");
    expect(rowNote("Running", "running", "bakery-shop", en)).toBe("bakery-shop");
    expect(rowNote("Чака теб", "waiting", "bakery-shop", bg)).toBe("bakery-shop");
  });
  it("a conversation waiting for the person says only that it is a conversation", () => {
    expect(rowNote("Conversation, waiting for you", "waiting", "online-shop", en)).toBe("Conversation · online-shop");
    expect(rowNote("Разговор, чака теб", "waiting", "online-shop", bg)).toBe("Разговор · online-shop");
  });
  it("a state that says why keeps its words", () => {
    expect(rowNote("Ready for your review", "waiting", "online-shop", en)).toBe("Ready for your review · online-shop");
    expect(rowNote("Failed", "waiting", "", en)).toBe("Failed");
    expect(rowNote("Running", "done", "x", en)).toBe("Running · x");
  });
});
