"use client";

import { createPortal } from "react-dom";

// D-821 (Simo 1.12.2026: "boring — like those AI OS demo videos, one demo"): what the stage shows over the app besides
// the outline — a cursor that glides to what is typed in or pressed and clicks, the big word of a beat, a full-screen
// card for the opening question and the closing slate, and the real time of the agent's work. Portals on <body>, above
// the blur; nothing here takes a click.

export function StageCursor({ at, clicks }: { at: { x: number; y: number } | null; clicks: number }) {
  if (!at) return null;
  return createPortal(
    <div aria-hidden="true" data-stage-cursor="" className="pointer-events-none fixed left-0 top-0 z-[56]" style={{ transform: `translate(${at.x}px, ${at.y}px)`, transition: "transform 650ms cubic-bezier(.22,.8,.2,1)" }}>
      {clicks > 0 && <span key={clicks} className="stage-ripple absolute -left-5 -top-5 size-10 rounded-full border-2 border-accent" />}
      <svg width="30" height="30" viewBox="0 0 24 24" className="drop-shadow-[0_4px_10px_rgb(0_0_0/0.55)]">
        <path d="M3 2 L3 19 L7.6 14.9 L10.6 21.6 L13.4 20.4 L10.5 13.8 L16.8 13.6 Z" fill="white" stroke="black" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
    </div>,
    document.body,
  );
}

export function StageKicker({ word, n }: { word: string | null; n: number }) {
  if (!word) return null;
  return createPortal(
    <div aria-hidden="true" key={n} data-stage-kicker={word} className="stage-kick pointer-events-none fixed inset-x-0 top-[7vh] z-[56] text-center font-display font-bold uppercase text-white" style={{ fontSize: "clamp(40px, 5.6vw, 92px)", textShadow: "0 0 32px color-mix(in oklab, var(--accent) 60%, transparent), 0 6px 30px rgb(0 0 0 / 0.7)" }}>
      {word}
    </div>,
    document.body,
  );
}

/** the opening question and the closing slate: a dark card over everything, the words in big letters */
export function StageCard({ card }: { card: { kind: "hook" | "slate"; title: string; line?: string } | null }) {
  if (!card) return null;
  return createPortal(
    <div aria-hidden="true" data-stage-card={card.kind} className="stage-card pointer-events-none fixed inset-0 z-[55] flex flex-col items-center justify-center gap-5 bg-[#06090b]/95 px-8 text-center">
      {card.kind === "slate" && <span className="logo-mark stage-rise inline-block size-20" />}
      <p className="stage-rise font-display font-semibold tracking-tight text-white" style={{ fontSize: card.kind === "hook" ? "clamp(40px, 5vw, 84px)" : "clamp(48px, 6vw, 104px)" }}>{card.title}</p>
      {card.line && <p className="stage-rise text-accent-text [animation-delay:250ms]" style={{ fontSize: "clamp(22px, 2.4vw, 40px)" }}>{card.line}</p>}
    </div>,
    document.body,
  );
}

export function StageClock({ text }: { text: string | null }) {
  if (!text) return null;
  return createPortal(
    <p aria-hidden="true" data-stage-clock="" className="pointer-events-none fixed right-6 top-6 z-[56] flex items-center gap-2 rounded-full border border-line-strong bg-panel/95 px-4 py-2 font-mono text-sm text-ink shadow-xl">
      <span className="size-2 animate-pulse rounded-full bg-accent" />
      {text}
    </p>,
    document.body,
  );
}
