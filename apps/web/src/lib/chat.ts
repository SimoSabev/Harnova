// The workspace chat: the agent's stream lines (session_lines, already redacted by the worker) → what the person reads.
// Pure, so the browser and the tests share it.
import { ACCOUNT_NOT_RESPONDING, RunPhase, decodeProviderNotice, limitLikely, limitResetsAt } from "@mandat/contract";
import { clip } from "./clip";
import { isAnswering } from "./conversation-types";
import type { ConversationStatus, ProviderNotice } from "@mandat/contract";

export interface StreamLine { seq: number; kind: string; text: string; at: string }
export interface SteerLine { text: string; at: string }

/** What the live view reads of a task (a subset of the server's TaskRow; client modules never import lib/server). */
export interface FeedTask {
  id: string; text: string; agent: string; state: string; last_result: string | null; wait_reason: string | null; approval_needed: boolean;
  approved_by_human: boolean; steerable?: boolean; usd: number; updated_at: string; verdict_id: string | null; reasons: string[];
  changeset_id: string | null; head_sha: string | null; requires_second_factor: boolean; delivered?: string | null;
}
/** One live update of a task (GET /api/tasks/:id/stream, event "feed"). */
export interface Feed {
  task: FeedTask;
  /** the latest leader session; a new one (a retry) restarts the client's cursor */
  session: string | null;
  lines: StreamLine[];
  touching: string[];
  context_pct: number | null;
  steers: SteerLine[];
  /** D-367: why a person is asked ("needs_you") or that it went in by itself ("auto_applied", "applied"); D-521: an attempt Mandat started alone ("self") */
  notes: { kind: "needs_you" | "auto_applied" | "applied" | "self"; text: string }[];
}
export interface FeedCheck { detector: string; status: string; summary: string; signature: string | null }

export type ToolState = "run" | "ok" | "denied" | "error";
export type ChatItem =
  | { kind: "say"; seq: number; at: string; text: string }
  | { kind: "tool"; seq: number; at: string; name: string; summary: string; state: ToolState; output: string | null }
  | { kind: "sub"; seq: number; at: string; text: string; start: boolean }
  | { kind: "end"; seq: number; at: string; ok: boolean; text: string }
  | { kind: "steer"; seq: number; at: string; text: string };

/** "Name [decision]: text" / "Name: text" / "Name" — the worker's line of a tool event (session-recorder lineOf). */
function parseTool(text: string): { name: string; decision: string | null; rest: string } {
  const m = /^([^\s:[]+)(?: \[([a-z_]+)\])?(?:: ([\s\S]*))?$/.exec(text);
  if (!m) return { name: text.slice(0, 120), decision: null, rest: "" };
  return { name: m[1] ?? "", decision: m[2] ?? null, rest: m[3] ?? "" };
}

/** The agent's summary as the person reads it: no repeated tool name, paths relative to the repo (the sandbox's /m/work). */
const WORK = "/m/work";
function tidy(name: string, summary: string): string {
  let s = summary.startsWith(`${name} `) ? summary.slice(name.length + 1) : summary;
  s = s.replace(/^cd \/m\/work\/?\s*(;|&&)\s*/, "");
  return s.split(`${WORK}/`).join("");
}

export function chatItems(lines: StreamLine[], steers: SteerLine[] = []): ChatItem[] {
  const out: ChatItem[] = [];
  // the person's steers go in by time; they break the agent's text into two replies
  const timeline = [...lines, ...steers.map((s) => ({ seq: -1, kind: "steer", text: s.text, at: s.at }))]
    .map((l, i) => ({ l, i }))
    .sort((a, b) => a.l.at.localeCompare(b.l.at) || a.i - b.i)
    .map((p) => p.l);
  for (const l of steers.length === 0 ? lines : timeline) {
    switch (l.kind) {
      case "steer":
        out.push({ kind: "steer", seq: l.seq, at: l.at, text: l.text });
        break;
      case "text":
      case "step": {
        const last = out[out.length - 1];
        if (last?.kind === "say") last.text = `${last.text}\n${l.text}`;
        else if (l.text.trim() !== "") out.push({ kind: "say", seq: l.seq, at: l.at, text: l.text });
        break;
      }
      case "tool_call": {
        const p = parseTool(l.text);
        out.push({ kind: "tool", seq: l.seq, at: l.at, name: p.name, summary: tidy(p.name, p.rest), state: "run", output: null });
        break;
      }
      case "tool_result":
      case "permission": {
        const p = parseTool(l.text);
        const open = [...out].reverse().find((i): i is Extract<ChatItem, { kind: "tool" }> => i.kind === "tool" && i.state === "run" && i.name === p.name);
        if (!open) break;
        open.state = l.kind === "permission" || p.decision === "denied" ? "denied" : p.decision === "error" ? "error" : "ok";
        open.output = p.rest === "" ? null : p.rest;
        break;
      }
      case "subagent_start":
      case "subagent_stop":
        out.push({ kind: "sub", seq: l.seq, at: l.at, text: l.text, start: l.kind === "subagent_start" });
        break;
      case "result": {
        const ok = l.text.startsWith("done");
        out.push({ kind: "end", seq: l.seq, at: l.at, ok, text: l.text.replace(/^(done|failed)(: )?/, "") });
        break;
      }
      default:
        break; // init, usage, unparsed: the panel on the right shows what matters of them
    }
  }
  return out;
}

/** D-446: what the run is doing now: its last phase, and a provider problem until the model answers or the phase moves on. */
export interface LiveStatus { phase: RunPhase | null; notice: ProviderNotice | null }
export function liveStatusOf(lines: StreamLine[]): LiveStatus {
  let phase: RunPhase | null = null;
  let notice: ProviderNotice | null = null;
  for (const l of lines) {
    if (l.kind === "phase") {
      const p = RunPhase.safeParse(l.text);
      if (p.success) {
        phase = p.data;
        notice = null;
      }
    } else if (l.kind === "provider") notice = decodeProviderNotice(l.text) ?? notice;
    else if (l.kind === "text" || l.kind === "tool_call" || l.kind === "tool_result") notice = null;
  }
  return { phase, notice };
}

/** D-448: the agent's last words, for a task whose result is the reply itself. */
export function lastReply(items: ChatItem[]): string | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it?.kind === "say") return it.text;
  }
  return null;
}

