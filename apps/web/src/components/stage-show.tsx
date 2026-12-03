"use client";

import { createPortal } from "react-dom";

// D-821 (Simo 1.12.2026: "boring — like those AI OS demo videos, one demo"): what the stage shows over the app besides
// the outline — a cursor that glides to what is typed in or pressed and clicks, the LIVE / PREPARED badge and the real
// time of the agent's work. D-868 (Simo 3.12.2026: "no slideshow"): the big words and the full-screen cards are gone.
// Portals on <body>, above the blur; nothing here takes a click.

export function StageCursor({ at, clicks }: { at: { x: number; y: number } | null; clicks: number }) {
  if (!at) return null;
  return createPortal(
    <div aria-hidden="true" data-stage-cursor="" className="pointer-events-none fixed left-0 top-0 z-[56]" style={{ transform: `translate(${at.x}px, ${at.y}px)`, transition: "transform 400ms cubic-bezier(.22,.8,.2,1)" }}>
      {clicks > 0 && <span key={clicks} className="stage-ripple absolute -left-5 -top-5 size-10 rounded-full border-2 border-accent" />}
      <svg width="30" height="30" viewBox="0 0 24 24" className="drop-shadow-[0_4px_10px_rgb(0_0_0/0.55)]">
        <path d="M3 2 L3 19 L7.6 14.9 L10.6 21.6 L13.4 20.4 L10.5 13.8 L16.8 13.6 Z" fill="white" stroke="black" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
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
