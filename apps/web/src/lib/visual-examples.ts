import { VISUAL_FENCE } from "@mandat/contract";
import type { VisualSpec } from "@mandat/contract";

// D-901: what a model may send, written as a model would (the gallery at /visuals shows them drawn). Data only.
export const VISUAL_EXAMPLES: readonly VisualSpec[] = [
  {
    kind: "diagram",
    title: "How Harnova checks a task",
    nodes: [
      { id: "task", label: "Your task", tone: "info" },
      { id: "interview", label: "Interview" },
      { id: "spec", label: "Spec (criteria)" },
      { id: "oracle", label: "Hidden tests", tone: "warn", note: "Written by another agent; red on the old code" },
      { id: "sandbox", label: "Agent in a sandbox", tone: "info", note: "No keys, no network but its model" },
      { id: "recheck", label: "Recheck in a new box" },
      { id: "verdict", label: "Verdict", tone: "ok", note: "VERIFIED / FAILED / UNKNOWN" },
      { id: "ledger", label: "Ledger (hash chain)" },
    ],
    edges: [
      { from: "task", to: "interview" },
      { from: "interview", to: "spec" },
      { from: "spec", to: "oracle", label: "criteria" },
      { from: "oracle", to: "sandbox" },
      { from: "sandbox", to: "recheck", label: "diff" },
      { from: "recheck", to: "verdict" },
      { from: "verdict", to: "ledger" },
      { from: "verdict", to: "sandbox", label: "FAILED: again" },
    ],
    steps: [
      { note: "You say what you want", nodes: ["task"] },
      { note: "Harnova asks until every criterion can be checked", nodes: ["interview", "spec"], edges: [0, 1] },
      { note: "Another agent writes hidden tests; they must fail on the old code", nodes: ["oracle"], edges: [2] },
      { note: "The agent works in a closed sandbox and never sees those tests", nodes: ["sandbox"], edges: [3] },
      { note: "A new box runs every check on the change", nodes: ["recheck"], edges: [4] },
      { note: "The verdict, and a line in the hash chain", nodes: ["verdict", "ledger"], edges: [5, 6] },
    ],
  },
  {
    kind: "story",
    title: "How the agent opens the browser",
    frames: [
      { caption: "It starts the shop's dev server", note: "npm run dev → http://localhost:5173 (inside the sandbox)" },
      {
        caption: "It opens the shop and finds the product",
        browser: { url: "http://localhost:5173/", title: "Tea & Mug", blocks: [{ type: "heading", text: "Tea & Mug shop" }, { type: "input", text: "Search products…" }, { type: "list", text: "Green tea — 4.50 €; Black tea — 3.90 €; Mug — 12.00 €" }, { type: "button", text: "Add green tea to cart" }], cursor: 3 },
      },
      {
        caption: "The cart shows one item and the right total",
        browser: { url: "http://localhost:5173/cart", title: "Cart", blocks: [{ type: "heading", text: "Cart" }, { type: "text", text: "1 item · Green tea × 1" }, { type: "text", text: "Total: 4.50 €" }, { type: "button", text: "Checkout" }], cursor: 2 },
      },
      { caption: "It takes a screenshot for the check", note: "The UI check (D12) looks at the console, the network and the picture" },
    ],
  },
  {
    kind: "doc",
    title: "The plan, as a document",
    markdown: [
      "# Cart total in euro and lev",
      "",
      "## What changes",
      "- `formatDual(amount)` shows a price as **4.50 € / 8.80 BGN**",
      "- The cart total uses it; nothing else changes.",
      "",
      "## How we know it is done",
      "1. Hidden tests for each criterion — red on today's code.",
      "2. The agent's change makes them green.",
      "3. Mutation: every changed line, broken on purpose, must fail a test.",
      "",
      "## Out of scope",
      "- Rounding rules of other currencies.",
    ].join("\n"),
  },
  {
    kind: "html",
    title: "Try it: the cart total",
    html: [
      "<style>button{font:inherit;padding:4px 10px;margin:0 4px;border-radius:6px;border:1px solid #bbb;background:#f6f6f6;cursor:pointer}.row{display:flex;align-items:center;gap:8px;margin:6px 0}.total{font-size:22px;font-weight:600;margin-top:10px}</style>",
      '<div class="row">Green tea 4.50 € <button id="m">−</button><b id="q">1</b><button id="p">+</button></div>',
      '<div class="total" id="t"></div>',
      "<script>let q=1;const r=()=>{document.getElementById('q').textContent=q;const e=q*4.5;document.getElementById('t').textContent='Total: '+e.toFixed(2)+' € / '+(e*1.95583).toFixed(2)+' BGN'};",
      "document.getElementById('p').onclick=()=>{q++;r()};document.getElementById('m').onclick=()=>{q=Math.max(0,q-1);r()};r();</script>",
    ].join(""),
  },
  {
    kind: "steps",
    title: "Where the work is",
    steps: [{ label: "Interview", state: "done" }, { label: "Spec", state: "done" }, { label: "Hidden tests", state: "done", note: "9 red" }, { label: "Sandbox", state: "now", note: "unit 2 of 3" }, { label: "Recheck", state: "next" }, { label: "Verdict", state: "next" }],
  },
  {
    kind: "bars",
    title: "Hidden tests: red → green",
    bars: [{ label: "On the old code", value: 0, max: 9, tone: "bad" }, { label: "After unit 1", value: 4, max: 9, tone: "info" }, { label: "After unit 2", value: 9, max: 9, tone: "ok" }],
  },
];

/** A model's reply with one example in it, as it would arrive (words, then the fenced block). */
export function exampleReply(spec: VisualSpec): string {
  return `Here it is:\n\n\`\`\`${VISUAL_FENCE}\n${JSON.stringify(spec, null, 2)}\n\`\`\``;
}
