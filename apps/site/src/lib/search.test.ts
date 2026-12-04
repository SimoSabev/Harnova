import { describe, expect, it } from "vitest";
import { DOCS, DOC_SLUGS, docSections } from "./docs";
import { buildDocsIndex, searchDocs } from "./search";

// D-905: the docs search — a small index of every page, section and paragraph, built at build time from the catalog, and
// searched in the browser (no server, no request).
describe("docs search (D-905)", () => {
  const en = buildDocsIndex("en");
  const bg = buildDocsIndex("bg");

  it("every page and every section is in the index, in both languages", () => {
    for (const idx of [en, bg]) {
      for (const s of DOC_SLUGS) {
        expect(idx.some((e) => e.slug === s && e.anchor === null), s).toBe(true);
        for (const sec of docSections(s)) expect(idx.some((e) => e.slug === s && e.anchor === sec.id), `${s}#${sec.id}`).toBe(true);
      }
    }
    expect(en.every((e) => e.href.startsWith("/docs/"))).toBe(true);
    expect(bg.every((e) => e.href.startsWith("/bg/docs/"))).toBe(true);
  });

  it("finds a word in the body and points at its section", () => {
    const hits = searchDocs(en, "canary");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.map((h) => h.href)).toContain("/docs/how-it-works/#export");
  });

  it("a title match comes before a body match", () => {
    const hits = searchDocs(en, "verdicts");
    expect(hits[0]?.href).toBe("/docs/verdicts/");
  });

  it("is case-insensitive, matches every word, and works in Bulgarian", () => {
    expect(searchDocs(en, "DOCKER sandbox").length).toBeGreaterThan(0);
    expect(searchDocs(en, "docker zzqx")).toEqual([]);
    expect(searchDocs(bg, "пясъчник").length).toBeGreaterThan(0);
  });

  it("an empty query finds nothing, and there are at most eight results", () => {
    expect(searchDocs(en, "  ")).toEqual([]);
    expect(searchDocs(en, "the").length).toBeLessThanOrEqual(8);
  });

  it("each result has a page title and a short excerpt", () => {
    for (const h of searchDocs(en, "proxy")) {
      expect(h.page.length).toBeGreaterThan(2);
      expect(h.excerpt.length).toBeLessThanOrEqual(160);
    }
    expect(Object.keys(DOCS)).toHaveLength(DOC_SLUGS.length);
  });
});
