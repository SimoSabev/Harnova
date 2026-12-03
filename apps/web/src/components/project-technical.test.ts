import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ProjectTechnical } from "./project-technical";
import type { T } from "../i18n/t";
import type { HarnessView } from "../lib/server/harness";

// D-878: the project's own page says where the rules proposal stands inside "Technical details" (the old projects page
// said it in the project's header, which the new page does not have); /harness?repo=<id> keeps its header and passes nothing.
// The panels under "Advanced" are client components of their own; not what this test is about
vi.mock("./hidden-tests-panel", () => ({ HiddenTestsPanel: () => null }));
const t = Object.assign((k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k), { lang: "en", n: (k: string) => k }) as unknown as T;
type Repo = HarnessView["repos"][number];
const repo = (status: string | null): Repo => ({
  id: "00000000-0000-4000-8000-000000000001", full_name: "simo/shop", config_version: 0, config_hash: null, harness_stale: false, pending_scan: false,
  proposal: status === null ? null : { id: "00000000-0000-4000-8000-000000000002", status, yaml: "version: 1\n", field_sources: { "runtime.install": "lockfile" }, blocked: [], needs_human: [], warnings: [], risk_cap: null, pr_number: null, version: null },
});
const render = (r: Repo, showStatus?: boolean) =>
  renderToStaticMarkup(createElement(ProjectTechnical, { t, r, profile: undefined, hidden: [], trials: [], owner: false, ...(showStatus === undefined ? {} : { showStatus }) }));

describe("ProjectTechnical: the rules proposal's state (D-878)", () => {
  it("says it beside the rules version when the page asks for it", () => {
    expect(render(repo("proposed"), true)).toMatch(/<p[^>]*>harness\.version(?:(?!<\/p>).)*Awaiting approval/);
    expect(render(repo("approved"), true)).toContain("Approved");
    expect(render(repo("rejected"), true)).toContain("Rejected");
  });
  it("says nothing without a proposal, and nothing where the page's header already says it", () => {
    expect(render(repo(null), true)).not.toMatch(/Awaiting approval|Approved|Rejected/);
    expect(render(repo("proposed"))).not.toContain("Awaiting approval");
  });
});
