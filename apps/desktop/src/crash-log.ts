import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { scrubDiagnostic } from "@mandat/contract";

// D-752: the local crash log of the desktop app — uncaught errors and rejections of main, the page's uncaught errors
// (through the preload), a renderer or child process that went away. It stays on this computer: there is no crash
// service. Each entry is scrubbed (packages/contract diagnostics.ts: paths, user, IPs, keys, tokens, NAME=secret) and
// bounded; an object that is not an Error is never serialized, because it may hold a request body (AGENTS.md rule 5).

export const CRASH_LOG_FILE = "desktop-crash.log";
export const CRASH_LOG_MAX_BYTES = 256 * 1024;
/** rotated files kept next to the current one: desktop-crash.log.1 … .3 */
export const CRASH_LOG_KEEP = 3;
const MAX_MESSAGE = 1000;
const MAX_STACK = 4000;

export type CrashSource = "main" | "renderer" | "child";
export type CrashKind = "uncaught" | "rejection" | "error" | "gone" | "preload";
export interface CrashInput {
  source: CrashSource;
  kind: CrashKind;
  error: unknown;
  /** a stack that came as text (the page's, through the preload) */
  stack?: string;
}
export interface Who {
  home: string;
  user: string;
}

export function crashDir(mandatHome: string): string {
  return path.join(mandatHome, "logs");
}

function parts(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) return { message: `${error.name}: ${error.message}`, ...(error.stack ? { stack: error.stack } : {}) };
  if (typeof error === "string") return { message: error };
  if (typeof error === "number" || typeof error === "boolean" || error === null || error === undefined) return { message: String(error) };
  return { message: `non-error value (${typeof error})` };
}

/** One JSON line, scrubbed and bounded. */
export function crashEntry(i: CrashInput & { at: string }, who: Who): string {
  const p = parts(i.error);
  if (i.stack !== undefined) p.stack = i.stack;
  const message = scrubDiagnostic(p.message, who).slice(0, MAX_MESSAGE);
  const stack = p.stack === undefined ? undefined : scrubDiagnostic(p.stack, who).slice(0, MAX_STACK);
  return JSON.stringify({ at: i.at, source: i.source, kind: i.kind, message, ...(stack !== undefined ? { stack } : {}) }) + "\n";
}

export interface CrashLog {
  write(i: CrashInput): void;
}

function rotate(dir: string): void {
  const f = (k: number) => path.join(dir, k === 0 ? CRASH_LOG_FILE : `${CRASH_LOG_FILE}.${k}`);
  rmSync(f(CRASH_LOG_KEEP), { force: true });
  for (let k = CRASH_LOG_KEEP - 1; k >= 0; k--) if (existsSync(f(k))) renameSync(f(k), f(k + 1));
}

/** Appends to <dir>/desktop-crash.log (0600 in a 0700 folder), rotating past CRASH_LOG_MAX_BYTES. Never throws. */
export function createCrashLog(dir: string, who: Who, now: () => string = () => new Date().toISOString()): CrashLog {
  return {
    write(i) {
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        const file = path.join(dir, CRASH_LOG_FILE);
        const line = crashEntry({ ...i, at: now() }, who);
        const size = existsSync(file) ? statSync(file).size : 0;
        if (size > 0 && size + Buffer.byteLength(line) > CRASH_LOG_MAX_BYTES) rotate(dir);
        appendFileSync(file, line, { mode: 0o600 });
        if (process.platform !== "win32") chmodSync(file, 0o600);
      } catch {
        // a crash log must never crash the app
      }
    },
  };
}

/** The last `n` lines of the current file (already scrubbed when written). */
export function readCrashTail(dir: string, n: number): string[] {
  try {
    const lines = readFileSync(path.join(dir, CRASH_LOG_FILE), "utf8").split("\n").filter((l) => l !== "");
    return lines.slice(-n);
  } catch {
    return [];
  }
}

export interface DiagnosticInput {
  app: { version: string; platform: string; arch: string; packaged: boolean; electron: string };
  updates: { supported: boolean; autoCheck: boolean };
  /** what `mandat --json doctor --report` printed, or null when it failed or timed out */
  doctor: unknown;
  /** lines from readCrashTail */
  crashes: string[];
}

const MAX_REPORT = 64_000;

/** Every string in the value scrubbed on its own (keys too), so the JSON stays JSON; deeper than 12 levels → dropped. */
function scrubDeep(v: unknown, who: Who, depth: number): unknown {
  if (depth > 12) return null;
  if (typeof v === "string") return scrubDiagnostic(v, who);
  if (Array.isArray(v)) return v.map((x) => scrubDeep(x, who, depth + 1));
  if (typeof v === "object" && v !== null) return Object.fromEntries(Object.entries(v).map(([k, x]) => [scrubDiagnostic(k, who), scrubDeep(x, who, depth + 1)]));
  return typeof v === "number" || typeof v === "boolean" || v === null ? v : null;
}

/** D-752: the text "Copy diagnostic report" puts on the clipboard. Scrubbed once more as a whole; the newest crashes that fit. */
export function diagnosticText(i: DiagnosticInput, who: Who): string {
  const crashes: unknown[] = [];
  for (const l of i.crashes) {
    try {
      crashes.push(JSON.parse(l));
    } catch {
      // not a line this app wrote
    }
  }
  const render = (cs: unknown[]) => JSON.stringify(scrubDeep({ format: "harnova-diagnostic/1", app: i.app, updates: i.updates, doctor: i.doctor ?? null, crashes: cs }, who, 0), null, 2);
  let keep = crashes;
  let text = render(keep);
  while (text.length > MAX_REPORT && keep.length > 0) {
    keep = keep.slice(Math.max(1, Math.floor(keep.length / 4)));
    text = render(keep);
  }
  return text.length > MAX_REPORT ? render([]).slice(0, MAX_REPORT) : text;
}
