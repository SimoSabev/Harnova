import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { translator } from "../i18n/t";
import type { FeedCheck } from "../lib/chat";
import { VerdictPanel } from "./verdict-panel";

// D-1053 (design concept "Дневник"): the verdict is the first thing on a finished task — the word, one sentence, what
// was checked, and the decision, in one block.
const t = translator("en");
const check = (detector: string, status: FeedCheck["status"], signature: string | null = null): FeedCheck => ({ detector, status, summary: "raw summary", signature });
const checks = [check("D11.mutation", "unknown"), check("D2.inventory", "fail"), check("D1.base_tests", "pass"), check("D8.secrets", "n/a"), check("EXPORT", "n/a")];
const html = (o: Partial<Parameters<typeof VerdictPanel>[0]> = {}): string =>
  renderToStaticMarkup(createElement(VerdictPanel, { t, tone: "red", word: "FAILED", headline: "The check rejected the change.", checks, ...o }));

describe("VerdictPanel (D-1053)", () => {
  it("is a section named Verdict with the word and the sentence", () => {
    const h = html();
    expect(h).toMatch(/<section[^>]*aria-label="Verdict"/);
    expect(h).toContain("FAILED");
    expect(h).toContain("The check rejected the change.");
  });
  it("lists the checks that ran by their number, each with its name and its result in words", () => {
    const h = html();
    const ids = [...h.matchAll(/data-check="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(["D1.base_tests", "D2.inventory", "D11.mutation"]);
    expect(h).toContain("did not pass");
    expect(h).toContain("unclear");
    expect(h).toContain("passed");
    expect(h).not.toContain("raw summary");
  });
  it("has no list of checks when nothing was checked", () => {
    expect(html({ checks: [] })).not.toContain("<ul");
  });
  it("holds the reasons and the decision inside the same block", () => {
    const h = html({ children: createElement("p", null, "why it failed"), actions: createElement("button", null, "Run again") });
    const section = h.slice(h.indexOf("<section"), h.lastIndexOf("</section>"));
    expect(section).toContain("why it failed");
    expect(section).toContain("Run again");
  });
});
