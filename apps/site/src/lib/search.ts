import { pagePath, translator } from "../i18n/t";
import type { Lang, T } from "../i18n/t";
import { DOCS, DOC_SLUGS, docPath } from "./docs";
import type { Block, Cell, DocSlug } from "./docs";
import { reasonText } from "./reasons";

// D-905: the docs search. The index is built at build time from the same catalog the pages are rendered from (one entry
// per page and per section), handed to the search box, and searched in the browser: no server, no request, no library.
export interface SearchEntry {
  slug: DocSlug;
  /** the section's id, or null for the top of the page */
  anchor: string | null;
  href: string;
  page: string;
  section: string | null;
  text: string;
}

export interface SearchHit {
  href: string;
  page: string;
  section: string | null;
  excerpt: string;
}

const plain = (s: string) => s.replace(/`([^`]+)`/g, "$1");

function cellText(c: Cell, t: T, lang: Lang): string {
  if (typeof c === "string") return plain(t(c));
  if ("code" in c) return c.code;
  if ("verdict" in c) return t(`verdict.${c.verdict}`);
  return reasonText(c.reason, lang);
}

function blockText(b: Block, t: T, lang: Lang): string {
  if ("p" in b) return plain(t(b.p));
  if ("ul" in b) return b.ul.map((k) => plain(t(k))).join(" ");
  if ("code" in b) return b.code;
  if ("table" in b) return b.table.rows.map((r) => r.map((c) => cellText(c, t, lang)).join(" ")).join(" ");
  if ("faq" in b) return b.faq.map(([q, a]) => `${t(q)} ${plain(t(a))}`).join(" ");
  return "";
}

export function buildDocsIndex(lang: Lang): SearchEntry[] {
  const t = translator(lang);
  const out: SearchEntry[] = [];
  for (const slug of DOC_SLUGS) {
    const doc = DOCS[slug];
    const page = t(doc.title);
    const href = pagePath(lang, docPath(slug));
    let cur: SearchEntry = { slug, anchor: null, href, page, section: null, text: plain(t(doc.lead)) };
    out.push(cur);
    for (const b of doc.blocks) {
      if ("h2" in b) {
        cur = { slug, anchor: b.id, href: `${href}#${b.id}`, page, section: t(b.h2), text: "" };
        out.push(cur);
        continue;
      }
      const s = blockText(b, t, lang);
      if (s) cur.text = cur.text ? `${cur.text} ${s}` : s;
    }
  }
  return out;
}

const norm = (s: string) => s.toLocaleLowerCase();

function excerpt(text: string, word: string): string {
  const i = norm(text).indexOf(word);
  if (i < 0) return text.length > 150 ? `${text.slice(0, 150).trimEnd()}…` : text;
  const start = Math.max(0, i - 60);
  const end = Math.min(text.length, start + 150);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

/** Every word must match; a word in the page title counts most, then the section heading, then the text. */
export function searchDocs(index: readonly SearchEntry[], query: string, limit = 8): SearchHit[] {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const scored: { e: SearchEntry; score: number; order: number }[] = [];
  index.forEach((e, order) => {
    const title = norm(e.page);
    const section = norm(e.section ?? "");
    const text = norm(e.text);
    let score = 0;
    for (const w of words) {
      const inTitle = e.anchor === null && title.includes(w);
      const inSection = section.includes(w);
      const inText = text.includes(w);
      if (!inTitle && !inSection && !inText) return;
      score += inTitle ? 10 : inSection ? 5 : 1;
    }
    scored.push({ e, score, order });
  });
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, limit).map(({ e }) => ({ href: e.href, page: e.page, section: e.section, excerpt: excerpt(e.text || e.page, words[0] ?? "") }));
}
