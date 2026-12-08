import { splitVisuals } from "@mandat/contract";
import type { VisualSpec, VisualStepState, VisualTone } from "@mandat/contract";
import type { T } from "../i18n/t";
import { stepKey } from "../lib/run-artifacts";
import type { Artifact, RunArtifacts } from "../lib/run-artifacts";
import { Markdown } from "./markdown";
import { DynamicView, OpenLarge } from "./visual-live";

/** D-901: the kinds drawn live (a client part) and offered large in the side panel */
export const DYNAMIC = new Set<VisualSpec["kind"]>(["doc", "diagram", "story", "html"]);

// D-900: the run drawn as it happens — the seven steps with what is being done now and what comes, and the artifacts
// (visual objects) each step leaves. Every artifact is a VisualSpec (packages/contract visual.ts): the app's own and a
// model's are drawn by the same parts. No hooks: the live views (live-task, conversation) re-render these with new data.

const CELL: Record<VisualTone, string> = {
  ok: "border-ok bg-ok-soft text-ok",
  bad: "border-bad bg-bad-soft text-bad",
  warn: "border-warn bg-warn-soft text-warn",
  info: "border-info bg-info-soft text-info",
  mute: "border-line bg-raised text-mute",
};
const FILL: Record<VisualTone, string> = { ok: "var(--ok)", bad: "var(--bad)", warn: "var(--warn)", info: "var(--info)", mute: "var(--line-strong)" };
const BAR: Record<VisualTone, string> = { ok: "bg-ok", bad: "bg-bad", warn: "bg-warn", info: "bg-info", mute: "bg-line-strong" };

const STEP_RING: Record<VisualStepState, string> = {
  done: "border-ok text-ok",
  now: "border-info text-info shadow-[0_0_0_4px_var(--info-soft)]",
  you: "border-warn bg-warn text-canvas shadow-[0_0_0_4px_var(--warn-soft)]",
  next: "border-line-strong text-faint",
  fail: "border-bad text-bad",
  skip: "border-dashed border-line text-faint",
};
const STEP_MARK: Record<VisualStepState, string> = { done: "✓", now: "▸", you: "◆", next: "", fail: "✕", skip: "–" };

/** One line: what is being done now (or waits on the person), and what comes next. */
export function RunNow({ run, t }: { run: RunArtifacts; t: T }) {
  const now = run.now ? run.flow.find((s) => s.id === run.now) : undefined;
  const failed = run.flow.find((s) => s.state === "fail");
  let text: string;
  let tone: VisualTone;
  if (now) {
    text = t(now.state === "you" ? "art.you" : "art.now", { step: t(stepKey(now.id)) }) + (now.note ? ` — ${now.note}` : "");
    tone = now.state === "you" ? "warn" : "info";
  } else if (failed) {
    text = t("art.stopped", { step: t(stepKey(failed.id)) });
    tone = "bad";
  } else {
    text = t("art.finished");
    tone = "ok";
  }
  return (
    <p role="status" data-run-now={run.now ?? ""} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
      <span aria-hidden="true" className="relative inline-flex size-2.5">
        {now && now.state === "now" && <span className="absolute inset-0 animate-ping rounded-full opacity-60" style={{ background: FILL[tone] }} />}
        <span className="relative inline-block size-2.5 rounded-full" style={{ background: FILL[tone] }} />
      </span>
      <span className="font-medium">{text}</span>
      {run.next && <span className="text-mute">· {t("art.next", { step: t(stepKey(run.next)) })}</span>}
    </p>
  );
}

