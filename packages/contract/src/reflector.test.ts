import { describe, expect, it } from "vitest";
import { ReflectorInput, ReflectorOutput } from "./index.js";

// ML5 (docs/prd/memory-loop.md, AC-5.2): the reflector writes only ADD / UPDATE / DOWNVOTE deltas; anything else is refused.
const ID = "11111111-1111-4111-8111-111111111111";

describe("рефлектор: схеми (ML5)", () => {
  it("AC-5.2: само ADD / UPDATE / DOWNVOTE с доказателства", () => {
    const ok = { deltas: [
      { op: "ADD", kind: "pitfall", text: "Changes here broke tests/cart.spec.ts; run it before finishing.", evidence: ["e0"] },
      { op: "UPDATE", id: ID, text: "Run pnpm test:unit, not pnpm test.", evidence: ["e1"] },
      { op: "DOWNVOTE", id: ID, evidence: ["e0"] },
    ] };
    expect(ReflectorOutput.parse(ok).deltas).toHaveLength(3);
  });

  it("AC-5.2: друга операция, липсващо доказателство, чуждо поле или повече от 3 делти → отказ", () => {
    const bad: unknown[] = [
      { deltas: [{ op: "DELETE", id: ID, evidence: ["e0"] }] },
      { deltas: [{ op: "ADD", kind: "pitfall", text: "no evidence here at all", evidence: [] }] },
      { deltas: [{ op: "ADD", kind: "pitfall", text: "x is a pitfall here", evidence: ["e0"], status: "active" }] },
      { deltas: [{ op: "UPDATE", id: "not-a-uuid", text: "new text here", evidence: ["e0"] }] },
      { deltas: [{ op: "ADD", kind: "episode", text: "an episode is the harness's own", evidence: ["e0"] }] },
      { deltas: [], note: "free text" },
      { deltas: Array.from({ length: 4 }, () => ({ op: "DOWNVOTE", id: ID, evidence: ["e0"] })) },
    ];
    for (const b of bad) expect(ReflectorOutput.safeParse(b).success).toBe(false);
  });

  it("входът има само полета на харнеса: чуждо поле (файл, уеб) не минава", () => {
    const input = { task_type: "bugfix", attempt: 1, result: "FAILED", evidence: [{ id: "e0", detector: "D1.base_tests", status: "fail", signature: "D1:regression:x" }], agent_lines: [], diff: { files: 1, added: 2, removed: 0 }, memories: [] };
    expect(ReflectorInput.parse(input)).toEqual(input);
    expect(ReflectorInput.safeParse({ ...input, files: { "src/a.ts": "secret" } }).success).toBe(false);
    expect(ReflectorInput.safeParse({ ...input, web: "page" }).success).toBe(false);
  });
});
