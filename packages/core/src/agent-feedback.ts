import type { Evidence } from "@mandat/contract";

// V2.1 (D-985, PRD 6.2): the one place that decides what an agent learns after a failed attempt. A positive list: a
// detector not named here says nothing. The visible (the agent's own tests, typecheck, lint, the contract) comes back
// as the real output, bounded; hidden tests give only a count (their titles stay with D-711's unit note). Evidence
// marked agent_visible: false never gives more than that count, whatever its data carries. Pure: no I/O.

/** PRD 6.2: the whole feedback is at most 4 KB */
export const FEEDBACK_MAX = 4096;
const MAX_TESTS = 3;
const utf8 = new TextEncoder();
const MAX_COMPILER_LINES = 20;
const MAX_LINE = 240;
const MAX_MESSAGE = 300;

/** a hidden file or folder may never be named, even inside a visible test's message */
const HIDDEN_MARK = /__hidden__/;

const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);
const rec = (x: unknown): Record<string, unknown> => (x !== null && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
// eslint-disable-next-line no-control-regex
const clean = (s: string): string => s.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").replace(/`/g, "'");
const code = (s: string) => `\`${clean(s).slice(0, MAX_LINE)}\``;
/** the first line(s) of a test's message; none when it names a hidden path */
function message(m: unknown): string | null {
  if (typeof m !== "string" || m.length === 0 || HIDDEN_MARK.test(m)) return null;
  const first = clean(m).split("\n").map((l) => l.trim()).filter((l) => l.length > 0).slice(0, 2).join(" ");
  return first.length === 0 ? null : first.slice(0, MAX_MESSAGE);
}
function tests(lead: string, ids: string[], messages: Record<string, unknown>): string[] {
  const shown = ids.filter((id) => !HIDDEN_MARK.test(id)).slice(0, MAX_TESTS);
  const out = shown.map((id) => {
    const m = message(messages[id]);
    return `${lead}: ${code(id)}${m ? ` — ${m}` : ""}`;
  });
  const more = ids.length - shown.length;
  if (more > 0 && shown.length > 0) out.push(`… and ${more} more`);
  return out;
}
function compiler(name: string, output: unknown): string[] {
  if (typeof output !== "string") return [`${name} failed on your change (no output was kept).`];
  const lines = clean(output).split("\n").map((l) => l.trimEnd()).filter((l) => l.length > 0 && !HIDDEN_MARK.test(l)).slice(0, MAX_COMPILER_LINES).map((l) => l.slice(0, MAX_LINE));
  return lines.length === 0 ? [`${name} failed on your change (no output).`] : [`${name} failed on your change:`, "```", ...lines, "```"];
}

/** the parts for one piece of evidence, in the order the agent should fix them */
function parts(e: Evidence): string[] {
  if (e.status !== "fail" && !(e.detector === "D11.mutation" && e.status === "unknown")) return [];
  const d = rec(e.data);
  // D5: the count only (AC-В3); its ids, hashes and any message are hidden whatever the flag says
  if (e.detector === "D5.hidden") {
    const n = strs(d.failed).length;
    return n > 0 ? [`${n} hidden check${n === 1 ? "" : "s"} failed: they test the task's rule, not one input. Re-read the task and fix the rule itself.`] : [];
  }
  if (e.agent_visible === false) return [];
  switch (e.detector) {
    case "D4.contract": {
      const p = strs(d.paths).filter((x) => !HIDDEN_MARK.test(x)).slice(0, 5);
      return p.length > 0 ? [`You changed files outside the task's allowed paths: ${p.map(code).join(", ")}. Undo those changes.`] : [];
    }
    case "D8.static": {
      const out = rec(d.output);
      return strs(d.failed).flatMap((n) => compiler(n, out[n]));
    }
    case "D1.base_tests":
      return tests("An existing test now fails", strs(d.regressions), rec(d.messages));
    case "MUST_PASS":
      return tests("The task's test must pass and does not", strs(d.not_passed), rec(d.messages));
    case "D11.mutation": {
      const sites = (Array.isArray(d.survived) ? d.survived : []).map(rec).flatMap((s) => (typeof s.path === "string" && typeof s.line === "number" && !HIDDEN_MARK.test(s.path) ? [`${s.path}:${s.line}`] : [])).slice(0, 3);
      return sites.length > 0 ? [`No test notices a change at ${sites.map(code).join(", ")}; add a test that pins that behaviour.`] : [];
    }
    default:
      return [];
  }
}

/** the feedback text (empty when nothing is allowed to say); never over `maxBytes` (UTF-8) */
export function agentFeedback(evidence: Evidence[], o: { maxBytes?: number } = {}): string {
  const max = Math.min(o.maxBytes ?? FEEDBACK_MAX, FEEDBACK_MAX);
  const order = ["D4.contract", "D8.static", "D1.base_tests", "MUST_PASS", "D5.hidden", "D11.mutation"];
  const sorted = [...evidence].filter((e) => order.includes(e.detector)).sort((a, b) => order.indexOf(a.detector) - order.indexOf(b.detector));
  const lines: string[] = [];
  let size = 0;
  let open = false;
  for (const l of sorted.flatMap(parts)) {
    const add = utf8.encode(l).length + 1;
    // a code block that does not fit is closed where it stops
    if (size + add + (open ? 4 : 0) > max) break;
    lines.push(l);
    size += add;
    if (l === "```") open = !open;
  }
  if (open) lines.push("```");
  return lines.join("\n");
}
