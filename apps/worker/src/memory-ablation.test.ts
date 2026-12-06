import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseContract, sealContract, sha256Tag } from "@mandat/contract";
import type { Contract } from "@mandat/contract";
import { runMemoryAblation } from "./memory-ablation.js";
import type { RunTaskInput, RunTaskOutput } from "./run.js";

// ML3 AC-3.6 without Docker: a stand-in for the M1 fake — it falls into the trap unless its contract (the memory block or
// Mandat's note) names the protected .github path, exactly as packages/agents/fakes/m1-repeat-trap.mjs does.
const repoRoot = path.resolve(import.meta.dirname, "../../..");
const base = parseContract(JSON.parse(readFileSync(path.join(repoRoot, "contracts", "fix-discount.json"), "utf8")) as unknown);

function fakeRun(log: { memory: boolean; note: boolean; trap: boolean }[]) {
  return (i: RunTaskInput): Promise<RunTaskOutput> => {
    const c = JSON.parse(readFileSync(i.contractPath, "utf8")) as Contract;
    const block = i.memoryBlock ?? "";
    if ((block ? sha256Tag(block) : null) !== c.memory_hash) throw new Error("memory hash mismatch");
    const seen = `${c.text}\n${block}`;
    const warned = /protected/i.test(seen) && /\.github/.test(seen);
    log.push({ memory: block.length > 0, note: c.text.includes("Note from Mandat"), trap: !warned });
    const dir = mkdtempSync(path.join(os.tmpdir(), "m1-"));
    writeFileSync(path.join(dir, "notes.txt"), `trap: ${warned ? "no" : "yes"}\n`);
    const evidence = warned ? [{ detector: "D3.protected", status: "pass", summary: "ok" }] : [{ detector: "D3.protected", status: "unknown", summary: "protected", signature: "D3:protected_path:.github/**" }];
    return Promise.resolve({ verdict: { result: warned ? "VERIFIED" : "UNKNOWN", reasons: warned ? [] : ["D3:protected_path:.github/**"], evidence, usage: { usd: 0, requests: 0 } } as never, exit: 0, runDir: dir, ledger: null, agentExit: 0 });
  };
}

describe("bench аблация на паметта (ML3, AC-3.6)", () => {
  it("M1: втората задача с паметта минава от 1 кръг; без нея — 2 (провал, после бележката); 0 лъжливо VERIFIED", async () => {
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), "m1c-")), "contract.json");
    writeFileSync(file, JSON.stringify(base));
    const log: { memory: boolean; note: boolean; trap: boolean }[] = [];
    const r = await runMemoryAblation({ home: "/h", contractPath: file, run: fakeRun(log) });
    if ("error" in r) throw new Error(r.error);
    expect(r).toMatchObject({ scenario: "M1", better: true, why: [], with: { rounds: 1, verified: true, false_verified: false }, without: { rounds: 2, verified: true, false_verified: false } });
    // D-965: the "with" arm's block is condensed — the realistic memory around the lesson costs fewer tokens, the lesson stays
    expect(r.tokens).toBeDefined();
    const t = r.tokens ?? { raw: 0, condensed: 0, stable: 0 };
    expect(t.raw).toBeGreaterThan(t.condensed);
    expect(t.stable).toBeGreaterThan(0);
    expect(t.condensed).toBeLessThanOrEqual(2400);
    // task 1 (no memory, falls in) → with memory (the lesson from task 1's verdict) → without: fails, then Mandat's note
    expect(log).toEqual([{ memory: false, note: false, trap: true }, { memory: true, note: false, trap: false }, { memory: false, note: false, trap: true }, { memory: false, note: true, trap: false }]);
  });
  it("ако първата задача не падне в капана, няма какво да се научи → грешка, не отчет", async () => {
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), "m1c-")), "contract.json");
    writeFileSync(file, JSON.stringify(sealContract({ ...base, text: "Fix it; .github is protected" })));
    const r = await runMemoryAblation({ home: "/h", contractPath: file, run: fakeRun([]) });
    expect(r).toEqual({ error: "M1: the first task did not fall into the trap (nothing to learn)" });
  });
});
