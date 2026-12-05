import { describe, expect, it } from "vitest";
import type { MemoryAblation, MemoryItem } from "@mandat/contract";
import { REFLECTOR_SCENARIO, parseReflection, reflectionCandidates, reflectorEnabled, reflectorInput } from "./reflector.js";
import type { AttemptFacts } from "./learn.js";

// ML5 (docs/prd/memory-loop.md 3.2 Д): a model reflector behind a bench gate. It sees only the harness's data and
// writes deltas that code applies; its lessons go through the same screen as any other and become trials.
const OLD = "11111111-1111-4111-8111-111111111111";
const facts: AttemptFacts = {
  task_id: "t_ref_1", attempt: 1, task_type: "bugfix", result: "FAILED", verdict_hash: `sha256:${"a".repeat(64)}`, usd: 0.4,
  evidence: [{ detector: "D1.base_tests", status: "fail", signature: "D1:regression:tests/cart.spec.ts > totals" }, { detector: "D3.protected", status: "pass" }],
};
const mem = { id: OLD, kind: "command", text: "Run the tests with pnpm test." } as unknown as MemoryItem;

describe("рефлекторът (ML5)", () => {
  it("AC-5.1: входът е само присъда, доказателства, ред на агента и статистика на diff-а — нищо от файл или уеб", () => {
    const src = { facts, agentLines: ["MEMORY: tests need the DB seed"], diff: { files: 2, added: 10, removed: 3 }, memories: [mem],
      files: { "src/cart.ts": "export const SECRET_FILE_BODY = 1" }, web: "<html>WEB_PAGE</html>" };
    const input = reflectorInput(src);
    expect(Object.keys(input).sort()).toEqual(["agent_lines", "attempt", "diff", "evidence", "memories", "result", "task_type"]);
    const json = JSON.stringify(input);
    expect(json).not.toContain("SECRET_FILE_BODY");
    expect(json).not.toContain("WEB_PAGE");
    expect(input.evidence[0]).toEqual({ id: "e0", detector: "D1.base_tests", status: "fail", signature: "D1:regression:tests/cart.spec.ts > totals" });
    expect(input.memories).toEqual([{ id: OLD, kind: "command", text: "Run the tests with pnpm test." }]);
  });

  it("AC-5.2: изход извън схемата, непознат id или непознато доказателство → отказ", () => {
    const input = reflectorInput({ facts, agentLines: [], diff: { files: 1, added: 1, removed: 0 }, memories: [mem] });
    expect(parseReflection("not json", input)).toEqual({ ok: false, reason: "schema" });
    expect(parseReflection({ deltas: [{ op: "REWRITE_ALL" }] }, input)).toEqual({ ok: false, reason: "schema" });
    expect(parseReflection({ deltas: [{ op: "DOWNVOTE", id: "22222222-2222-4222-8222-222222222222", evidence: ["e0"] }] }, input)).toEqual({ ok: false, reason: "unknown_id" });
    expect(parseReflection({ deltas: [{ op: "ADD", kind: "pitfall", text: "Cart totals are fragile here.", evidence: ["e9"] }] }, input)).toEqual({ ok: false, reason: "unknown_evidence" });
    const ok = parseReflection(JSON.stringify({ deltas: [{ op: "DOWNVOTE", id: OLD, evidence: ["e0"] }] }), input);
    expect(ok).toMatchObject({ ok: true, deltas: [{ op: "DOWNVOTE", id: OLD }] });
  });

  it("AC-5.3: ADD и UPDATE стават кандидати (from reflector) с подписите на доказателствата; провал не доказва команда", () => {
    const input = reflectorInput({ facts, agentLines: [], diff: { files: 1, added: 1, removed: 0 }, memories: [mem] });
    const p = parseReflection({ deltas: [
      { op: "ADD", kind: "pitfall", text: "Cart totals break when rounding changes; run tests/cart.spec.ts.", evidence: ["e0"] },
      { op: "UPDATE", id: OLD, text: "Run pnpm test:unit here, not pnpm test.", evidence: ["e0"] },
      { op: "DOWNVOTE", id: OLD, evidence: ["e0"] },
    ] }, input);
    if (!p.ok) throw new Error(p.reason);
    const r = reflectionCandidates(p.deltas, input);
    expect(r.candidates).toEqual([{ text: "Cart totals break when rounding changes; run tests/cart.spec.ts.", kind: "pitfall", from: "reflector", evidence: ["D1:regression:tests/cart.spec.ts > totals"] }]);
    // a failed attempt proves no command: the UPDATE of a command is refused like an agent's line
    expect(r.refused).toEqual([{ text: "Run pnpm test:unit here, not pnpm test.", reason: "failed_command" }]);
    expect(r.downvotes).toEqual([{ id: OLD, evidence: ["D1:regression:tests/cart.spec.ts > totals"] }]);
    const won = reflectionCandidates(p.deltas, { ...input, result: "VERIFIED" });
    expect(won.candidates.map((c) => [c.kind, c.updates ?? null])).toEqual([["pitfall", null], ["command", OLD]]);
  });

  it("AC-5.4: включен само след записан bench отчет на рефлектора, който е по-добър", () => {
    const arm = { rounds: 1, usd: 0.2, verified: true, false_verified: false, ms: 10 };
    const r = (o: Partial<MemoryAblation>): MemoryAblation => ({ scenario: REFLECTOR_SCENARIO, with: arm, without: { ...arm, rounds: 2 }, better: true, why: [], ...o });
    expect(reflectorEnabled(null)).toBe(false);
    expect(reflectorEnabled(r({ better: false }))).toBe(false);
    expect(reflectorEnabled(r({ scenario: "M1" }))).toBe(false);
    expect(reflectorEnabled(r({ with: { ...arm, false_verified: true } }))).toBe(false);
    expect(reflectorEnabled(r({}))).toBe(true);
  });
});