/** The last token/cost line of the stream ("tokens in X · out Y[ · $Z]"). */
export function usageOf(lines: StreamLine[]): { input: number; output: number; usd: number | null } | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (l?.kind !== "usage") continue;
    const m = /^tokens in (\d+) · out (\d+)(?: · \$([0-9.]+))?/.exec(l.text);
    if (m) return { input: Number(m[1]), output: Number(m[2]), usd: m[3] ? Number(m[3]) : null };
  }
  return null;
}

/** D-367: Mandat's reasons to ask a person (task_activities "needs_you", comma-separated codes) → catalog keys. */
export type WhyKey = "why.not_verified" | "why.external" | "why.empty" | "why.deleted" | "why.renamed" | "why.too_big" | "why.too_many_files" | "why.night" | "why.apply_failed" | "why.other"
  | "why.sensitive.deps" | "why.sensitive.ci" | "why.sensitive.harness" | "why.sensitive.secrets" | "why.sensitive.hooks" | "why.sensitive.migrations";
const SIMPLE = new Set(["not_verified", "external", "empty", "night"]);
const SENS = new Set(["deps", "ci", "harness", "secrets", "hooks", "migrations"]);
export function whyOf(text: string): { key: WhyKey; path: string | null; n: number | null }[] {
  return text.split(", ").filter((x) => x.trim() !== "").map((code) => {
    const [head = "", ...rest] = code.split(":");
    const tail = rest.join(":");
    if (SIMPLE.has(head)) return { key: `why.${head}` as WhyKey, path: null, n: null };
    if (head === "deleted" || head === "renamed") return { key: `why.${head}` as WhyKey, path: tail, n: null };
    if (head === "too_big" || head === "too_many_files") return { key: `why.${head}` as WhyKey, path: null, n: Number(tail) };
    if (head === "apply_failed") return { key: "why.apply_failed", path: null, n: null };
    if (head === "sensitive" && SENS.has(rest[0] ?? "")) return { key: `why.sensitive.${rest[0]}` as WhyKey, path: rest.slice(1).join(":"), n: null };
    return { key: "why.other", path: null, n: null };
  });
}

