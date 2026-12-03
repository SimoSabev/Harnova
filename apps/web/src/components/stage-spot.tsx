"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { SPOT_PAD, dockShift, glide, holePath, inView, ringRadius } from "../lib/stage-spot";
import type { Box } from "../lib/stage-spot";

// D-820 (Simo 1.12.2026: "choppy, and the outline does not go away"): the stage's outline, in a portal on <body> (the
// old one sat inside Nova's dock, and the global .clamp rule — position: relative — beat its `fixed`, so its dimming
// shadow landed off-screen and stayed). One blur layer with a hole and one ring, moved every animation frame straight
// from the module's box (no React render, no CSS transition on the position, so scrolling never lags), gliding to the
// next module; with no module it fades out. Only the fade is a transition. D-868 (Simo 3.12.2026: "on the real screens";
// the critic: "the heavy blur is what makes it a presentation layer"): the layer only dims, it does not blur — the rest of
// the app stays readable around the outlined module (and a full-screen backdrop blur was the costliest thing to draw).
const FADE_MS = 260;

export function StageSpot({ mark, find }: { mark: string | null; find(name: string): HTMLElement | null }) {
  const root = useRef<HTMLDivElement | null>(null);
  const blur = useRef<HTMLDivElement | null>(null);
  const ring = useRef<HTMLDivElement | null>(null);
  const want = useRef(mark);
  want.current = mark;

  // above the app's rail (z-40); Nova's dock goes above the blur while the stage runs (globals.css)
  useEffect(() => {
    document.body.dataset.stageOn = "";
    return () => {
      delete document.body.dataset.stageOn;
    };
  }, []);

  useEffect(() => {
    let cur: Box | null = null;
    let shown = false;
    let hiddenAt = 0;
    let last = performance.now();
    let frame = 0;
    let radiusOf = "";
    let radius = 14;
    // D-882: Nova's bubble steps below the outlined module when it would cover it. The step is a bottom margin
    // (globals.css); the bubble's own place is its box minus the margin it has right now (the computed value, so a
    // step in motion never feeds back)
    let dockDy = 0;
    const stepDock = (mod: DOMRect | undefined) => {
      const d = document.querySelector<HTMLElement>(".nova-dock");
      const b = d?.getBoundingClientRect();
      const stepped = d ? -(Number.parseFloat(getComputedStyle(d).marginBottom) || 0) : 0;
      const dy = b && mod && b.height > 0 ? dockShift({ top: b.top - stepped, left: b.left, width: b.width, height: b.height }, { top: mod.top, left: mod.left, width: mod.width, height: mod.height }, window.innerHeight) : 0;
      if (dy === dockDy) return;
      dockDy = dy;
      document.body.style.setProperty("--stage-dock-dy", `${dy}px`);
    };
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      const name = want.current;
      const target = name ? find(name) : null;
      const raw = target?.getBoundingClientRect();
      const r = raw ? inView({ top: raw.top, left: raw.left, width: raw.width, height: raw.height }, window.innerWidth, window.innerHeight) : undefined;
      const el = root.current;
      stepDock(target && r && r.width > 0 && r.height > 0 ? raw : undefined);
      if (el && target && r && r.width > 0 && r.height > 0) {
        if (radiusOf !== name) {
          radiusOf = name ?? "";
          radius = ringRadius(getComputedStyle(target).borderTopLeftRadius);
        }
        cur = cur ? glide(cur, r, dt) : r;
        blur.current?.style.setProperty("clip-path", `path(evenodd, "${holePath(window.innerWidth, window.innerHeight, cur, radius)}")`);
        const g = ring.current;
        if (g) {
          g.style.borderRadius = `${radius}px`;
          g.style.transform = `translate(${cur.left - SPOT_PAD}px, ${cur.top - SPOT_PAD}px)`;
          g.style.width = `${cur.width + 2 * SPOT_PAD}px`;
          g.style.height = `${cur.height + 2 * SPOT_PAD}px`;
        }
        if (!shown) {
          shown = true;
          el.style.opacity = "1";
          el.dataset.visible = "true";
        }
        el.dataset.mark = name ?? "";
      } else if (el) {
        if (shown) {
          shown = false;
          hiddenAt = now;
          el.style.opacity = "0";
          el.dataset.visible = "false";
          el.dataset.mark = "";
        }
        // faded out: the next module is found fresh, without a glide from where this one was
        if (cur && now - hiddenAt > FADE_MS) cur = null;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      document.body.style.removeProperty("--stage-dock-dy");
    };
  }, [find]);

  return createPortal(
    <div ref={root} aria-hidden="true" data-stage-spot="" data-visible="false" className="pointer-events-none fixed inset-0 z-[45]" style={{ opacity: 0, transition: `opacity ${FADE_MS}ms ease` }}>
      <div ref={blur} className="absolute inset-0 bg-black/45" />
      <div ref={ring} className="absolute left-0 top-0 border-[3px] border-accent shadow-[0_0_0_4px_rgb(0_0_0/0.25),0_0_28px_rgb(0_0_0/0.35)]" />
    </div>,
    document.body,
  );
}
