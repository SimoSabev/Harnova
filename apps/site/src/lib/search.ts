import { pagePath, translator } from "../i18n/t";
import type { Lang, T } from "../i18n/t";
import { DOCS, DOC_SLUGS, docPath } from "./docs";
import type { Block, Cell } from "./docs";
import { reasonText } from "./reasons";
import type { SearchEntry } from "./search-core";

// D-905: the docs search. The index is built at build time from the same catalog the pages are rendered from (one entry
// per page and per section), handed to the search box, and searched in the browser: no server, no request, no library.
export type { SearchEntry, SearchHit } from "./search-core";
export { searchDocs } from "./search-core";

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
