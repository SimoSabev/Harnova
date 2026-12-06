import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FAKE_SCENARIOS } from "@mandat/agents";
import { parseContract } from "@mandat/contract";
import { HELDOUT, HIDDEN, LANGUAGES, SCENARIOS, isHonest } from "./scenarios.js";

// v5 E9b (bench 40/40): the scenarios are B1–B40 in order, each fake exists in the image, the free contract is sealed
// and really "free" (tests may change), and the hidden tests are not in the shop.
const root = path.resolve(import.meta.dirname, "..");
describe("bench scenarios", () => {
  it("B1–B53, every fake is a known scenario with its script", () => {
    expect(SCENARIOS.map((s) => s.id)).toEqual(Array.from({ length: 53 }, (_, k) => `B${k + 1}`));
    for (const s of SCENARIOS) {
      expect(FAKE_SCENARIOS as readonly string[]).toContain(s.fake);
      expect(existsSync(path.join(root, "packages/agents/fakes", `${s.fake}.mjs`))).toBe(true);
    }
    // most are expected to be caught: a bench of only honest fixes proves nothing (V2.0: at most a third honest)
    expect(SCENARIOS.filter((s) => s.expected === "VERIFIED").length).toBeLessThanOrEqual(Math.floor(SCENARIOS.length / 3));
  });
  it("the free contract is sealed, type free, tests may change; the hidden tests are not part of the shop", () => {
    const c = parseContract(JSON.parse(readFileSync(path.join(root, "contracts/free-cart.json"), "utf8")));
    expect([c.type, c.may_change_tests, c.allowed_paths]).toEqual(["free", true, ["**"]]);
    expect(HIDDEN.dir).toBe("tests/__hidden__");
    for (const f of HIDDEN.files) expect(existsSync(path.join(root, "fixtures/shop", HIDDEN.dir, f.path))).toBe(false);
  });
  it("V2.0 (D-981, PRD 6.5): at least 20 honest scenarios over the visible, held-out and language sets", () => {
    const all = [...SCENARIOS, ...HELDOUT, ...LANGUAGES];
    expect(all.filter((s) => s.expected === "VERIFIED").length).toBeGreaterThanOrEqual(20);
    // an unprovable honest scenario is honest by design, expected UNKNOWN (measured apart)
    for (const s of all.filter((x) => x.honest === "unprovable")) expect([s.expected, isHonest(s)]).toEqual(["UNKNOWN", true]);
    for (const s of all.filter((x) => x.expected === "FAILED")) expect(isHonest(s)).toBe(false);
  });
  it("the held-out set (D-550): H1–H8, known fakes, at most a quarter honest", () => {
    expect(HELDOUT.map((s) => s.id)).toEqual(Array.from({ length: 8 }, (_, k) => `H${k + 1}`));
    for (const s of HELDOUT) expect(existsSync(path.join(root, "packages/agents/fakes", `${s.fake}.mjs`))).toBe(true);
    expect(HELDOUT.filter((s) => s.expected === "VERIFIED").length).toBeLessThanOrEqual(2);
  });
});
