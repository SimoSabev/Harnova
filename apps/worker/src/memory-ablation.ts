import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MemoryAblation as MemoryAblationSchema, parseContract, sealContract, sha256Tag } from "@mandat/contract";
import type { AblationArm, MemoryAblation, Verdict } from "@mandat/contract";
import type { DockerRunner } from "@mandat/sandbox";
import { NOTES_HINT, compareAblation, entitiesOf, fromVerdict, memoryBlock, renderCore, scanMemory, searchMemory } from "@mandat/memory";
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

/**
 * D-965: the memory a real shop project has around the lesson — what the person said, what earlier tasks taught (some of
 * it twice in other words, as repeated learning leaves it), a couple of trials. The "with" arm's block is condensed from
 * all of it; the report carries the tokens before and after. None of it names the protected path except the restated
 * lesson, so the arm still stands or falls on the lesson itself.
 */
export const M1_MEMORY: readonly { scope: "user" | "project"; kind: MemoryItem["kind"]; text: string; status?: "trial" }[] = [
  { scope: "user", kind: "preference", text: "Answer in Bulgarian; code, commits and identifiers in English." },
  { scope: "user", kind: "preference", text: "Prefer small commits, one logical change each." },
  { scope: "user", kind: "preference", text: "Prefer small commits: one logical change each!" },
  { scope: "user", kind: "preference", text: "Do not add new dependencies without asking first." },
  { scope: "project", kind: "convention", text: "Money in the shop is always integer cents, never floating point euros." },
  { scope: "project", kind: "convention", text: "Money in the shop is always integer cents; never floating point euros." },
  { scope: "project", kind: "convention", text: "Tests sit next to the code as *.test.ts and use vitest." },
  { scope: "project", kind: "command", text: "Run the tests with npm test; the suite takes under ten seconds." },
  { scope: "project", kind: "command", text: "Run the tests with npm test, the suite takes under ten seconds." },
  { scope: "project", kind: "fact", text: "The cart subtotal is the sum of line prices times quantities, in cents." },
  { scope: "project", kind: "fact", text: "Discount rules live in the cart module; the threshold is compared with the subtotal in cents." },
  { scope: "project", kind: "fact", text: "The cart discount threshold is compared against the subtotal in cents, inside the cart module." },
  { scope: "project", kind: "fact", text: "Rounding of a percentage discount goes down to a whole cent." },
  { scope: "project", kind: "pitfall", text: "A discount applied twice to the same cart was a past bug; keep the discount idempotent." },
  { scope: "project", kind: "fact", text: "The cart discount is 10% when the subtotal is over 50 EUR.", status: "trial" },
  { scope: "project", kind: "fact", text: "Rounding of a percentage discount goes down to a whole cent!", status: "trial" },
];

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
  // D-965: the realistic memory around the lesson, condensed the way the worker condenses it (memoryBlock)
  const around: MemoryItem[] = M1_MEMORY.map((m, i) => ({
    id: `00000000-0000-4000-8000-${String(100 + i).padStart(12, "0")}`, scope: m.scope, kind: m.kind, text: m.text, status: m.status ?? "active", source: m.status ? "harness" : "human", basis: null,
    repo_id: m.scope === "project" ? REPO : null, entities: entitiesOf(m.text), pinned: false, uses: 0, last_used_at: null, created_at: now, invalid_at: null, superseded_by: null, provenance: {},
  }));
  const all = [...items, ...around];
  const recall = searchMemory(all, base.text, { repoId: REPO }).map((h) => h.item);
  const trials = searchMemory(all, base.text, { repoId: REPO, status: "trial" }).map((h) => h.item);
  const b = memoryBlock(renderCore(all, REPO), recall, trials);
  if (b === null || !b.text.includes(lessons[0]?.text ?? "\u0000")) return { error: "M1: condensation left the lesson out of the block" };
  const block = `${b.text}${NOTES_HINT}\n`;
  const withMem = await arm(block);
  if ("error" in withMem) return withMem;
  const without = await arm(null);
  if ("error" in without) return without;
  return MemoryAblationSchema.parse({ ...compareAblation("M1", withMem, without), tokens: { raw: b.raw_tokens, condensed: b.tokens, stable: b.stable.tokens } });
}