export type ToolIcon = "read" | "edit" | "run" | "search" | "plug" | "tool";
export function toolIcon(name: string): ToolIcon {
  if (name.startsWith("mcp__")) return "plug";
  if (name === "Read" || name === "NotebookRead") return "read";
  if (name === "Edit" || name === "MultiEdit" || name === "Write" || name === "NotebookEdit") return "edit";
  if (name === "Bash" || name === "BashOutput") return "run";
  if (name === "Grep" || name === "Glob" || name === "LS" || name === "WebSearch" || name === "WebFetch") return "search";
  return "tool";
}

/** live test 18.11.2026: the conversation stays on screen after Start work while it has a job (its card holds the approval) */
export function showChat<C extends { conversation: { phase: string }; job?: unknown }>(chat: C | null | undefined): C | null {
  if (!chat) return null;
  return chat.conversation.phase === "conversation" || chat.job ? chat : null;
}

/** live test 28.11: the account the task box starts with — an open conversation's own, else the first one that is not
 * out of its subscription limit (D-612), else the first */
/** D-851: asked — the agent of the address (/?agent=…, the stage's live task's own); used only when the box offers it */
export function boxAgent(agents: readonly { id: string; limitedUntil?: string | null | undefined }[], chatAgent: string | null | undefined, asked: string | null = null): string {
  if (chatAgent && agents.some((a) => a.id === chatAgent)) return chatAgent;
  if (asked && agents.some((a) => a.id === asked)) return asked;
  return (agents.find((a) => !a.limitedUntil) ?? agents[0])?.id ?? "";
}

/** D-851: the agent id of the address, or nothing (one value, the shape of an agent id) */
export function askedAgent(v: string | string[] | undefined): string | null {
  return typeof v === "string" && /^[a-z0-9][a-z0-9@+:._-]{0,63}$/.test(v) ? v : null;
}

/** The project the task box shows: an open conversation's own project (live run 20.11), else the first one. */
/** D-824: the project asked for in the address (/?repo=…) when no conversation is open — the stage's live task's own */
export function boxRepo(projects: readonly { id: string }[], chatRepo: string | null | undefined, asked: string | null = null): string {
  const known = (id: string | null | undefined): id is string => !!id && projects.some((p) => p.id === id);
  return known(chatRepo) ? chatRepo : known(asked) ? asked : (projects[0]?.id ?? "");
}
/** D-626: the menu value that opens "Add project" over the box instead of choosing a project */
export const NEW_PROJECT = "__new_project";
/** D-626: the project chip always opens a menu — the projects, "No project" (a conversation needs none, D-531) and
 * "+ New project" last, as in any chat app. */
export function projectChoices(projects: readonly { id: string; full_name: string }[], labels: { none: string; add: string }): { value: string; label: string }[] {
  return [...projects.map((p) => ({ value: p.id, label: p.full_name })), { value: "", label: labels.none }, { value: NEW_PROJECT, label: labels.add }];
}
/** D-626: a project added from the box joins the list at once (the page's own list catches up on refresh), once. */
export function withAdded<P extends { id: string; full_name: string }>(projects: readonly P[], added: P | null): readonly P[] {
  return added && !projects.some((p) => p.id === added.id) ? [...projects, added] : projects;
}
/** Enter sends the message; Shift+Enter makes a new line; Enter while an IME composes a word is not a send. */
export function sendsOnEnter(e: { key: string; shiftKey: boolean; isComposing: boolean }): boolean {
  return e.key === "Enter" && !e.shiftKey && !e.isComposing;
}

/** D-599: while Harnova answers, what it answers (the person's last message, one line); never only "Thinking…" */
export function answeringLine(turns: readonly { kind: string; text?: string }[]): { key: "chat.answering" | "chat.answeringStart"; params?: { target: string } } {
  const last = [...turns].reverse().find((x) => x.kind === "human" && typeof x.text === "string" && x.text.trim() !== "");
  if (!last?.text) return { key: "chat.answeringStart" };
  return { key: "chat.answering", params: { target: clip(last.text) } };
}

/** D-710: "Start work" only when it can start here — a conversation without a waiting proposed spec, or after a job parked or stopped (D-609).
 *  D-714: not while the approved spec still waits for its oracle — gate 1's "Approve and start" starts that work */
