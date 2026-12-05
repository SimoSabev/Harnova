import { MemoryAblation } from "@mandat/contract";
import type { AblationArm } from "@mandat/contract";

// ML3 (docs/prd/memory-loop.md 3.6, AC-3.6): the system-level test of memory. Active memories are never hidden from real
// tasks for measurement; their test is on the bench: the same pair of tasks with a repeated trap, with memory and without.

/**
 * With memory is better when the second task needs fewer rounds, does not cost more (strictly less when anything was
 * spent; a fake agent spends nothing), is VERIFIED at least as often and is never falsely VERIFIED.
 */
export function compareAblation(scenario: string, withMem: AblationArm, without: AblationArm): MemoryAblation {
  const why: string[] = [];
  if (withMem.rounds >= without.rounds) why.push(`rounds ${withMem.rounds} ≥ ${without.rounds}`);
  const spent = withMem.usd > 0 || without.usd > 0;
  if (spent ? withMem.usd >= without.usd : withMem.usd > without.usd) why.push(`usd ${withMem.usd.toFixed(2)} ≥ ${without.usd.toFixed(2)}`);
  if (Number(withMem.verified) < Number(without.verified)) why.push("VERIFIED lower with memory");
  if (withMem.false_verified) why.push("false VERIFIED with memory");
  return MemoryAblation.parse({ scenario, with: withMem, without, better: why.length === 0, why });
}
