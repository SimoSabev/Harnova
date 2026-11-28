import { describe, expect, it } from "vitest";
import { extractHtml, extractText } from "./extract.js";

const article = `<!doctype html><html lang="en"><head><title>JCS explained | Example Docs</title>
<meta property="article:published_time" content="2024-05-02T10:00:00Z"><meta property="og:site_name" content="Example Docs">
<link rel="canonical" href="/docs/jcs"><script>var tracking = 1;</script></head><body>
<nav><a href="/">Home</a><a href="/pricing">Pricing</a></nav>
<article><h1>JSON Canonicalization Scheme</h1>
<p>The JSON Canonicalization Scheme (JCS) is defined in RFC 8785. It produces a canonical form of JSON data so that it can be hashed and signed reliably across implementations.</p>
<p>Properties are sorted by their UTF-16 code units. Numbers are serialized the way ECMAScript does it, which avoids ambiguity between implementations in different languages.</p>
<ul><li>Whitespace is removed.</li><li>Strings use the shortest escape.</li></ul>
<p>See <a href="https://www.rfc-editor.org/rfc/rfc8785">the RFC</a> for details.</p></article>
<footer>© Example</footer></body></html>`;

describe("extracting the main text of a page", () => {
  it("article text with headings and list items; no navigation, scripts or footer", () => {
    const e = extractHtml(article, "https://docs.example.org/jcs?x=1");
    expect(e.text).toContain("defined in RFC 8785");
    expect(e.text).toContain("- Whitespace is removed.");
    expect(e.text).not.toContain("Pricing");
    expect(e.text).not.toContain("tracking");
    expect(e.published).toBe("2024-05-02");
    expect(e.site).toBe("Example Docs");
    expect(e.canonical).toBe("https://docs.example.org/docs/jcs");
    expect(e.lang).toBe("en");
    expect(e.links.map((l) => l.url)).toContain("https://www.rfc-editor.org/rfc/rfc8785");
    expect(e.needsBrowser).toBe(false);
    expect(e.wall).toBe(false);
  });
  it("an empty app shell with scripts → needs a browser", () => {
    const shell = `<html><head><title>App</title>${"<script src='/a.js'></script>".repeat(6)}</head><body><div id="root"></div></body></html>`;
    expect(extractHtml(shell, "https://app.example.org/").needsBrowser).toBe(true);
  });
  it("a bot wall is recognized and is not mistaken for content", () => {
    const wall = `<html><head><title>Just a moment...</title></head><body><div id="cf-chl-widget">Checking your browser</div></body></html>`;
    const e = extractHtml(wall, "https://x.example.org/");
    expect(e.wall).toBe(true);
    expect(e.needsBrowser).toBe(false);
  });
  it("javascript: and mailto: links are dropped; relative links become absolute", () => {
    const e = extractHtml(`<html><body><a href="javascript:x()">x</a><a href="mailto:a@b.c">m</a><a href="../up">up</a></body></html>`, "https://a.org/b/c");
    expect(e.links.map((l) => l.url)).toEqual(["https://a.org/up"]);
  });
  it("plain text: the first heading is the title", () => {
    expect(extractText("\n# Title here\nbody").title).toBe("Title here");
  });
});

// a Wikipedia article as en.wikipedia.org serves it (trimmed): the JSON-LD's datePublished is the day the article was
// created, dateModified its last edit; the footer says the same last edit in words
const wikiPage = (ld: string) => `<!DOCTYPE html><html class="client-nojs" lang="en" dir="ltr"><head><meta charset="UTF-8">
<title>Node.js - Wikipedia</title><meta name="generator" content="MediaWiki 1.46.0-wmf.3">
<meta property="og:title" content="Node.js - Wikipedia"><meta property="og:type" content="website">
<link rel="canonical" href="https://en.wikipedia.org/wiki/Node.js">
<script type="application/ld+json">${ld}</script></head><body>
<main id="content"><h1 id="firstHeading">Node.js</h1><div id="mw-content-text"><div class="mw-parser-output">
<p><b>Node.js</b> is a cross-platform, open-source JavaScript runtime environment that can run on Windows, Linux, Unix, macOS, and more. Node.js runs on the V8 JavaScript engine, and executes JavaScript code outside a web browser.</p>
<p>Node.js lets developers use JavaScript to write command line tools and server-side scripting. Version 24 became the active long-term support release in October 2025, and its releases follow a fixed schedule.</p>
</div></div></main>
<footer><ul><li id="footer-info-lastmod"> This page was last edited on 20 November 2026, at 09:12<span class="anonymous-show">&#160;(UTC)</span>.</li></ul></footer>
</body></html>`;
const WIKI_LD = `{"@context":"https:\\/\\/schema.org","@type":"Article","name":"Node.js","url":"https:\\/\\/en.wikipedia.org\\/wiki\\/Node.js","author":{"@type":"Organization","name":"Contributors to Wikimedia projects"},"datePublished":"2009-12-13T19:44:31Z","dateModified":"2026-11-20T09:12:04Z","headline":"JavaScript runtime environment"}`;
const WIKI_LD_NO_MODIFIED = `{"@context":"https:\\/\\/schema.org","@type":"Article","name":"Node.js","datePublished":"2009-12-13T19:44:31Z","headline":"JavaScript runtime environment"}`;

describe("the date of a wiki page", () => {
  it("Wikipedia: the last edit (dateModified), not the day the article was created (datePublished)", () => {
    const e = extractHtml(wikiPage(WIKI_LD), "https://en.wikipedia.org/wiki/Node.js");
    expect(e.text).toContain("V8 JavaScript engine");
    expect(e.published).toBe("2026-11-20");
  });
  it("Wikipedia without dateModified: no date at all rather than the creation date", () => {
    expect(extractHtml(wikiPage(WIKI_LD_NO_MODIFIED), "https://bg.wikipedia.org/wiki/Node.js").published).toBeNull();
    expect(extractHtml(wikiPage(WIKI_LD_NO_MODIFIED), "https://en.m.wikipedia.org/wiki/Node.js").published).toBeNull();
  });
  it("the archive's copy of a Wikipedia page (another host): known by MediaWiki's generator tag, the same rule", () => {
    const archived = "https://web.archive.org/web/20261121000000id_/https://en.wikipedia.org/wiki/Node.js";
    expect(extractHtml(wikiPage(WIKI_LD), archived).published).toBe("2026-11-20");
    expect(extractHtml(wikiPage(WIKI_LD_NO_MODIFIED), archived).published).toBeNull();
  });
  it("any other page keeps its datePublished from JSON-LD", () => {
    const blog = `<html><head><title>Release notes</title><script type="application/ld+json">{"@type":"BlogPosting","datePublished":"2025-10-28T08:00:00Z","dateModified":"2026-01-05T08:00:00Z"}</script></head><body><p>x</p></body></html>`;
    expect(extractHtml(blog, "https://nodejs.org/en/blog/release/v24.11.0").published).toBe("2025-10-28");
  });
});
