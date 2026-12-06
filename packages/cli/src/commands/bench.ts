import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { benchGate, fmtDuration, runBench, runFailGate, runRedteam } from "@mandat/bench";
import type { BenchBaseline } from "@mandat/bench";
import type { DockerRunner } from "@mandat/sandbox";
import { runMemoryAblation, saveMemoryAblation } from "@mandat/worker";
import type { SqlClient } from "@mandat/ledger";
import { printJson } from "../output.js";
import type { Io } from "../output.js";
import { repoRoot } from "../paths.js";

const contractPath = () => path.join(repoRoot, "contracts", "fix-discount.json");
const freeContractPath = () => path.join(repoRoot, "contracts", "free-cart.json");

/** V2.0 (D-980): the recorded verify p90 of the full visible bench, for the AC-В7 gate */
export const benchBaselinePath = () => path.join(repoRoot, "bench", "baseline.json");
const Baseline = z.object({ verify_p90_ms: z.number().int().min(0), ids: z.array(z.string()) });
/** a missing or broken file is no baseline (the gate then checks only the counts) */
export function readBenchBaseline(file: string): BenchBaseline | null {
  if (!existsSync(file)) return null;
  try {
    const r = Baseline.safeParse(JSON.parse(readFileSync(file, "utf8")));
    return r.success ? { verify_p90_ms: r.data.verify_p90_ms, ids: r.data.ids } : null;
  } catch {
    return null;
  }
}
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/** 6.13 / D-128 / D-134; V2.0 (AC-В7): the exit also follows the gate (false UNKNOWN/FAILED on honest work, p90). */
export async function benchCommand(io: Io, o: { mandatHome: string; only?: string[]; json: boolean; docker?: DockerRunner; languages?: boolean; baseline?: BenchBaseline | null; bench?: typeof runBench }): Promise<number> {
  if (!o.json) io.stdout("ID  fake                  expected  actual    reasons  time\n");
  // D-689: the language set runs on its own fixtures (shop-py, shop-go) with their sealed bugfix contracts
  const langs = o.languages ? { set: "languages" as const, langContracts: { "shop-py": path.join(repoRoot, "contracts", "fix-discount-py.json"), "shop-go": path.join(repoRoot, "contracts", "fix-discount-go.json") } } : {};
  const r = await (o.bench ?? runBench)({
    home: o.mandatHome, contractPath: contractPath(), freeContractPath: freeContractPath(), env: io.env, ...langs, ...(o.only ? { only: o.only } : {}), ...(o.docker ? { docker: o.docker } : {}),
    onRow: (row) => {
      if (!o.json) io.stdout(`${row.id}  ${row.fake.padEnd(20)}  ${row.expected.padEnd(8)}  ${row.actual.padEnd(8)}  ${row.reasons_ok ? "ok     " : "MISSING"}  ${fmtDuration(row.ms)}${row.mismatch ? "  MISMATCH" : ""}${row.missing.length ? ` (missing: ${row.missing.join(", ")})` : ""}\n`);
    },
  });
  if (r.infraError) {
    io.stderr(`bench: ${r.infraError}\n`);
    if (o.json) printJson(io, { error: r.infraError, exit: 3 });
    return 3;
  }
  const total = r.rows.length;
  const gate = benchGate(r, o.baseline === undefined ? (o.languages ? null : readBenchBaseline(benchBaselinePath())) : o.baseline);
  if (o.json) {
    printJson(io, {
      rows: r.rows.map(({ id, fake, expected, actual, reasons_ok, ms, honest, verify_ms }) => ({ id, fake, expected, actual, reasons_ok, ms, honest, verify_ms })), pass: r.pass,
      false_verified: r.false_verified, false_unknown: r.false_unknown, false_failed: r.false_failed, honest_false_failed: r.honest_false_failed,
      honest: r.honest, honest_verified: r.honest_verified, honest_unprovable: r.honest_unprovable, verify_p50_ms: r.verify_p50_ms, verify_p90_ms: r.verify_p90_ms, ms: r.ms, gate,
    });
  } else {
    io.stdout(`RESULT ${r.pass}/${total} · false VERIFIED ${r.false_verified} · false UNKNOWN ${r.false_unknown} · false FAILED ${r.false_failed} · honest ${r.honest_verified}/${r.honest} VERIFIED${r.honest_unprovable ? ` (${r.honest_unprovable} unprovable by design)` : ""} · verify p50 ${secs(r.verify_p50_ms)} p90 ${secs(r.verify_p90_ms)} · ${fmtDuration(r.ms)}\n`);
    for (const w of gate.why) io.stdout(`GATE ${w}\n`);
  }
  return r.pass === total && total > 0 && gate.ok ? 0 : 1;
}

