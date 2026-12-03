"use client";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { VisualSpec, VisualTone } from "@mandat/contract";
import { useT } from "../i18n/client";
import type { T } from "../i18n/t";
import { layoutDiagram } from "../lib/diagram-layout";
import { noVisual, openVisual, subscribeVisual, visualNow } from "../lib/client/visual-dock";
import { Markdown } from "./markdown";

// D-901: the dynamic visuals a model sends — a diagram played step by step, a story of screens (a browser opening a
// page, the cursor going to a button and clicking), a document, live HTML in a closed frame — and the side panel that
// opens one large. Every one is data (VisualSpec); only `html` runs code, and only inside a sandboxed frame.

type Diagram = Extract<VisualSpec, { kind: "diagram" }>;
type Story = Extract<VisualSpec, { kind: "story" }>;
type Doc = Extract<VisualSpec, { kind: "doc" }>;
type Html = Extract<VisualSpec, { kind: "html" }>;
type Frame = NonNullable<Story["frames"][number]["browser"]>;

const FILL: Record<VisualTone, string> = { ok: "var(--ok)", bad: "var(--bad)", warn: "var(--warn)", info: "var(--info)", mute: "var(--line-strong)" };

const KEYFRAMES = "@keyframes hv-type{from{max-width:0}}@keyframes hv-in{from{opacity:0;transform:translateY(6px)}}@keyframes hv-click{0%{transform:scale(.4);opacity:.8}100%{transform:scale(2.4);opacity:0}}";

