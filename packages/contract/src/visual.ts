import { z } from "zod";

// D-900 (Simo 3.12.2026: "while a task runs Harnova must feel alive"): a visual object is DATA. The app (its own
// artifacts of a task) or a model (the agent, the interviewer, Nova) describes it as one of a few kinds; the app draws it
// with its own components. The one kind that carries markup, `svg`, is drawn only inside a sandboxed iframe (no scripts,
// no network: CSP default-src 'none'), never into the page. A model writes one as a fenced block (VISUAL_FENCE) with JSON.

export const VISUAL_FENCE = "harnova-visual";
export const VISUAL_SVG_MAX = 20_000;

const Title = z.string().trim().min(1).max(120);
const Label = z.string().trim().min(1).max(80);
const Note = z.string().trim().max(120);
const Num = z.number().finite().nonnegative();

export const VisualTone = z.enum(["ok", "bad", "warn", "info", "mute"]);
export type VisualTone = z.infer<typeof VisualTone>;

/** done · now (what is being done) · next (what comes) · fail · skip (not part of this run) */
export const VisualStepState = z.enum(["done", "now", "you", "next", "fail", "skip"]);
export type VisualStepState = z.infer<typeof VisualStepState>;

const Steps = z
  .object({ kind: z.literal("steps"), title: Title, steps: z.array(z.object({ label: Label, state: VisualStepState, note: Note.optional() }).strict()).min(1).max(12) })
  .strict();

const Bars = z
  .object({
    kind: z.literal("bars"),
    title: Title,
    unit: z.string().trim().max(24).optional(),
    bars: z.array(z.object({ label: Label, value: Num, max: Num.optional(), tone: VisualTone.optional(), note: Note.optional() }).strict()).min(1).max(24),
  })
  .strict();

const Span = z
  .object({ lane: z.string().trim().min(1).max(24), label: z.string().trim().max(120), start_s: Num, end_s: Num, tone: VisualTone.optional() })
  .strict()
  .refine((s) => s.end_s >= s.start_s, { message: "end_s before start_s" });
const Timeline = z.object({ kind: z.literal("timeline"), title: Title, spans: z.array(Span).min(1).max(300) }).strict();

const Grid = z
  .object({ kind: z.literal("grid"), title: Title, cells: z.array(z.object({ label: Label, tone: VisualTone, note: Note.optional() }).strict()).min(1).max(64) })
  .strict();

const Metrics = z
  .object({ kind: z.literal("metrics"), title: Title, items: z.array(z.object({ label: Label, value: z.string().trim().min(1).max(40), hint: Note.optional() }).strict()).min(1).max(8) })
  .strict();

/** one <svg> element and nothing around it; drawn only in a sandboxed iframe (the app never puts it into the page) */
const Svg = z
  .object({
    kind: z.literal("svg"),
    title: Title,
    svg: z.string().trim().max(VISUAL_SVG_MAX).regex(/^<svg[\s>][\s\S]*<\/svg>$/i, "one <svg> element"),
  })
  .strict();

export const VisualSpec = z.discriminatedUnion("kind", [Steps, Bars, Timeline, Grid, Metrics, Svg]);
export type VisualSpec = z.infer<typeof VisualSpec>;

export type VisualPart = { kind: "text"; text: string } | { kind: "visual"; spec: VisualSpec } | { kind: "bad"; error: string };

const FENCE_RE = new RegExp("```" + VISUAL_FENCE + "[ \\t]*\\n([\\s\\S]*?)\\n```", "g");

/** A model's text → its plain parts and its visual objects, in order. A fence that does not parse is a "bad" part. */
export function splitVisuals(text: string): VisualPart[] {
  const out: VisualPart[] = [];
  let last = 0;
  for (const m of text.matchAll(FENCE_RE)) {
    const at = m.index;
    if (at > last) out.push({ kind: "text", text: text.slice(last, at) });
    last = at + m[0].length;
    let raw: unknown;
    try {
      raw = JSON.parse(m[1] ?? "");
    } catch {
      out.push({ kind: "bad", error: "not JSON" });
      continue;
    }
    const p = VisualSpec.safeParse(raw);
    out.push(p.success ? { kind: "visual", spec: p.data } : { kind: "bad", error: p.error.issues[0]?.message ?? "invalid" });
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out.length === 0 ? [{ kind: "text", text }] : out;
}
