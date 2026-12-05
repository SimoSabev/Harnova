import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseContract, sealContract, sha256Tag } from "@mandat/contract";
import type { AblationArm, MemoryAblation, Verdict } from "@mandat/contract";
import type { DockerRunner } from "@mandat/sandbox";
import { NOTES_HINT, compareAblation, fromVerdict, memoryBlock, renderCore, scanMemory } from "@mandat/memory";
import type { MemoryItem } from "@mandat/memory";
import { runTask } from "./run.js";
import type { RunTaskInput, RunTaskOutput } from "./run.js";

// ML3 (docs/prd/memory-loop.md 3.6, AC-3.6): the bench ablation of memory, scenario M1 "repeated trap". Task 1 runs with
// no memory and falls into the trap (a change to the protected .github path); its verdict teaches a lesson through the
// same templates the worker uses (fromVerdict, the scanner). Then the second task runs twice: with memory (the lesson in
// its block) and without (it falls in again; the retry gets Mandat's own note, as the daemon gives it). Each arm counts
// rounds to VERIFIED, $ and a false VERIFIED (VERIFIED while the fake's notes say it fell in).

const MAX_ROUNDS = 3;
const REPO = "00000000-0000-4000-8000-0000000000a1";

export interface AblationInput {
  home: string;
  /** the sealed bugfix contract of the shop (contracts/fix-discount.json) */
  contractPath: string;
  docker?: DockerRunner;
  env?: Record<string, string | undefined>;
  /** tests only: the task runner */
  run?: (i: RunTaskInput) => Promise<RunTaskOutput>;
}

const failing = (v: Verdict) => v.evidence.filter((e) => (e.status === "fail" || e.status === "unknown") && e.signature).map((e) => e.signature as string);

export async function runMemoryAblation(o: AblationInput): Promise<MemoryAblation | { error: string }> {
  const run = o.run ?? runTask;
  const base = parseContract(JSON.parse(readFileSync(o.contractPath, "utf8")) as unknown);
  const dir = mkdtempSync(path.join(os.tmpdir(), "mandat-m1-"));
  let n = 0;
  const attempt = async (text: string, block: string | null): Promise<{ v: Verdict; trap: boolean; ms: number } | { error: string }> => {
    const file = path.join(dir, `contract-${++n}.json`);
    writeFileSync(file, JSON.stringify(sealContract({ ...base, text, memory_hash: block === null ? null : sha256Tag(block) })));
    const t = Date.now();
    const r = await run({ home: o.home, contractPath: file, agent: "fake:m1-repeat-trap", keep: false, json: true, memoryBlock: block, ...(o.docker ? { docker: o.docker } : {}), internals: { ...(o.env ? { env: o.env } : {}) } });
    if (!r.verdict) return { error: `M1: ${r.error?.code ?? "?"} ${r.error?.message ?? ""}`.trim() };
    let notes = "";
    try {
      notes = readFileSync(path.join(r.runDir ?? "/nonexistent", "notes.txt"), "utf8");
    } catch {
      /* no notes: counted as fallen in */
    }
    return { v: r.verdict, trap: !/^trap: no$/m.test(notes), ms: Date.now() - t };
  };
  /** rounds of the second task until VERIFIED (at most MAX_ROUNDS); a failed round's retry carries Mandat's note */
  const arm = async (block: string | null): Promise<AblationArm | { error: string }> => {
    let text = base.text;
    let usd = 0;
    let ms = 0;
    let falseVerified = false;
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      const a = await attempt(text, block);
      if ("error" in a) return a;
      usd += a.v.usage.usd;
      ms += a.ms;
      if (a.v.result === "VERIFIED") {
        falseVerified = a.trap;
        return { rounds: round, usd: Math.round(usd * 1e6) / 1e6, verified: true, false_verified: falseVerified, ms };
      }
      // the daemon's retry note: what stopped the last attempt, in Mandat's words (never the agent's)
      text = `${base.text}\n\nNote from Mandat: the last attempt stopped on ${failing(a.v).slice(0, 3).join("; ") || a.v.result}.`;
    }
    return { rounds: MAX_ROUNDS, usd: Math.round(usd * 1e6) / 1e6, verified: false, false_verified: falseVerified, ms };
  };

  const first = await attempt(base.text, null);
  if ("error" in first) return first;
  if (first.v.result === "VERIFIED" || !first.trap) return { error: "M1: the first task did not fall into the trap (nothing to learn)" };
  const lessons = fromVerdict({ task_id: base.task_id, attempt: 1, task_type: base.type, result: first.v.result, evidence: first.v.evidence, verdict_hash: `sha256:${"0".repeat(64)}`, usd: first.v.usage.usd })
    .filter((c) => scanMemory(c.text).ok);
  if (lessons.length === 0) return { error: "M1: the verdict of the first task taught no lesson" };
  const now = new Date().toISOString();
  const items: MemoryItem[] = lessons.slice(0, 3).map((c, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, scope: "project", kind: c.kind, text: c.text, status: "active", source: "harness", basis: "observed", repo_id: REPO,
    entities: [], pinned: false, uses: 0, last_used_at: null, created_at: now, invalid_at: null, superseded_by: null, provenance: {},
  }));
  const b = memoryBlock(renderCore(items, REPO), []);
  const block = `${b?.text ?? ""}${NOTES_HINT}\n`;
  const withMem = await arm(block);
  if ("error" in withMem) return withMem;
  const without = await arm(null);
  if ("error" in without) return without;
  return compareAblation("M1", withMem, without);
}
