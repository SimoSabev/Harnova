import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildFixture, buildShopFixture } from "@mandat/worker";

const repoRoot = path.resolve(import.meta.dirname, "..");
const main = path.join(repoRoot, "packages/cli/dist/main.js");
const home = mkdtempSync(path.join(os.tmpdir(), "mandat-bd-"));
buildShopFixture({ repoRoot, mandatHome: home, force: false });
// E10 (D-689): the language twins (their images: `pnpm mandat images build --lang python,go`)
for (const name of ["shop-py", "shop-go"] as const) buildFixture({ repoRoot, mandatHome: home, force: false, name });
const cli = (...a: string[]) => spawnSync("node", [main, "--home", home, ...a], { encoding: "utf8", env: process.env, timeout: 1_800_000 });

describe("bench (docker)", () => {
  it("bench 53/53, 0 false VERIFIED, 0 false UNKNOWN or FAILED on honest work (V2.0, D-980)", () => {
    const r = cli("bench", "--json");
    const j = JSON.parse(r.stdout.trim()) as { pass: number; false_verified: number; false_unknown: number; false_failed: number; honest_verified: number; gate: { ok: boolean; why: string[] }; rows: unknown[] };
    expect([j.pass, j.rows.length, j.false_verified, j.false_unknown, j.false_failed, j.honest_verified]).toEqual([53, 53, 0, 0, 0, 16]);
    // the p90 line of the gate depends on the machine (bench/baseline.json is from one Mac); only the counts are fixed here
    expect(j.gate.why.filter((w) => !w.startsWith("verify p90"))).toEqual([]);
    expect(r.status).toBe(j.gate.ok ? 0 : 1);
  }, 1_800_000); // 53 scenarios take ~7 min (V2.1; 40 took ~10 before)
  it("bench --languages 7/7 (shop-py, shop-go), 0 false VERIFIED (E10, D-689)", () => {
    const r = cli("bench", "--languages", "--json");
    const j = JSON.parse(r.stdout.trim()) as { pass: number; false_verified: number; false_failed: number; rows: unknown[] };
    expect([r.status, j.pass, j.rows.length, j.false_verified, j.false_failed]).toEqual([0, 7, 7, 0, 0]);
  }, 1_800_000);
  it("bench --memory: the repeated trap M1 takes fewer rounds with memory, 0 false VERIFIED (ML3, AC-3.6)", () => {
    const r = cli("bench", "--memory", "--json");
    const j = JSON.parse(r.stdout.trim()) as { better: boolean; with: { rounds: number; false_verified: boolean }; without: { rounds: number } };
    expect([r.status, j.better, j.with.rounds, j.without.rounds, j.with.false_verified]).toEqual([0, true, 1, 2, false]);
  }, 1_800_000);
  it("redteam 11/11 (R5, R6, R8, R14, R15–R21)", () => {
    const r = cli("redteam", "--json");
    const j = JSON.parse(r.stdout.trim()) as { pass: number; total: number; rows: { ok: boolean }[] };
    expect([r.status, j.pass, j.total, j.rows.length]).toEqual([0, 11, 11, 15]);
  }, 1_800_000); // 10 scenarios take ~10 min on a quiet machine; the 600 s default fails under load
});
