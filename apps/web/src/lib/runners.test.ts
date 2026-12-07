import { describe, expect, it } from "vitest";
import { MACHINE_NAME_PATTERN } from "./runners";

// D-1029: browsers compile an input's `pattern` with the v flag, where a bare "-" in a class is a syntax error and the
// check silently does nothing (seen in the console on 7.12.2026).
describe("the computer name's input pattern", () => {
  const re = new RegExp(`^(?:${MACHINE_NAME_PATTERN})$`, "v");
  it("compiles under the v flag, as the browser does", () => {
    expect(re).toBeInstanceOf(RegExp);
  });
  it("accepts what the contract accepts and refuses the rest", () => {
    for (const ok of ["simo-mac", "a", "build_box.2"]) expect(re.test(ok), ok).toBe(true);
    for (const bad of ["-mac", "has space", "x".repeat(41), "ä"]) expect(re.test(bad), bad).toBe(false);
  });
});
