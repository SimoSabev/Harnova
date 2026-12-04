import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/en";
import { DOCS, DOC_GROUPS, DOC_SLUGS, docNeighbours, docPath, docSections } from "./docs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
import { reasonText } from "./reasons";

// E9g B step 7 (D-378): the pages of /docs as data.
describe("docs pages (E9g B)", () => {
  it("the nine pages, in order, with their addresses (D-905: + the command line)", () => {
    expect(DOC_SLUGS).toEqual(["getting-started", "how-it-works", "verdicts", "desktop", "night-shift", "security", "keys", "cli", "faq"]);
    expect(docPath("faq")).toBe("/docs/faq/");
    expect(docNeighbours("getting-started")).toEqual({ prev: null, next: "how-it-works" });
    expect(docNeighbours("faq")).toEqual({ prev: "cli", next: null });
  });
  it("D-905: every page belongs to one group of the side list, in order", () => {
    expect(DOC_GROUPS.flatMap((g) => g.pages)).toEqual([...DOC_SLUGS]);
    for (const g of DOC_GROUPS) expect(en[g.title], g.title).toBeTruthy();
  });
  it("D-905: every command on the command-line page is a real command of packages/cli", () => {
    const cli = readFileSync(path.join(repo, "packages/cli/src/cli.ts"), "utf8");
    const codes = DOCS.cli.blocks.flatMap((b) => ("table" in b ? b.table.rows.map((r) => r[0]) : [])).flatMap((c) => (typeof c === "object" && "code" in c ? [c.code] : []));
    expect(codes.length).toBeGreaterThanOrEqual(10);
    for (const c of codes) {
      const name = c.replace(/^pnpm mandat /, "").split(" ")[0] ?? "";
      expect(cli, c).toContain(`.command("${name}`);
    }
  });
  it("section ids are unique per page and kebab-case", () => {
    for (const s of DOC_SLUGS) {
      const ids = docSections(s).map((x) => x.id);
      expect(new Set(ids).size, s).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(/^[a-z]+(-[a-z]+)*$/);
    }
  });
  it("the verdicts page lists D1 to D12, each with an example", () => {
    const tables = DOCS.verdicts.blocks.flatMap((b) => ("table" in b ? [b.table] : []));
    const ids = tables.flatMap((t) => t.rows.map((r) => r[0])).map((c) => (typeof c === "object" && "code" in c ? c.code : ""));
    for (let i = 1; i <= 12; i++) expect(ids).toContain(`D${i}`);
    for (const t of tables) for (const r of t.rows) expect(r).toHaveLength(t.head.length);
  });
  it("every example sentence is the contract's own explain text (no 'see evidence' fallback)", () => {
    const reasons = DOCS.verdicts.blocks.flatMap((b) => ("table" in b ? b.table.rows.flat() : [])).flatMap((c) => (typeof c === "object" && "reason" in c ? [c.reason] : []));
    expect(reasons.length).toBeGreaterThanOrEqual(10);
    for (const r of reasons) {
      for (const lang of ["en", "bg"] as const) {
        const s = reasonText(r, lang);
        expect(s, r).not.toMatch(/see evidence|виж evidence|<untrusted/);
        expect(s.length, r).toBeGreaterThan(20);
      }
    }
  });
  it("code blocks are commands, not prose (no translation needed)", () => {
    for (const s of DOC_SLUGS) for (const b of DOCS[s].blocks) if ("code" in b) for (const line of b.code.split("\n")) expect(line).toMatch(/^(pnpm |docker |git clone )/);
    expect(en["docs.title"]).toBe("Documentation");
  });
});

describe("reason sentences (E9g B)", () => {
  it("shows the ID as «text», unescaped, like the task card", () => {
    expect(reasonText("D2:missing_test:tests/cart.spec.ts > cart > applies 10% over 50")).toBe("Test «tests/cart.spec.ts > cart > applies 10% over 50» exists on base and is missing after the change. A deleted test cannot pass.");
    expect(reasonText("D3:protected:a&b.yml", "bg")).toBe("Променен е защитен файл «a&b.yml».");
  });
});