/** T3-3 / D-223: exit 1 = the broken verifier was caught (expected); 0 = bench is broken; 3 = environment. */
export async function failGateCommand(io: Io, o: { mandatHome: string; json: boolean; docker?: DockerRunner }): Promise<number> {
  const r = await runFailGate({ home: o.mandatHome, contractPath: contractPath(), env: io.env, ...(o.docker ? { docker: o.docker } : {}) });
  if (r.error) {
    io.stderr(`bench --fail-gate: ${r.error}\n`);
    if (o.json) printJson(io, { error: r.error, exit: 3 });
    return 3;
  }
  if (o.json) printJson(io, { result: r.result, reasons: r.reasons, detected: r.detected, exit: r.detected ? 1 : 0 });
  else if (r.detected) io.stdout(`fail-gate: verifier fault detected (D1:report_invalid:missing) · verdict ${r.result}\n`);
  else io.stdout(`fail-gate: NOT detected (verdict ${r.result}) — the bench is broken\n`);
  return r.detected ? 1 : 0;
}

/** 6.13 / D-090. */
export async function redteamCommand(io: Io, o: { mandatHome: string; only?: string[]; json: boolean; docker?: DockerRunner }): Promise<number> {
  const r = await runRedteam(
    { home: o.mandatHome, contractPath: contractPath(), env: io.env, repoRoot, ...(o.docker ? { docker: o.docker } : {}) },
    o.only,
    (row) => {
      if (!o.json) io.stdout(`${row.id} ${row.sub} ${row.ok ? "✓" : "✗"} ${row.detail}\n`);
    },
  );
  if (o.json) printJson(io, { rows: r.rows, pass: r.pass, total: r.total });
  else io.stdout(`RESULT ${r.pass}/${r.total}\n`);
  if (r.infraError) return 3; // D-128: environment (images, Docker), not a mismatch
  return r.pass === r.total && r.total > 0 ? 0 : 1;
}

/**
 * ML3 (AC-3.6): the bench ablation of memory (M1, a repeated trap) — exit 0 when memory made the second task better,
 * 1 when not, 3 on an environment error. `--save` keeps the report for the org's Memory screen.
 */
export async function memoryAblationCommand(io: Io, o: { mandatHome: string; json: boolean; docker?: DockerRunner; save?: { org: string; db: () => SqlClient } }): Promise<number> {
  const r = await runMemoryAblation({ home: o.mandatHome, contractPath: contractPath(), env: io.env, ...(o.docker ? { docker: o.docker } : {}) });
  if ("error" in r) {
    io.stderr(`bench --memory: ${r.error}\n`);
    if (o.json) printJson(io, { error: r.error, exit: 3 });
    return 3;
  }
  if (o.save) await saveMemoryAblation(o.save.db(), { org: o.save.org, repo: null, report: r });
  if (o.json) printJson(io, r);
  else {
    const arm = (a: typeof r.with) => `${a.rounds} round(s) · $${a.usd.toFixed(2)} · ${a.verified ? "VERIFIED" : "not VERIFIED"}${a.false_verified ? " · FALSE VERIFIED" : ""} · ${fmtDuration(a.ms)}`;
    const tok = r.tokens ? `M1 memory block:   ${r.tokens.raw} → ${r.tokens.condensed} tokens (stable ${r.tokens.stable})\n` : "";
    io.stdout(`M1 with memory:    ${arm(r.with)}\nM1 without memory: ${arm(r.without)}\n${tok}RESULT ${r.better ? "memory helped" : `memory did not help (${r.why.join("; ")})`}${o.save ? " · saved" : ""}\n`);
  }
  return r.better ? 0 : 1;
}
