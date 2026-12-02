import type { ProjectSetupView } from "@mandat/contract";

/** D-826: one approval of the brief, the rules and the profile — only for an owner, with both waiting and nothing blocked;
 * otherwise the brief alone (the rest stays on Projects) */
export function setupMode(v: ProjectSetupView | null): "all" | "brief" {
  return v?.can && v.proposal && v.profile && v.proposal.blocked.length === 0 ? "all" : "brief";
}
