import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LedgerKind } from "@mandat/contract";
import { en } from "../i18n/en";
import { HERO_CHECKS, HERO_CONTRACT, HERO_LEDGER, HERO_SANDBOX, HERO_STEPS, HERO_TESTS } from "./hero";

// D-905: the scroll story of the home page — one task along the path of Harnova. Every fact on the stage comes from the
// code, and these tests keep it that way: the sandbox limits are the hardening flags, the ledger lines are real ledger
// kinds, the test counts are the demo project's.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (rel: string) => readFileSync(path.join(repo, rel), "utf8");

describe("hero story (D-905)", () => {
  it("five steps in the order a task takes", () => {
    expect(HERO_STEPS.map((s) => s.id)).toEqual(["task", "sandbox", "checks", "verdict", "ledger"]);
    for (const s of HERO_STEPS) {
      expect(en[s.title], s.id).toBeTruthy();
      expect(en[s.body], s.id).toBeTruthy();
    }
  });

  it("the checks on the stage are D1 to D4, each with its line", () => {
    expect(HERO_CHECKS.map((c) => c.id)).toEqual(["D1", "D2", "D3", "D4"]);
    for (const c of HERO_CHECKS) expect(en[c.label], c.id).toBeTruthy();
  });

  it("the sandbox limits are the hardening flags of packages/sandbox", () => {
    const hardening = read("packages/sandbox/src/hardening.ts");
    for (const f of HERO_SANDBOX) expect(hardening, f.flag).toContain(`"${f.flag}"`);
  });

  it("the ledger lines are real ledger kinds", () => {
    for (const kind of HERO_LEDGER) expect(LedgerKind.options, kind).toContain(kind);
  });

  it("the contract on the stage is the demo contract (contracts/fix-discount.json)", () => {
    const c = JSON.parse(read("contracts/fix-discount.json")) as { text: string; allowed_paths: string[]; must_pass: string[]; may_change_tests: boolean; repo_config: { protected_paths: string[] } };
    expect(en["hero.stage.taskText"]).toBe(c.text);
    expect(HERO_CONTRACT.allowed).toEqual(c.allowed_paths);
    expect(HERO_CONTRACT.mustPass).toEqual(c.must_pass);
    expect(HERO_CONTRACT.mayChangeTests).toBe(c.may_change_tests);
    for (const p of HERO_CONTRACT.protectedSample) expect(c.repo_config.protected_paths).toContain(p);
  });

  it("the test counts are the demo project's tests (fixtures/shop)", () => {
    const count = ["fixtures/shop/tests/cart.spec.ts", "fixtures/shop/tests/money.spec.ts"].map((f) => (read(f).match(/\bit\(/g) ?? []).length).reduce((a, b) => a + b, 0);
    expect(HERO_TESTS).toBe(count);
  });
});
