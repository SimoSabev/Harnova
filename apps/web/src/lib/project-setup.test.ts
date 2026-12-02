import { describe, expect, it } from "vitest";
import { setupMode } from "./project-setup";

// D-826: what the project card offers when the brief is ready — one approval of all three, or the brief alone
const h = (c: string) => `sha256:${c.repeat(64)}`;
const id = "00000000-0000-4000-8000-000000000001";
const view = { can: true, proposal: { id, yaml: "version: 2", yaml_sha256: h("b"), needs_human: [], warnings: [], blocked: [] }, profile: { id, version: 1, profile_hash: h("c") } };

describe("the project card's approval (D-826)", () => {
  it("an owner with the rules and the profile waiting: one approval of all three", () => {
    expect(setupMode(view)).toBe("all");
  });
  it("not an owner, nothing (or only one) waiting, or rules blocked by hidden characters: the brief alone (the rest on Projects)", () => {
    expect(setupMode({ ...view, profile: null })).toBe("brief");
    expect(setupMode({ ...view, can: false })).toBe("brief");
    expect(setupMode({ ...view, proposal: null, profile: null })).toBe("brief");
    expect(setupMode({ ...view, proposal: { ...view.proposal, blocked: ["AGENTS.md: U+202E"] } })).toBe("brief");
    expect(setupMode(null)).toBe("brief");
  });
});
