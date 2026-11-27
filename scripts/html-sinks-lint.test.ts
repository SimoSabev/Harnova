import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// Threat A4 (docs/security/threat-model.md, D-762): external text (diffs, PR bodies, MCP descriptions, research pages)
// reaches the page only as React text. The lint rule forbids every raw-HTML sink; this test fails if the rule goes.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const eslint = new ESLint({ cwd: root });

async function sinks(code: string, file: string): Promise<number> {
  const [r] = await eslint.lintText(code, { filePath: path.join(root, file) });
  return (r?.messages ?? []).filter((m) => m.ruleId === "no-restricted-syntax" && /raw HTML/.test(m.message)).length;
}

const BAD = [
  'export function X({ h }: { h: string }) { return <div dangerouslySetInnerHTML={{ __html: h }} />; }',
  'export function x(e: HTMLElement, h: string) { e.innerHTML = h; }',
  'export function x(e: HTMLElement, h: string) { e.outerHTML = h; }',
  'export function x(e: HTMLElement, h: string) { e.insertAdjacentHTML("beforeend", h); }',
  'export function x(h: string) { document.write(h); }',
  'export function x(r: Range, h: string) { return r.createContextualFragment(h); }',
];

describe("raw-HTML sinks are a lint error (A4)", () => {
  it.each(["apps/web/src/components/x.tsx", "apps/web/src/app/x/page.tsx", "apps/site/src/app/x/layout.tsx", "apps/desktop/src/x.ts", "packages/research/src/x.ts"])("in %s", async (file) => {
    for (const code of BAD) {
      if (code.includes("<div") && !file.endsWith(".tsx")) continue;
      expect(await sinks(code, file), code).toBe(1);
    }
  });

  it("React text and textContent stay allowed", async () => {
    expect(await sinks('export function X({ h }: { h: string }) { return <div>{h}</div>; }', "apps/web/src/components/x.tsx")).toBe(0);
    expect(await sinks("export function x(e: HTMLElement, h: string) { e.textContent = h; }", "apps/desktop/src/x.ts")).toBe(0);
  });

  it("the named-exports rule still holds next to it", async () => {
    const [r] = await eslint.lintText("const a = 1;\nexport default a;\n", { filePath: path.join(root, "packages/core/src/x.ts") });
    expect(r?.messages.some((m) => /Named exports only/.test(m.message))).toBe(true);
  });
});
