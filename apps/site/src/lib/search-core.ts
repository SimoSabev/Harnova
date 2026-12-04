// D-905: the search itself, apart from the index builder (search.ts), so the search box in the browser carries only this
// small file and the index, not the catalog or the contract.
import type { DocSlug } from "./docs";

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
