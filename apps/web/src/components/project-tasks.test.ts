import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DONE_SHOWN } from "../lib/side-list";

// D-881: on a project's page "and N more done" was plain text that opened nothing, so the project's older finished tasks
// could not be reached there. It is a button now, like the side list's: the first few rows, the rest a page at a time.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }) }));
vi.mock("../i18n/client", () => ({ useT: () => Object.assign((k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k), { lang: "en" }) }));
vi.mock("./second-factor", () => ({ useNeedsCode: () => false }));

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, href: `/?task=t${i}`, text: `Task ${i}`, tone: "green" as const, label: "Delivered", ago: "1h", note: "Delivered" }));
const links = (html: string) => html.match(/<a /g)?.length ?? 0;

describe("a project's task rows (D-881)", () => {
  it("a folding group shows its first few rows and a button that opens the rest", async () => {
    const { ProjectTaskRows } = await import("./project-tasks");
    const html = renderToStaticMarkup(createElement(ProjectTaskRows, { rows: rows(DONE_SHOWN + 5), fold: true }));
    expect(links(html)).toBe(DONE_SHOWN);
    expect(html).toContain("<button");
    expect(html).toContain("ws.showDone:{&quot;n&quot;:5}");
    expect(html).not.toContain("Task 8");
  });
  it("a short group has no button", async () => {
    const { ProjectTaskRows } = await import("./project-tasks");
    const html = renderToStaticMarkup(createElement(ProjectTaskRows, { rows: rows(DONE_SHOWN), fold: true }));
    expect(links(html)).toBe(DONE_SHOWN);
    expect(html).not.toContain("<button");
  });
  it("what waits and what runs is never folded", async () => {
    const { ProjectTaskRows } = await import("./project-tasks");
    const html = renderToStaticMarkup(createElement(ProjectTaskRows, { rows: rows(DONE_SHOWN + 5), fold: false }));
    expect(links(html)).toBe(DONE_SHOWN + 5);
    expect(html).not.toContain("<button");
  });
});
