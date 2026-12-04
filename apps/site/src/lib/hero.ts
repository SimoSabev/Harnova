import type { LedgerKind } from "@mandat/contract";
import type { Key } from "../i18n/t";

// D-905: the scroll story of the home page — one task of the demo project (fixtures/shop) along the path of Harnova. The
// text is catalog keys; the facts on the stage are the code's (hero.test.ts checks them against the repository).
export type HeroStepId = "task" | "sandbox" | "checks" | "verdict" | "ledger";

export const HERO_STEPS: readonly { id: HeroStepId; title: Key; body: Key }[] = [
  { id: "task", title: "hero.task.title", body: "hero.task.body" },
  { id: "sandbox", title: "hero.sandbox.title", body: "hero.sandbox.body" },
  { id: "checks", title: "hero.checks.title", body: "hero.checks.body" },
  { id: "verdict", title: "hero.verdict.title", body: "hero.verdict.body" },
  { id: "ledger", title: "hero.ledger.title", body: "hero.ledger.body" },
];

/** The checks the stage shows; the full list (D1–D12 and the export checks) is on /docs/verdicts. */
export const HERO_CHECKS: readonly { id: "D1" | "D2" | "D3" | "D4"; label: Key }[] = [
  { id: "D1", label: "hero.check.D1" },
  { id: "D2", label: "hero.check.D2" },
  { id: "D3", label: "hero.check.D3" },
  { id: "D4", label: "hero.check.D4" },
];

/** Sandbox limits shown on the stage, each one a flag of SANDBOX_HARDENING (packages/sandbox/src/hardening.ts). */
export const HERO_SANDBOX: readonly { flag: string; label: Key }[] = [
  { flag: "--cap-drop=ALL", label: "hero.box.caps" },
  { flag: "--read-only", label: "hero.box.readonly" },
  { flag: "--memory=2g", label: "hero.box.memory" },
  { flag: "--cpus=2", label: "hero.box.cpus" },
  { flag: "--pids-limit=512", label: "hero.box.pids" },
];

/** The ledger lines of one approved task, in order (LedgerKind of the contract). */
export const HERO_LEDGER: readonly LedgerKind[] = ["task_created", "verdict", "gated", "approval", "delivered"];

/** The demo contract (contracts/fix-discount.json): what may change, what must pass, a few of the protected paths. */
export const HERO_CONTRACT = {
  allowed: ["src/**"],
  mustPass: ["tests/cart.spec.ts > cart > applies 10% over 50"],
  mayChangeTests: false,
  protectedSample: [".github/**", "vitest.config.*", "tsconfig*.json"],
} as const;

/** The tests of the demo project: run A and run B both pass all of them. */
export const HERO_TESTS = 20;
