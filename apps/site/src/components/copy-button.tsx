"use client";

import { useEffect, useState } from "react";

// D-905: the copy button of a code block. It copies the command as shown and says "Copied" for two seconds (also to a
// screen reader, through the live region). Nothing else is stored or sent.
export function CopyButton({ text, label, copy, copied }: { text: string; label: string; copy: string; copied: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const id = window.setTimeout(() => setDone(false), 2000);
    return () => window.clearTimeout(id);
  }, [done]);
  return (
    <button
      type="button"
      data-copy="true"
      data-copied={done ? "true" : "false"}
      aria-label={label}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => setDone(true));
      }}
      className="absolute right-2 top-2 inline-flex items-center gap-1.5 rounded-md border border-line bg-raised px-2 py-1 text-xs text-mute transition hover:border-line-strong hover:text-ink data-[copied=true]:text-ok"
    >
      <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {done ? <path d="M3.5 8.5l3 3 6-7" /> : <path d="M5.5 5.5V3.5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2M3.5 5.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z" />}
      </svg>
      <span aria-live="polite">{done ? copied : copy}</span>
    </button>
  );
}