function reduced(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/** A player over n items: plays by itself (not when the person asked for less motion), loops, can be paused. */
function usePlayer(n: number, ms: number): { i: number; playing: boolean; go: (k: number) => void; toggle: () => void } {
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(true);
  useEffect(() => {
    if (reduced()) setPlaying(false);
  }, []);
  useEffect(() => {
    if (!playing || n < 2) return;
    const h = setInterval(() => setI((k) => (k + 1) % n), ms);
    return () => clearInterval(h);
  }, [playing, n, ms]);
  return { i: Math.min(i, Math.max(0, n - 1)), playing, go: (k) => setI(((k % n) + n) % n), toggle: () => setPlaying((p) => !p) };
}

function Player({ p, n, label, note, sub, t }: { p: ReturnType<typeof usePlayer>; n: number; label: string; note: string; sub?: string; t: T }) {
  const btn = "flex size-7 items-center justify-center rounded-full border border-line text-xs text-mute hover:border-line-strong hover:text-ink";
  return (
    <div className="mt-2 flex items-start gap-3">
      <div className="flex shrink-0 items-center gap-1">
        <button type="button" aria-label={t("art.back")} className={btn} onClick={() => p.go(p.i - 1)}>‹</button>
        <button type="button" aria-label={p.playing ? t("art.pause") : t("art.play")} className={btn} onClick={p.toggle}>{p.playing ? "❚❚" : "▶"}</button>
        <button type="button" aria-label={t("art.forward")} className={btn} onClick={() => p.go(p.i + 1)}>›</button>
      </div>
      <div className="min-w-0 flex-1" aria-live="polite">
        <p className="text-[11px] text-faint">{label}</p>
        <p key={p.i} className="text-sm font-medium" style={{ animation: "hv-in .4s ease-out both" }}>{note}</p>
        {sub && <p className="text-xs text-mute">{sub}</p>}
      </div>
      <div aria-hidden="true" className="flex shrink-0 gap-1 self-center">
        {Array.from({ length: n }, (_, k) => <span key={k} className={`h-1.5 rounded-full transition-all ${k === p.i ? "w-4 bg-info" : "w-1.5 bg-line-strong"}`} />)}
      </div>
    </div>
  );
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function DiagramView({ spec, large = false }: { spec: Diagram; large?: boolean }) {
  const t = useT();
  const L = useMemo(() => layoutDiagram({ ...spec, wrap: large ? 2 : 4 }), [spec, large]);
  const steps = spec.steps ?? [];
  const p = usePlayer(steps.length, 2800);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const cur = steps[p.i];
  const lit = steps.length > 0 ? new Set(steps.slice(0, p.i + 1).flatMap((s) => s.nodes)) : null;
  const nowNodes = new Set(cur?.nodes ?? []);
  const nowEdges = new Set(cur?.edges ?? []);
  const active = (i: number): boolean => {
    if (!cur) return true;
    if (nowEdges.has(i)) return true;
    const e = spec.edges[i];
    return nowEdges.size === 0 && e !== undefined && nowNodes.has(e.to) && (lit?.has(e.from) ?? false) && !nowNodes.has(e.from);
  };
  const shown = (id: string): boolean => lit === null || lit.has(id);
  return (
    <div>
      <style>{KEYFRAMES}</style>
      <svg viewBox={`0 0 ${L.width} ${L.height}`} className="h-auto w-full" style={{ maxHeight: large ? "62vh" : 340 }} role="img" aria-label={spec.title}>
        <defs>
          <marker id={`a${uid}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" fill="var(--mute)" />
          </marker>
          <marker id={`b${uid}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" fill="var(--info)" />
          </marker>
        </defs>
        {spec.edges.map((e, i) => {
          const g = L.edges[i];
          if (!g) return null;
          const on = active(i);
          const visible = shown(e.from) && shown(e.to);
          return (
            <g key={i} data-edge={i} style={{ opacity: visible ? 1 : 0.15, transition: "opacity .5s" }}>
              <path d={g.d} fill="none" stroke={on ? "var(--info)" : "var(--line-strong)"} strokeWidth={on ? 2.2 : 1.4} strokeDasharray={on ? "6 5" : undefined} markerEnd={`url(#${on ? "b" : "a"}${uid})`}>
                {on && <animate attributeName="stroke-dashoffset" from="22" to="0" dur="0.9s" repeatCount="indefinite" />}
              </path>
              {e.label && <text x={g.mx} y={g.my} textAnchor="middle" fontSize={11} fill="var(--mute)" paintOrder="stroke" stroke="var(--panel)" strokeWidth={3}>{clip(e.label, 22)}</text>}
            </g>
          );
        })}
        {spec.nodes.map((n, k) => {
          const g = L.nodes[k];
          if (!g) return null;
          const now = nowNodes.has(n.id);
          const tone = FILL[n.tone ?? "mute"];
          return (
            <g key={n.id} data-node={n.id} style={{ opacity: shown(n.id) ? 1 : 0.28, transition: "opacity .5s" }}>
              {n.note && <title>{n.note}</title>}
              {now && <rect x={g.x - 4} y={g.y - 4} width={g.w + 8} height={g.h + 8} rx={12} fill="none" stroke="var(--info)" strokeWidth={2} opacity={0.5}><animate attributeName="opacity" values="0.15;0.7;0.15" dur="1.6s" repeatCount="indefinite" /></rect>}
              <rect x={g.x} y={g.y} width={g.w} height={g.h} rx={9} fill="var(--panel)" stroke={tone} strokeWidth={now ? 2.4 : 1.5} />
              <rect x={g.x} y={g.y} width={5} height={g.h} rx={2} fill={tone} />
              <text x={g.x + g.w / 2 + 2} y={g.y + g.h / 2 + 4} textAnchor="middle" fontSize={12.5} fontWeight={now ? 600 : 500} fill="var(--ink)">{clip(n.label, 26)}</text>
            </g>
          );
        })}
      </svg>
      {cur && <Player p={p} n={steps.length} label={t("art.stepOf", { n: p.i + 1, of: steps.length })} note={cur.note} t={t} />}
    </div>
  );
}

function PageBlock({ b, target, clicked }: { b: Frame["blocks"][number]; target: boolean; clicked: boolean }) {
  const ring = target && clicked ? "ring-2 ring-info ring-offset-2 ring-offset-panel" : "";
  const common = { "data-cursor-target": target ? "true" : undefined } as const;
  if (b.type === "heading") return <h4 {...common} className={`text-base font-semibold ${ring}`}>{b.text}</h4>;
  if (b.type === "button") return <span {...common} className={`inline-flex rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-ink transition-transform ${clicked && target ? "scale-95" : ""} ${ring}`}>{b.text}</span>;
  if (b.type === "input") return <span {...common} className={`block w-full max-w-xs rounded-md border border-line-strong px-3 py-1.5 text-sm text-faint ${ring}`}>{b.text}</span>;
  if (b.type === "link") return <span {...common} className={`text-sm text-accent-text underline ${ring}`}>{b.text}</span>;
  if (b.type === "image") return <span {...common} className={`flex h-20 w-full max-w-sm items-center justify-center rounded-md bg-raised text-xs text-mute ${ring}`}>▧ {b.text}</span>;
  if (b.type === "list")
    return (
      <ul {...common} className={`list-disc pl-5 text-sm ${ring}`}>
        {b.text.split(/\s*;\s*|\n/).filter((x) => x !== "").map((x, k) => <li key={k}>{x}</li>)}
      </ul>
    );
  return <p {...common} className={`text-sm text-mute ${ring}`}>{b.text}</p>;
}

/** One screen of the story: a browser window — the address typed in, the page, the cursor going to its target and clicking. */
function BrowserMock({ f, large }: { f: Frame; large: boolean }) {
  const page = useRef<HTMLDivElement | null>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [clicked, setClicked] = useState(false);
  useLayoutEffect(() => {
    if (f.cursor === undefined || !page.current) return;
    const el = page.current.querySelector<HTMLElement>('[data-cursor-target="true"]');
    if (!el) return;
    const box = page.current.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const go = setTimeout(() => setAt({ x: r.left - box.left + Math.min(r.width / 2, 60), y: r.top - box.top + r.height / 2 }), 900);
    const click = setTimeout(() => setClicked(true), 1900);
    return () => {
      clearTimeout(go);
      clearTimeout(click);
    };
  }, [f]);
  return (
    <div className="overflow-hidden rounded-lg border border-line-strong bg-panel shadow-sm" style={{ animation: "hv-in .35s ease-out both" }}>
      <div className="flex items-center gap-2 border-b border-line bg-raised px-3 py-2">
        <span aria-hidden="true" className="flex gap-1"><span className="size-2.5 rounded-full bg-bad/70" /><span className="size-2.5 rounded-full bg-warn/70" /><span className="size-2.5 rounded-full bg-ok/70" /></span>
        <span aria-hidden="true" className="text-xs text-faint">‹ › ↻</span>
        <span className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-canvas px-2 py-1 font-mono text-xs">
          <span aria-hidden="true" className="text-faint">⌕</span>
          <span className="inline-block overflow-hidden whitespace-nowrap align-bottom" style={{ maxWidth: `${f.url.length + 1}ch`, animation: `hv-type .8s steps(${Math.max(1, f.url.length)}) both` }}>{f.url}</span>
        </span>
        {f.title && <span className="hidden max-w-[10rem] truncate rounded-t-md bg-canvas px-2 py-0.5 text-[11px] text-mute sm:inline">{f.title}</span>}
      </div>
      <div ref={page} className={`relative space-y-3 px-5 py-4 ${large ? "min-h-72" : "min-h-40"}`}>
        {f.blocks.map((b, k) => <div key={k} style={{ animation: `hv-in .4s ease-out ${0.5 + k * 0.08}s both` }}><PageBlock b={b} target={k === f.cursor} clicked={clicked} /></div>)}
        {f.cursor !== undefined && (
          <span aria-hidden="true" className="pointer-events-none absolute left-0 top-0" style={{ transform: `translate(${at?.x ?? 8}px, ${at?.y ?? 8}px)`, transition: "transform .9s cubic-bezier(.22,.8,.2,1)" }}>
            {clicked && <span className="absolute -left-3 -top-3 size-6 rounded-full bg-info" style={{ animation: "hv-click .6s ease-out both" }} />}
            <svg width="18" height="22" viewBox="0 0 18 22" className="relative drop-shadow"><path d="M1 1 L1 17 L5.5 13 L8.5 20 L11 19 L8 12 L14 12 Z" fill="var(--ink)" stroke="var(--canvas)" strokeWidth="1.2" /></svg>
          </span>
        )}
      </div>
    </div>
  );
}

export function StoryView({ spec, large = false }: { spec: Story; large?: boolean }) {
  const t = useT();
  const p = usePlayer(spec.frames.length, 4200);
  const f = spec.frames[p.i];
  if (!f) return null;
  return (
    <div>
      <style>{KEYFRAMES}</style>
      {f.browser ? <BrowserMock key={p.i} f={f.browser} large={large} /> : (
        <div key={p.i} className="flex min-h-32 items-center justify-center rounded-lg border border-dashed border-line px-6 py-8 text-center text-lg font-medium" style={{ animation: "hv-in .4s ease-out both" }}>{f.caption}</div>
      )}
      <Player p={p} n={spec.frames.length} label={`${p.i + 1} / ${spec.frames.length}`} note={f.caption} {...(f.note ? { sub: f.note } : {})} t={t} />
    </div>
  );
}

export function DocView({ spec, large = false }: { spec: Doc; large?: boolean }) {
  return large ? <Markdown src={spec.markdown} className="text-[15px]" /> : (
    <div className="relative max-h-72 overflow-hidden">
      <Markdown src={spec.markdown} className="text-sm" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-panel" />
    </div>
  );
}

/**
 * The document of the frame live HTML runs in: its CSP comes first and lets nothing load from the network (no fetch,
 * no images or fonts from a host, no forms, no frames); the frame itself is sandboxed with scripts only — an opaque
 * origin with no access to Harnova's page, cookies or storage.
 */
export function htmlFrameDoc(html: string): string {
  const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'";
  // D-903: after the model's html, the frame tells its height to the page (one message, a number; nothing else leaves).
  // A frame just put in the page may measure before its first layout (live test: 0), so it tells again after load.
  const size = `<script>(function(){var b=document.body;var s=function(){parent.postMessage({ harnovaFrame: "height", h: b.getBoundingClientRect().height + 26 }, "*")};new ResizeObserver(s).observe(b);addEventListener("load",function(){s();requestAnimationFrame(s);[100,500,1500].forEach(function(t){setTimeout(s,t)})});s()})()</script>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:12px;font:14px/1.5 system-ui,sans-serif;color:#1d1d1f;background:#fff}</style></head><body>${html}${size}</body></html>`;
}

/** D-903: the height a frame asked for — only our message with a finite number, clamped (inline ≤ 900 px, large ≤ 2400 px) */
export function frameHeight(data: unknown, large: boolean): number | null {
  if (typeof data !== "object" || data === null) return null;
  const m = data as { harnovaFrame?: unknown; h?: unknown };
  if (m.harnovaFrame !== "height" || typeof m.h !== "number" || !Number.isFinite(m.h)) return null;
  return Math.min(large ? 2400 : 900, Math.max(120, Math.ceil(m.h)));
}

export function HtmlFrame({ spec, large = false }: { spec: Html; large?: boolean }) {
  const t = useT();
  const frame = useRef<HTMLIFrameElement>(null);
  const [h, setH] = useState<number | null>(null);
  useEffect(() => {
    // only the message of this frame's own window counts (an opaque origin, so the source is how we know it)
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const next = frameHeight(e.data, large);
      if (next !== null) setH(next);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [large]);
  return (
    <div>
      <iframe ref={frame} title={spec.title} sandbox="allow-scripts" srcDoc={htmlFrameDoc(spec.html)} referrerPolicy="no-referrer" style={h !== null ? { height: h } : undefined} className={`w-full rounded-md border border-line bg-white ${h !== null ? "" : large ? "h-[62vh]" : "h-72"}`} />
      <p className="mt-1 text-[10px] text-faint">{t("art.htmlNote")}</p>
    </div>
  );
}

/** A client boundary: the server passes only data (the spec), never the translator (a function); each part reads it itself. */
export function DynamicView({ spec, large = false }: { spec: VisualSpec; large?: boolean }) {
  if (spec.kind === "diagram") return <DiagramView spec={spec} large={large} />;
  if (spec.kind === "story") return <StoryView spec={spec} large={large} />;
  if (spec.kind === "doc") return <DocView spec={spec} large={large} />;
  if (spec.kind === "html") return <HtmlFrame spec={spec} large={large} />;
  return null;
}

export function OpenLarge({ spec }: { spec: VisualSpec }) {
  const t = useT();
  return <button type="button" className="rounded-md border border-line px-2 py-0.5 text-[11px] font-normal text-mute hover:border-line-strong hover:text-ink" onClick={() => openVisual(spec)}>{t("art.open")}</button>;
}

/** The side panel: the one visual opened large, beside whatever page is open (Escape or ✕ closes it). */
export function VisualDock() {
  const t = useT();
  const spec = useSyncExternalStore(subscribeVisual, visualNow, noVisual);
  useEffect(() => {
    if (!spec) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") openVisual(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [spec]);
  if (!spec) return null;
  return (
    <aside aria-label={spec.title} data-visual-dock="" className="fixed inset-y-0 right-0 z-50 flex w-[min(46rem,100vw)] flex-col border-l border-line-strong bg-panel shadow-2xl" style={{ animation: "hv-in .25s ease-out both" }}>
      <style>{KEYFRAMES}</style>
      <div className="flex items-center gap-3 border-b border-line px-5 py-3">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{spec.title}</h2>
        <button type="button" aria-label={t("art.close")} className="flex size-8 items-center justify-center rounded-md text-mute hover:bg-raised hover:text-ink" onClick={() => openVisual(null)}>✕</button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4"><DynamicView spec={spec} large /></div>
    </aside>
  );
}
