import { z } from "zod";
import { CHAT_SAY_MAX } from "./conversation.js";

// D-900 (Simo 3.12.2026: "while a task runs Harnova must feel alive"): a visual object is DATA. The app (its own
// artifacts of a task) or a model (the agent, the interviewer, Nova) describes it as one of a few kinds; the app draws it
// with its own components. The one kind that carries markup, `svg`, is drawn only inside a sandboxed iframe (no scripts,
// no network: CSP default-src 'none'), never into the page. A model writes one as a fenced block (VISUAL_FENCE) with JSON.

export const VISUAL_FENCE = "harnova-visual";
export const VISUAL_SVG_MAX = 20_000;
export const VISUAL_HTML_MAX = 40_000;
export const VISUAL_DOC_MAX = 20_000;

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

// ── D-901: dynamic visuals (a document, a diagram played step by step, a story of screens, live HTML) ──

/** a long text the model writes as a document (markdown; drawn by the app's own renderer, never as HTML) */
const Doc = z.object({ kind: z.literal("doc"), title: Title, markdown: z.string().trim().min(1).max(VISUAL_DOC_MAX) }).strict();

const NodeId = z.string().trim().regex(/^[A-Za-z0-9_.-]{1,40}$/);
/** boxes and arrows the app lays out itself; `steps` light parts of it one after another, each with a line */
const Diagram = z
  .object({
    kind: z.literal("diagram"),
    title: Title,
    direction: z.enum(["right", "down"]).optional(),
    nodes: z.array(z.object({ id: NodeId, label: Label, tone: VisualTone.optional(), note: Note.optional() }).strict()).min(1).max(40),
    edges: z.array(z.object({ from: NodeId, to: NodeId, label: z.string().trim().max(40).optional() }).strict()).max(80),
    steps: z.array(z.object({ note: Note.min(1), nodes: z.array(NodeId).max(40), edges: z.array(z.number().int().nonnegative()).max(80).optional() }).strict()).max(20).optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    const ids = new Set<string>();
    for (const n of d.nodes) {
      if (ids.has(n.id)) ctx.addIssue({ code: "custom", message: `node ${n.id} twice` });
      ids.add(n.id);
    }
    for (const e of d.edges) if (!ids.has(e.from) || !ids.has(e.to)) ctx.addIssue({ code: "custom", message: `edge ${e.from} → ${e.to}: no such node` });
    for (const s of d.steps ?? []) {
      for (const n of s.nodes) if (!ids.has(n)) ctx.addIssue({ code: "custom", message: `step names no node ${n}` });
      for (const i of s.edges ?? []) if (i >= d.edges.length) ctx.addIssue({ code: "custom", message: `step names no edge ${i}` });
    }
  });

const Block = z.object({ type: z.enum(["heading", "text", "button", "input", "link", "image", "list"]), text: z.string().trim().max(200) }).strict();
/** a screen of a browser the story shows: its address, title and blocks; the cursor goes to one block and clicks */
const BrowserFrame = z.object({ url: z.string().trim().min(1).max(200), title: z.string().trim().max(80).optional(), blocks: z.array(Block).max(16), cursor: z.number().int().nonnegative().optional() }).strict();
/** frames played one after another (a browser opening, a page, a click); each says in one line what happens */
const Story = z
  .object({
    kind: z.literal("story"),
    title: Title,
    frames: z.array(z.object({ caption: Note.min(1), browser: BrowserFrame.optional(), note: z.string().trim().max(400).optional() }).strict()).min(1).max(20),
  })
  .strict()
  .superRefine((s, ctx) => {
    s.frames.forEach((f, i) => {
      const b = f.browser;
      if (b && b.cursor !== undefined && b.cursor >= b.blocks.length) ctx.addIssue({ code: "custom", message: `frame ${i}: cursor on no block` });
    });
  });

/** live HTML the model writes (an interactive widget): only in a sandboxed frame — scripts, no origin, no network */
const Html = z.object({ kind: z.literal("html"), title: Title, html: z.string().trim().min(1).max(VISUAL_HTML_MAX) }).strict();

export const VisualSpec = z.discriminatedUnion("kind", [Steps, Bars, Timeline, Grid, Metrics, Svg, Doc, Diagram, Story, Html]);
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

/**
 * D-901: the lines a model's prompt carries so it knows it may draw (the kinds, the fence, the limits). Plain text; the
 * app validates every block with VisualSpec and draws it with its own parts (`svg` and `html` only in a closed frame).
 */
export function visualPromptHint(): string {
  return [
    `You may show things visually. Put a fenced block \`\`\`${VISUAL_FENCE} with ONE JSON object (no comments) in your reply; the app draws it.`,
    'Kinds: "doc" {title, markdown} a document · "diagram" {title, direction?: "right"|"down", nodes:[{id,label,tone?,note?}], edges:[{from,to,label?}], steps?:[{note, nodes:[ids], edges?:[edge indexes]}]} boxes and arrows played step by step ·',
    '"story" {title, frames:[{caption, note?, browser?:{url,title?,blocks:[{type:"heading"|"text"|"button"|"input"|"link"|"image"|"list",text}],cursor?:block index}}]} screens shown one after another (e.g. how a browser opens a page and clicks) ·',
    '"steps" {title, steps:[{label,state:"done"|"now"|"you"|"next"|"fail"|"skip",note?}]} · "bars" {title, unit?, bars:[{label,value,max?,tone?}]} · "timeline" {title, spans:[{lane,label,start_s,end_s,tone?}]} ·',
    '"grid" {title, cells:[{label,tone,note?}]} · "metrics" {title, items:[{label,value}]} · "svg" {title, svg:"<svg …>…</svg>"} · "html" {title, html} an interactive widget (no network: inline everything).',
    'tone is "ok"|"bad"|"warn"|"info"|"mute". Use a ready kind when it fits (diagram, story, doc, steps, bars…); for anything else (a chart, a calculator, a simulation, an explainer to play with) build your own "html" widget.',
    `The widget runs in a closed frame: no network and no libraries to load, so inline all CSS and JS; it sizes itself; your whole reply stays under ${CHAT_SAY_MAX} characters. Never put secrets, keys or hidden test contents in a visual.`,
  ].join("\n");
}