export function canStartWork(row: { phase: string; spec_ready: boolean; spec_hash: string | null; approved_spec_hash: string | null }, job: { status: string } | null, oracle: { required: boolean; status: string | null } | null = null): boolean {
  if (job) return job.status === "parked" || job.status === "failed";
  if (row.phase !== "conversation") return false;
  if (row.spec_ready && row.spec_hash !== null && row.spec_hash !== row.approved_spec_hash) return false;
  return !(row.approved_spec_hash !== null && oracle?.required === true && oracle.status !== "approved");
}

/** D-715: bring the folder in once — the job the person approved here with "Bring into my folder", after the worker merged it */
export function shouldBring(pending: string | null, job: { id: string; status: string; merged_sha: string | null } | null): boolean {
  return pending !== null && job !== null && job.id === pending && job.status === "delivered" && job.merged_sha !== null;
}

/** D-780 (live test 27.11.2026): a conversation's stop and its cause in words — an account that is not answering, a limit
 * the provider said or one that is likely (the account hung while its window was spent), else what is known */
export type StopKey = "chat.overloaded" | "chat.failed" | "chat.modelError" | "chat.notResponding" | "chat.budget" | "chat.expired" | "chat.limit" | "chat.limitLikely" | "chat.limitUnknown" | KnownCause;
/** D-810 (audit 30.11.2026): the causes the worker writes (status codes and fixed words only, never a body), each in words */
type KnownCause = "chat.modelSilent" | "chat.modelRefused" | "chat.modelAccess" | "chat.modelMissing" | "chat.modelThoughtOut" | "chat.modelLooped" | "chat.cliStopped" | "chat.cliMemory" | "chat.docker" | "chat.proxyDown" | "chat.workerStopped";
const CAUSES: readonly [RegExp, KnownCause][] = [
  [/^model endpoint went silent$/, "chat.modelSilent"],
  [/^model endpoint answered (400|413|422)$/, "chat.modelRefused"],
  [/^model endpoint answered (401|403)$/, "chat.modelAccess"],
  [/^model endpoint answered 404$/, "chat.modelMissing"],
  [/^the model thought until its token limit$/, "chat.modelThoughtOut"],
  [/^the model repeated itself in a loop$/, "chat.modelLooped"],
  [/^the subscription CLI ran out of memory$/, "chat.cliMemory"],
  [/^docker could not start the container$/, "chat.docker"],
  [/^(the subscription CLI (timed out|exited \d+)|the CLI reported an error\b|the CLI answered with no JSON)/, "chat.cliStopped"],
  [/^the proxy is not running$/, "chat.proxyDown"],
  [/^the worker stopped$/, "chat.workerStopped"],
];
export function stopOf(status: string, error: string | null): { key: StopKey; at?: string } | null {
  if (status === "limit") {
    const at = limitResetsAt(error);
    return at === null ? { key: "chat.limitUnknown" } : { key: limitLikely(error) ? "chat.limitLikely" : "chat.limit", at };
  }
  // D-804: the model's own server failed or did not answer (a local server out of memory, stopped)
  if (status === "failed" && error !== null && /^model endpoint (answered 5\d\d|unreachable)\b/.test(error)) return { key: "chat.modelError" };
  const known = status === "failed" && error !== null ? CAUSES.find(([re]) => re.test(error)) : undefined;
  if (known) return { key: known[1] };
  if (status === "failed") return { key: error === ACCOUNT_NOT_RESPONDING ? "chat.notResponding" : "chat.failed" };
  if (status === "overloaded" || status === "budget" || status === "expired") return { key: `chat.${status}` };
  return null;
}

/** D-782: what goes back into the box when a new conversation starts from an ended one — the person's last message */
export function carryText(turns: readonly { kind: string; text?: string }[]): string {
  const last = [...turns].reverse().find((x) => x.kind === "human" && typeof x.text === "string");
  return last?.text?.trim() ?? "";
}

/** D-783: the page's list is built on the server; it is read again when a new conversation appears (it was missing until
 * the page was opened again) or when its state changes (its row says the new one). Emptying the thread does not. */
export function listStale(prev: { id: string; status: ConversationStatus } | null, next: { id: string; status: ConversationStatus } | null): boolean {
  if (next === null) return false;
  if (prev === null || prev.id !== next.id) return true;
  // live test 28.11: every change of state but one answering state to another (a retry may go limit → idle unseen)
  return prev.status !== next.status && !(isAnswering(prev.status) && isAnswering(next.status));
}
