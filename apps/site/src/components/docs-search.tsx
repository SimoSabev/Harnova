"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { searchDocs } from "../lib/search-core";
import type { SearchEntry } from "../lib/search-core";

interface Labels {
  label: string;
  placeholder: string;
  hint: string;
  none: string;
  count: string;
}

/** The first word of the query, marked where it occurs in the excerpt. */
function Marked({ text, word }: { text: string; word: string }) {
  const i = word ? text.toLocaleLowerCase().indexOf(word.toLocaleLowerCase()) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-sm bg-accent-soft px-0.5 text-ink">{text.slice(i, i + word.length)}</mark>
      {text.slice(i + word.length)}
    </>
  );
}

// D-905: the docs search box. The index (lib/search.ts) comes with the page; the search runs here as you type. "/" focuses
// it, the arrows move through the results, Enter opens one, Escape clears. A search box with a listbox of links.
export function DocsSearch({ index, labels }: { index: readonly SearchEntry[]; labels: Labels }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useId();
  const hits = useMemo(() => searchDocs(index, q), [index, q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const open = q.trim() !== "";
  const go = (i: number) => {
    const h = hits[i];
    if (h) window.location.assign(h.href);
  };

  return (
    <div role="search" className="relative">
      <label htmlFor={`${list}-q`} className="sr-only">{labels.label}</label>
      <div className="relative">
        <svg aria-hidden="true" viewBox="0 0 16 16" className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-mute" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.5 10.5l3 3" />
        </svg>
        <input
          ref={input}
          id={`${list}-q`}
          type="search"
          autoComplete="off"
          spellCheck={false}
          placeholder={labels.placeholder}
          value={q}
          aria-controls={`${list}-r`}
          aria-activedescendant={open && hits[sel] ? `${list}-${sel}` : undefined}
          aria-describedby={`${list}-hint`}
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSel((s) => Math.min(s + 1, Math.max(hits.length - 1, 0)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSel((s) => Math.max(s - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              go(sel);
            } else if (e.key === "Escape") {
              setQ("");
            }
          }}
          className="w-full rounded-md border border-line bg-panel py-2 pl-8 pr-8 text-sm text-ink placeholder:text-mute focus:border-line-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-search-cancel-button]:hidden"
        />
        <kbd aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-line px-1.5 font-mono text-[11px] text-mute">/</kbd>
      </div>
      <p id={`${list}-hint`} className="sr-only">{labels.hint}</p>
      <div id={`${list}-r`} data-search-results="true" hidden={!open} className="absolute left-0 top-full z-30 mt-2 max-h-[70vh] w-[min(30rem,calc(100vw-2rem))] overflow-y-auto rounded-[10px] border border-line-strong bg-panel p-1.5 shadow-[0_20px_50px_-20px_rgb(0_0_0/0.6)]">
        <p className="sr-only" aria-live="polite">{open ? (hits.length ? labels.count.replace("{n}", String(hits.length)) : labels.none.replace("{q}", q.trim())) : ""}</p>
        {open && hits.length === 0 && <p className="px-3 py-2 text-sm text-mute">{labels.none.replace("{q}", q.trim())}</p>}
        <ul role="listbox" aria-label={labels.label}>
          {hits.map((h, i) => (
            <li key={h.href} role="presentation">
              <a
                id={`${list}-${i}`}
                role="option"
                aria-selected={i === sel}
                href={h.href}
                onMouseEnter={() => setSel(i)}
                className="block rounded-md px-3 py-2 aria-selected:bg-raised"
              >
                <span className="block text-sm font-medium text-ink">
                  {h.page}
                  {h.section && <span className="font-normal text-mute"> / {h.section}</span>}
                </span>
                <span className="mt-0.5 block text-xs leading-snug text-mute">
                  <Marked text={h.excerpt} word={q.trim().split(/\s+/)[0] ?? ""} />
                </span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