/** The seven steps on one track, the current one marked, a fact under each, and the line of what is now / next. */
export function RunFlow({ run, t }: { run: RunArtifacts; t: T }) {
  return (
    <section aria-label={t("art.title")} data-run-flow="" className="space-y-2">
      <RunNow run={run} t={t} />
      <ol className="grid grid-cols-7 gap-1">
        {run.flow.map((s, i) => (
          <li key={s.id} aria-current={s.id === run.now ? "step" : undefined} className="relative flex min-w-0 flex-col items-center gap-1 text-center">
            {i > 0 && <span aria-hidden="true" className={`absolute right-1/2 top-[11px] h-0.5 w-full ${run.flow[i - 1]?.state === "done" ? "bg-ok" : "bg-line"}`} />}
            <span className={`relative z-10 flex size-6 items-center justify-center rounded-full border-2 bg-canvas text-[11px] font-semibold ${STEP_RING[s.state]} ${s.state === "now" ? "motion-safe:animate-pulse" : ""}`}>
              <span aria-hidden="true">{STEP_MARK[s.state]}</span>
            </span>
            <span className={`w-full truncate text-[11px] font-medium leading-tight ${s.state === "skip" || s.state === "next" ? "text-mute" : ""}`}>{t(stepKey(s.id))}</span>
            <span className="w-full truncate text-[10px] leading-tight text-faint" title={s.note}>
              <span className="sr-only">{t(`art.state.${s.state}`)}{s.note ? " · " : ""}</span>
              {s.note ?? (s.state === "skip" ? "—" : "")}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

const DOT: Record<VisualStepState, string> = { done: "bg-ok", now: "bg-info motion-safe:animate-pulse", you: "bg-warn", next: "bg-line-strong", fail: "bg-bad", skip: "bg-line" };

/** The seven steps as dots (the board's cards): the label says what is now. */
export function RunDots({ run, t }: { run: RunArtifacts; t: T }) {
  const now = run.now ? run.flow.find((s) => s.id === run.now) : undefined;
  const label = now ? t(now.state === "you" ? "art.you" : "art.now", { step: t(stepKey(now.id)) }) : run.flow.some((s) => s.state === "fail") ? t("art.stopped", { step: t(stepKey(run.flow.find((s) => s.state === "fail")?.id ?? "sandbox")) }) : t("art.finished");
  return (
    <span role="img" aria-label={label} title={label} className="inline-flex items-center gap-0.5">
      {run.flow.map((s) => <span key={s.id} data-dot={s.state} className={`inline-block h-1.5 w-2 rounded-full ${DOT[s.state]}`} />)}
    </span>
  );
}

function Bars({ spec }: { spec: Extract<VisualSpec, { kind: "bars" }> }) {
  const top = Math.max(1, ...spec.bars.map((b) => b.max ?? b.value));
  return (
    <ul className="space-y-2">
      {spec.bars.map((b, k) => {
        const max = b.max ?? top;
        const pct = max > 0 ? Math.round((Math.min(b.value, max) / max) * 100) : 0;
        return (
          <li key={k} className="text-xs">
            <div className="flex items-baseline justify-between gap-2">
              <span>{b.label}</span>
              <span className="font-mono text-mute">{b.max !== undefined ? `${b.value}/${b.max}` : b.value}{spec.unit ? ` ${spec.unit}` : ""}</span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-raised">
              <div className={`h-full rounded-full transition-[width] duration-700 ${BAR[b.tone ?? "info"]}`} style={{ width: `${pct}%` }} />
            </div>
            {b.note && <p className="mt-0.5 text-[11px] text-mute">{b.note}</p>}
          </li>
        );
      })}
    </ul>
  );
}

const fmtS = (n: number): string => (n >= 10 ? String(Math.round(n)) : String(Math.round(n * 10) / 10));

function Timeline({ spec, t }: { spec: Extract<VisualSpec, { kind: "timeline" }>; t: T }) {
  const lanes = [...new Set(spec.spans.map((s) => s.lane))].slice(0, 10);
  const end = Math.max(1, ...spec.spans.map((s) => s.end_s));
  const W = 900;
  const L = 96;
  const ROW = 18;
  const H = lanes.length * ROW + 18;
  const x = (s: number): number => L + (s / end) * (W - L - 6);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto max-h-56 w-full" role="img" aria-label={spec.title}>
      {lanes.map((lane, i) => (
        <g key={lane}>
          <line x1={L} x2={W - 6} y1={i * ROW + ROW / 2} y2={i * ROW + ROW / 2} stroke="var(--line)" strokeWidth={1} />
          <text x={L - 6} y={i * ROW + ROW / 2 + 4} textAnchor="end" fontSize={10} fill="var(--mute)" fontFamily="var(--font-mono)">{lane.slice(0, 12)}</text>
        </g>
      ))}
      {spec.spans.map((s, k) => {
        const row = lanes.indexOf(s.lane);
        if (row < 0) return null;
        const w = Math.max(3, x(s.end_s) - x(s.start_s));
        return (
          <rect key={k} x={x(s.start_s)} y={row * ROW + 4} width={w} height={ROW - 8} rx={3} fill={FILL[s.tone ?? "info"]} opacity={0.85}
            className={s.tone === "info" ? "motion-safe:animate-pulse" : undefined}>
            <title>{`${s.lane} · ${s.label} · ${t("art.seconds", { n: fmtS(s.end_s - s.start_s) })}`}</title>
          </rect>
        );
      })}
      <text x={L} y={H - 3} fontSize={10} fill="var(--faint)">0</text>
      <text x={W - 6} y={H - 3} fontSize={10} fill="var(--faint)" textAnchor="end">{t("art.seconds", { n: fmtS(end) })}</text>
    </svg>
  );
}

function Grid({ spec }: { spec: Extract<VisualSpec, { kind: "grid" }> }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {spec.cells.map((c, k) => (
        <li key={k} title={c.note} className={`flex min-w-14 flex-col rounded-md border px-2 py-1 ${CELL[c.tone]}`}>
          <span className="font-mono text-xs font-semibold">{c.label}</span>
          {c.note && <span className="max-w-[11rem] text-[10px] leading-tight opacity-90">{c.note}</span>}
        </li>
      ))}
    </ul>
  );
}

function Metrics({ spec }: { spec: Extract<VisualSpec, { kind: "metrics" }> }) {
  return (
    <dl className="grid grid-cols-2 gap-1.5">
      {spec.items.map((m, k) => (
        <div key={k} className="rounded-md bg-raised px-2.5 py-1.5">
          <dt className="text-[11px] text-mute">{m.label}</dt>
          <dd className="font-mono text-sm">{m.value}</dd>
          {m.hint && <dd className="text-[10px] text-faint">{m.hint}</dd>}
        </div>
      ))}
    </dl>
  );
}

function Steps({ spec, t }: { spec: Extract<VisualSpec, { kind: "steps" }>; t: T }) {
  return (
    <ol className="flex flex-wrap gap-1.5">
      {spec.steps.map((s, k) => (
        <li key={k} aria-current={s.state === "now" ? "step" : undefined} className="flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-xs">
          <span aria-hidden="true" className={`flex size-4 items-center justify-center rounded-full border-2 text-[9px] ${STEP_RING[s.state]}`}>{STEP_MARK[s.state]}</span>
          <span>{s.label}</span>
          <span className="sr-only">{t(`art.state.${s.state}`)}</span>
          {s.note && <span className="text-mute">· {s.note}</span>}
        </li>
      ))}
    </ol>
  );
}

/**
 * The document of the frame a model's svg is drawn in. The frame is sandboxed with no permission at all (no scripts, an
 * opaque origin), its CSP lets nothing load but the drawing itself, and the drawing is an image — an svg image runs no
 * script, fetches nothing and has no links. Data, never code.
 */
export function svgFrameDoc(svg: string): string {
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>html,body{margin:0;height:100%;background:transparent}body{display:flex;align-items:center;justify-content:center}img{max-width:100%;max-height:100%}</style></head><body><img alt="" src="${src.replace(/"/g, "%22")}"></body></html>`;
}

function SvgFrame({ spec, t }: { spec: Extract<VisualSpec, { kind: "svg" }>; t: T }) {
  return (
    <div>
      <iframe title={spec.title} sandbox="" srcDoc={svgFrameDoc(spec.svg)} referrerPolicy="no-referrer" loading="lazy" className="pointer-events-none h-56 w-full rounded-md border border-line bg-panel" />
      <p className="mt-1 text-[10px] text-faint">{t("art.svgNote")}</p>
    </div>
  );
}

export function VisualCard({ spec, t, from, still = false }: { spec: VisualSpec; t: T; /** a model sent it */ from?: "model"; /** D-1053: no landing animation */ still?: boolean }) {
  return (
    <figure data-visual={spec.kind} className={`${still ? "" : "land "}min-w-0 rounded-xl border border-line bg-panel px-3 py-2.5`}>
      <figcaption className="mb-2 flex items-baseline justify-between gap-2 text-xs font-medium text-mute">
        <span>{spec.title}</span>
        <span className="flex items-center gap-2">
          {from === "model" && <span className="text-[10px] font-normal text-faint">{t("art.fromModel")}</span>}
          {DYNAMIC.has(spec.kind) && <OpenLarge spec={spec} />}
        </span>
      </figcaption>
      {spec.kind === "bars" ? <Bars spec={spec} />
        : spec.kind === "timeline" ? <Timeline spec={spec} t={t} />
        : spec.kind === "grid" ? <Grid spec={spec} />
        : spec.kind === "metrics" ? <Metrics spec={spec} />
        : spec.kind === "steps" ? <Steps spec={spec} t={t} />
        : spec.kind === "svg" ? <SvgFrame spec={spec} t={t} />
        : <DynamicView spec={spec} />}
    </figure>
  );
}

/** The artifacts of a run, in the order their steps were reached; a new one lands with the accent flash. */
export function ArtifactGrid({ artifacts, t, still = false }: { artifacts: readonly Artifact[]; t: T; still?: boolean }) {
  if (artifacts.length === 0) return null;
  return (
    <div data-artifacts="" className="grid gap-3 sm:grid-cols-2">
      {artifacts.map((a) => (
        <div key={a.id} data-artifact={a.id} data-step={a.step} className={a.spec.kind === "timeline" ? "sm:col-span-2" : undefined}>
          <VisualCard spec={a.spec} t={t} still={still} />
        </div>
      ))}
    </div>
  );
}

/** A model's words with its visual objects drawn in place (a fenced VISUAL_FENCE block of JSON, D-900). */
export function ModelText({ src, t, className = "" }: { src: string; t: T; className?: string }) {
  const parts = splitVisuals(src);
  if (parts.length === 1 && parts[0]?.kind === "text") return <Markdown src={src} className={className} />;
  return (
    <div className={`space-y-3 ${className}`}>
      {parts.map((p, k) =>
        p.kind === "text" ? (p.text.trim() !== "" ? <Markdown key={k} src={p.text} /> : null)
          : p.kind === "visual" ? <VisualCard key={k} spec={p.spec} t={t} from="model" />
          : <p key={k} role="note" className="rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">{t("art.bad")}</p>,
      )}
    </div>
  );
}
