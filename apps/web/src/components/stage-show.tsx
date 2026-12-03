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
  // its own short shot: the word in the middle over a dark scrim, before the outline lands
  return createPortal(
    <div aria-hidden="true" key={n} data-stage-kicker={word} className="stage-kick pointer-events-none fixed inset-0 z-[56] flex items-center justify-center bg-black/55">
      <p className="font-display font-bold uppercase text-white" style={{ fontSize: "clamp(48px, 7vw, 120px)", textShadow: "0 0 36px color-mix(in oklab, var(--accent) 60%, transparent), 0 6px 30px rgb(0 0 0 / 0.7)" }}>{word}</p>
    </div>,
    document.body,
  );
}

/** the closing slate, and D-835 the "what it is" cards: one thought each on a dark screen (n of the story's steps) */
export type StageCardData = { kind: "slate"; title: string; line?: string } | { kind: "idea"; title: string; n: number; of: number };
export function StageCard({ card }: { card: StageCardData | null }) {
  if (!card) return null;
  return createPortal(
    <div aria-hidden="true" data-stage-card={card.kind} className="stage-card pointer-events-none fixed inset-0 z-[55] flex flex-col items-center justify-center gap-6 bg-[#06090b] px-8 text-center">
      {card.kind === "slate" && <span className="logo-mark stage-rise inline-block size-28" />}
      <p key={card.title} className="stage-rise font-display font-semibold tracking-tight text-white" style={{ fontSize: card.kind === "idea" ? "clamp(44px, 6vw, 112px)" : "clamp(48px, 6vw, 104px)" }}>{card.title}</p>
      {card.kind === "slate" && card.line && <p className="stage-rise text-accent-text [animation-delay:250ms]" style={{ fontSize: "clamp(22px, 2.4vw, 40px)" }}>{card.line}</p>}
      {card.kind === "idea" && (
        <div className="absolute bottom-[9vh] flex gap-3">
          {Array.from({ length: card.of }, (_, i) => <span key={i} className={`h-1.5 rounded-full transition-all duration-500 ${i < card.n ? "w-10 bg-accent" : "w-4 bg-white/20"}`} />)}
        </div>
      )}
    </div>,
    document.body,
  );
}

/** D-837: LIVE / PREPARED in the corner — which task is on the screen (never a lie) */
export function StageBadge({ badge }: { badge: { kind: "live" | "prepared"; text: string } | null }) {
  if (!badge) return null;
  return createPortal(
    <div aria-hidden="true" data-stage-badge={badge.kind} className="pointer-events-none fixed left-5 top-4 z-[57] flex items-center gap-2 rounded-full border px-4 py-1.5 font-semibold uppercase tracking-wider shadow-xl" style={{ fontSize: "clamp(13px, 1.1vw, 20px)", color: badge.kind === "live" ? "#fff" : "#e8edf0", background: badge.kind === "live" ? "#d92d2d" : "rgb(30 38 44 / 0.94)", borderColor: badge.kind === "live" ? "#ff6b6b" : "rgb(255 255 255 / 0.22)" }}>
      {badge.kind === "live" && <span className="size-2.5 animate-pulse rounded-full bg-white" />}
      {badge.text}
    </div>,
    document.body,
  );
}

export function StageClock({ label, time }: { label: string; time: string } | { label: null; time?: undefined }) {
  if (!label) return null;
  // read from the back of the hall: the real time in big digits, what it is in small letters
  return createPortal(
    <div aria-hidden="true" data-stage-clock="" className="pointer-events-none fixed bottom-10 left-6 z-[56] rounded-2xl border border-line-strong bg-panel/95 px-5 py-3 shadow-xl">
      <p className="flex items-center gap-2 text-xs uppercase tracking-wide text-mute"><span className="size-2 animate-pulse rounded-full bg-accent" />{label}</p>
      <p className="font-mono text-[44px] font-semibold leading-none text-ink [font-variant-numeric:tabular-nums]">{time}</p>
    </div>,
    document.body,
  );
}
