"use client";

import { useEffect, useRef } from "react";

// D-905: keeps the stage on the step being read. An IntersectionObserver watches the step texts in a band of the viewport
// (the middle on a wide screen; below the sticky stage on a phone) and writes data-step on the stage; the CSS does the
// rest with transform and opacity. Nothing is read or written per scroll frame.
const WIDE = "(min-width: 1024px)";

export function HeroSync() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const root = ref.current?.closest<HTMLElement>("[data-hero]");
    const stage = root?.querySelector<HTMLElement>("[data-step]");
    if (!root || !stage) return;
    const marks = [...root.querySelectorAll<HTMLElement>("[data-hero-at], [data-hero-text]")];
    const stepOf = (m: HTMLElement) => m.dataset.heroAt ?? m.closest<HTMLElement>("[data-hero-step]")?.dataset.heroStep;
    const scenes = [...stage.querySelectorAll<HTMLElement>("[data-scene]")];
    const show = (step: string) => {
      if (stage.dataset.step === step) return;
      stage.dataset.step = step;
      for (const s of scenes) s.setAttribute("aria-hidden", s.dataset.scene === step ? "false" : "true");
    };
    const inBand = new Set<HTMLElement>();
    let io: IntersectionObserver | null = null;
    const start = () => {
      io?.disconnect();
      inBand.clear();
      const margin = window.matchMedia(WIDE).matches ? "-45% 0px -45% 0px" : "-56% 0px -18% 0px";
      io = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            const el = e.target as HTMLElement;
            if (e.isIntersecting) inBand.add(el);
            else inBand.delete(el);
          }
          const last = marks.filter((m) => inBand.has(m)).at(-1);
          const step = last ? stepOf(last) : undefined;
          if (step) show(step);
        },
        { rootMargin: margin },
      );
      for (const m of marks) io.observe(m);
    };
    start();
    const mq = window.matchMedia(WIDE);
    mq.addEventListener("change", start);
    root.dataset.ready = "true";
    return () => {
      io?.disconnect();
      mq.removeEventListener("change", start);
    };
  }, []);
  return <span ref={ref} hidden />;
}
