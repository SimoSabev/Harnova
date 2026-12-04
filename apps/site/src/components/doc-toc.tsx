"use client";

import { useEffect, useState } from "react";

// D-905: "On this page" beside the article, with the section being read marked. An IntersectionObserver over the
// section headings; without script the list is still a plain list of links.
export function DocToc({ title, sections }: { title: string; sections: readonly { id: string; label: string }[] }) {
  const [current, setCurrent] = useState<string | null>(sections[0]?.id ?? null);
  useEffect(() => {
    const heads = sections.map((s) => document.getElementById(s.id)).filter((x): x is HTMLElement => x !== null);
    const seen = new Set<string>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) seen.add(e.target.id);
          else seen.delete(e.target.id);
        }
        const first = sections.find((s) => seen.has(s.id));
        if (first) setCurrent(first.id);
      },
      { rootMargin: "-80px 0px -60% 0px" },
    );
    for (const h of heads) io.observe(h);
    return () => io.disconnect();
  }, [sections]);
  return (
    <nav aria-label={title} data-toc="true" className="sticky top-20">
      <p className="text-xs font-medium text-mute">{title}</p>
      <ul className="mt-3 space-y-0.5 border-l border-line text-[13px]">
        {sections.map((s) => (
          <li key={s.id}>
            <a
              href={`#${s.id}`}
              aria-current={current === s.id ? "location" : undefined}
              onClick={() => setCurrent(s.id)}
              className="-ml-px block border-l border-transparent py-1 pl-3 leading-snug text-mute transition hover:text-ink aria-[current=location]:border-accent aria-[current=location]:text-ink"
            >
              {s.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
