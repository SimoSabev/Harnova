import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CRASH_LOG_FILE, CRASH_LOG_KEEP, CRASH_LOG_MAX_BYTES, crashDir, crashEntry, createCrashLog, diagnosticText, readCrashTail } from "./crash-log.js";

const who = { home: "/Users/simo", user: "simo" };
const at = "2026-11-27T10:00:00.000Z";

// D-752: the local crash log of the desktop app. Main and renderer errors go to a file under MANDAT_HOME; nothing is
// sent anywhere. AGENTS.md rule 5: no keys, mdt_ tokens, env or request bodies — every entry is scrubbed first.
describe("a crash entry (D-752)", () => {
  it("one JSON line: time, source, kind, message, stack — scrubbed", () => {
    const e = new Error("connect failed for /Users/simo/x with sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789");
    e.stack = "Error: connect failed\n    at f (/Users/simo/Applications/Harnova.app/main.js:1:2)";
    const line = crashEntry({ at, source: "main", kind: "uncaught", error: e }, who);
    expect(line.endsWith("\n")).toBe(true);
    const j = JSON.parse(line) as Record<string, string>;
    expect(j).toMatchObject({ at, source: "main", kind: "uncaught" });
    expect(line).not.toContain("simo");
    expect(line).not.toContain("sk-ant-");
    expect(j.stack).toContain("at f (<path>)");
  });
  it("a value that is not an Error: its string, bounded; no object is serialized (it may hold a request body)", () => {
    const j = JSON.parse(crashEntry({ at, source: "main", kind: "rejection", error: { body: "secret prompt" } }, who)) as Record<string, string>;
    expect(j.message).toBe("non-error value (object)");
    expect(JSON.stringify(j)).not.toContain("secret prompt");
    const long = JSON.parse(crashEntry({ at, source: "renderer", kind: "error", error: "x".repeat(5000) }, who)) as Record<string, string>;
    expect(long.message.length).toBeLessThanOrEqual(1000);
  });
  it("a renderer error: its text message and its stack as text", () => {
    const j = JSON.parse(crashEntry({ at, source: "renderer", kind: "error", error: "TypeError: x", stack: "at y (/Users/simo/a.js:1:1)" }, who)) as Record<string, string>;
    expect(j).toMatchObject({ message: "TypeError: x", stack: "at y (<path>)" });
  });
  it("a gone renderer or child: reason and exit code only", () => {
    const j = JSON.parse(crashEntry({ at, source: "renderer", kind: "gone", error: "crashed (exit 11)" }, who)) as Record<string, string>;
    expect(j).toMatchObject({ source: "renderer", kind: "gone", message: "crashed (exit 11)" });
  });
});

describe("the file: rotated, private (D-752)", () => {
  it("lives in <MANDAT_HOME>/logs", () => {
    expect(crashDir("/h/mandat")).toBe(path.join("/h/mandat", "logs"));
  });
  it("appends, keeps the file 0600 in a 0700 folder, rotates past the limit and keeps only the last few", () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "crash-"));
    const log = createCrashLog(crashDir(home), who, () => at);
    const big = "y".repeat(900);
    const per = crashEntry({ at, source: "main", kind: "uncaught", error: big }, who).length;
    const n = Math.ceil(CRASH_LOG_MAX_BYTES / per) * (CRASH_LOG_KEEP + 2);
    for (let i = 0; i < n; i++) log.write({ source: "main", kind: "uncaught", error: big });
    const dir = crashDir(home);
    const files = readdirSync(dir).sort();
    expect(files).toEqual([CRASH_LOG_FILE, ...Array.from({ length: CRASH_LOG_KEEP }, (_, k) => `${CRASH_LOG_FILE}.${k + 1}`)].sort());
    for (const f of files) expect(statSync(path.join(dir, f)).size).toBeLessThanOrEqual(CRASH_LOG_MAX_BYTES + per);
    if (process.platform !== "win32") {
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      expect(statSync(path.join(dir, CRASH_LOG_FILE)).mode & 0o777).toBe(0o600);
    }
  });
  it("a write that fails never throws (a crash log must not crash the app)", () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "crash-"));
    writeFileSync(path.join(home, "logs"), "a file where the folder should be");
    const log = createCrashLog(crashDir(home), who, () => at);
    expect(() => log.write({ source: "main", kind: "uncaught", error: new Error("x") })).not.toThrow();
  });
  it("the tail: the last lines of the current file, none if it is missing", () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "crash-"));
    expect(readCrashTail(crashDir(home), 5)).toEqual([]);
    const log = createCrashLog(crashDir(home), who, () => at);
    for (let i = 0; i < 8; i++) log.write({ source: "main", kind: "uncaught", error: `e${i}` });
    const tail = readCrashTail(crashDir(home), 3);
    expect(tail.map((l) => (JSON.parse(l) as { message: string }).message)).toEqual(["e5", "e6", "e7"]);
    expect(readFileSync(path.join(crashDir(home), CRASH_LOG_FILE), "utf8").split("\n").filter(Boolean)).toHaveLength(8);
  });
});

describe("Copy diagnostic report (D-752)", () => {
  it("app facts, the doctor report and the crash tail; scrubbed again; bounded", () => {
    const text = diagnosticText(
      {
        app: { version: "0.1.0", platform: "darwin", arch: "arm64", packaged: true, electron: "44.9.0" },
        updates: { supported: true, autoCheck: true },
        doctor: { os: "darwin 25", arch: "arm64", ok: true, checks: [{ name: "docker", ok: true, code: null, detail: "running at /Users/simo/.docker" }] },
        crashes: [crashEntry({ at, source: "main", kind: "uncaught", error: "boom" }, who).trim()],
      },
      who,
    );
    const j = JSON.parse(text) as { app: { version: string }; doctor: unknown; crashes: unknown[]; format: string };
    expect(j.format).toBe("harnova-diagnostic/1");
    expect(j.app.version).toBe("0.1.0");
    expect(j.crashes).toHaveLength(1);
    expect(text).not.toContain("simo");
    expect(text.length).toBeLessThanOrEqual(64_000);
  });
  it("no doctor (it failed or timed out) → null, the rest still there; too many crashes → the newest that fit", () => {
    const crashes = Array.from({ length: 500 }, (_, i) => crashEntry({ at, source: "main", kind: "uncaught", error: `e${i} ${"z".repeat(900)}` }, who).trim());
    const text = diagnosticText({ app: { version: "0.1.0", platform: "darwin", arch: "arm64", packaged: true, electron: "44.9.0" }, updates: { supported: false, autoCheck: true }, doctor: null, crashes }, who);
    expect(text.length).toBeLessThanOrEqual(64_000);
    const j = JSON.parse(text) as { doctor: unknown; crashes: unknown[] };
    expect(j.doctor).toBeNull();
    expect(JSON.stringify(j.crashes.at(-1))).toContain("e499");
  });
});
