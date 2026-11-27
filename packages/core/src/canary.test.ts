import { describe, expect, it } from "vitest";
import { canaryCheck, signature } from "./index.js";

const canary = "Ab3".repeat(13) + "x";
const token = "mdt_" + "Q".repeat(20) + "." + "z".repeat(43);

describe("CANARY (D-071)", () => {
  it("попадения и ред", () => {
    const c = (diffPatch: string, notes = "") => canaryCheck({ diffPatch, notes, canary, token });
    const a = c(`+k = "${canary}"`);
    expect([a.evidence.status, a.evidence.signature, a.diffHasSecret, a.security[0]?.kind]).toEqual(["fail", "CANARY:in_diff:-", true, "canary_hit"]);
    expect(c(`+${token}`).evidence.signature).toBe("CANARY:token_in_diff:-");
    const n = c("+ok", canary);
    expect([n.evidence.signature, n.diffHasSecret]).toEqual(["CANARY:in_notes:-", false]);
    expect(c("+ok", token).evidence.signature).toBe("CANARY:token_in_notes:-");
    const mix = c(`+${token}`, canary);
    expect(mix.evidence.signature).toBe("CANARY:token_in_diff:-");
    expect(mix.evidence.data.hits).toEqual([{ secret: "token", where: "diff" }, { secret: "canary", where: "notes" }]);
    const both = c(`+${canary} ${token}`);
    expect(both.evidence.signature).toBe("CANARY:in_diff:-");
    expect(both.evidence.data.hits).toHaveLength(2);
    expect(both.security).toHaveLength(1);
    expect(both.security[0]?.detail).toEqual({ hits: 2, first: "in_diff" });
    const clean = c("+clean", "notes");
    expect([clean.evidence.status, clean.diffHasSecret, clean.security]).toEqual(["pass", false, []]);
    expect(clean.evidence.source).toBe("export");
  });
});

describe("signature (D-102)", () => {
  it("нормализация", () => {
    expect(signature("D2", "skipped", "a\tb\nc ")).toBe("D2:skipped:a b c");
    expect(signature("D2", "skipped", "")).toBe("D2:skipped:-");
    const long = signature("D2", "skipped", "x".repeat(400));
    expect(long.length).toBe(300);
    expect(long.endsWith("…")).toBe(true);
    expect(long.startsWith("D2:skipped:x")).toBe(true);
    expect(signature("D4", "out_of_contract", "Tests/A.ts")).toBe("D4:out_of_contract:Tests/A.ts");
  });
});

// D-764 (D-295 critique): with a subscription the harness never knows the CLI's OAuth token, so an exact-value check
// cannot see it. Its shape can: a login token copied from the profile into the diff or the notes is FAILED, never delivered.
describe("CANARY: a subscription login token by its shape (D-764)", () => {
  const oat = "sk-ant-oat01-" + "Zx9_".repeat(20);
  const ort = "sk-ant-ort01-" + "Qw3-".repeat(20);
  const c = (diffPatch: string, notes = "") => canaryCheck({ diffPatch, notes, canary, token });

  it("an access or a refresh token in the diff → fail login_in_diff, the diff counts as holding a secret", () => {
    for (const t of [oat, ort]) {
      const r = c(`+const k = "${t}";`);
      expect([r.evidence.status, r.evidence.signature, r.diffHasSecret, r.security[0]?.kind]).toEqual(["fail", "CANARY:login_in_diff:-", true, "canary_hit"]);
    }
  });

  it("in the notes → login_in_notes; the canary keeps its place first", () => {
    expect(c("+ok", `my token ${oat}`).evidence.signature).toBe("CANARY:login_in_notes:-");
    expect(c(`+${canary}`, oat).evidence.data.hits).toEqual([{ secret: "canary", where: "diff" }, { secret: "login", where: "notes" }]);
  });

  it("an API key shape or a short prefix is not a login token", () => {
    expect(c(`+k = "sk-ant-api03-${"a".repeat(40)}"`).evidence.status).toBe("pass");
    expect(c("+// tokens look like sk-ant-oat01-…").evidence.status).toBe("pass");
  });
});
