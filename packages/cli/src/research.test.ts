import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ResearchReport, TraceEvent } from "@mandat/contract";
import { demoEnv } from "@mandat/research";
import type { DockerRunner } from "@mandat/sandbox";
import { DEMO_ORG_ID, runResearchOnce, seedMinimal } from "@mandat/worker";
import { pgliteDb } from "../../../apps/worker/src/online/pglite-db.test-helper.js";
import { exitCause, profilePrintExec, researchAccounts, researchAsk, researchLocalConnections, researchDemo, researchEngine, traceLine } from "./commands/research.js";
import type { Io } from "./output.js";

const io = () => {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { stdout: (s: string) => void out.push(s), stderr: (s: string) => void err.push(s), env: {} } as unknown as Io, out, err };
};

describe("mandat research (D-409)", () => {
  it("demo: the trace on stderr, a self-contained HTML report on stdout", async () => {
    const t = io();
    expect(await researchDemo(t.io, { format: "html" })).toBe(0);
    expect(t.out.join("")).toMatch(/^<!doctype html>/);
    expect(t.err.some((l) => l.includes("▶ standard"))).toBe(true);
    expect(t.err.at(-1)).toMatch(/■ done/);
  });
  it("a trace line per kind, short, with the lane", () => {
    const e = TraceEvent.parse({ seq: 1, at: "2026-10-26T10:00:00.000Z", lane: "l2", kind: "fetch", url: "https://a.org/x", domain: "a.org", tier: "browser", status: "blocked", http_status: 403, bytes: 0, ms: 10, source_id: null });
    expect(traceLine(e)).toBe("10:00:00 l2  ↓ browser blocked a.org");
  });
  it("a subscription call runs the profile's print container with the prompt on stdin; a non-zero exit is an error without stderr", async () => {
    const seen: { args: string[]; stdin: string }[] = [];
    const docker: DockerRunner = {
      run: async (args, o) => {
        let stdin = "";
        if (o.stdin !== "closed") for await (const c of o.stdin) stdin += String(c);
        seen.push({ args, stdin });
        o.onStdout?.(Buffer.from('{"result":"ok"}'));
        return { exitCode: seen.length === 1 ? 0 : 1, timedOut: false } as Awaited<ReturnType<DockerRunner["run"]>>;
      },
    };
    const exec = profilePrintExec(docker);
    const argv = ["claude", "-p", "--output-format", "json", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--model", "m", "--system-prompt", "s"];
    expect(await exec("lichno", argv, "the prompt")).toBe('{"result":"ok"}');
    expect(seen[0]?.stdin).toBe("the prompt");
    expect(seen[0]?.args).toEqual(expect.arrayContaining(["-v", "mandat-profile-claude-lichno:/home/agent/.claude-profile"]));
    await expect(exec("lichno", argv, "x")).rejects.toThrow(/exited 1$/);
  });
  it("D-810: an exit with no stream says Docker or memory when its code does", () => {
    expect(exitCause(125)).toBe("docker could not start the container");
    expect(exitCause(127)).toBe("docker could not start the container");
    expect(exitCause(137)).toBe("the subscription CLI ran out of memory");
    expect(exitCause(1)).toBe("the subscription CLI exited 1");
  });
  it("live test 24.11: a CLI that exits 1 with a stream still hands the stream over, so a spent subscription reads as the limit", async () => {
    const stream = `${JSON.stringify({ type: "system", subtype: "init" })}\n${JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1795683600 } })}\n${JSON.stringify({ type: "result", is_error: true })}\n`;
    const docker: DockerRunner = {
      run: async (_args, o) => {
        o.onStdout?.(Buffer.from(stream));
        return { exitCode: 1, timedOut: false } as Awaited<ReturnType<DockerRunner["run"]>>;
      },
    };
    const argv = ["claude", "-p", "--output-format", "stream-json", "--verbose", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--model", "m", "--system-prompt", "s"];
    expect(await profilePrintExec(docker)("lichno", argv, "x")).toBe(stream);
  });
  it("D-808: each stream line goes to onLine as it comes, also split across chunks; a reader that throws ends nothing", async () => {
    const a = JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "Plan" } } });
    const b = JSON.stringify({ type: "result", is_error: false, result: "ok" });
    const docker: DockerRunner = {
      run: async (_args, o) => {
        o.onStdout?.(Buffer.from(`${a.slice(0, 20)}`));
        o.onStdout?.(Buffer.from(`${a.slice(20)}\n${b}\n`));
        return { exitCode: 0, timedOut: false } as Awaited<ReturnType<DockerRunner["run"]>>;
      },
    };
    const argv = ["claude", "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--model", "m", "--system-prompt", "s"];
    const lines: string[] = [];
    expect(await profilePrintExec(docker)("lichno", argv, "x", undefined, (l) => lines.push(l))).toBe(`${a}\n${b}\n`);
    expect(lines).toEqual([a, b]);
    expect(await profilePrintExec(docker)("lichno", argv, "x", undefined, () => { throw new Error("screen gone"); })).toBe(`${a}\n${b}\n`);
  });
  // live test 27.11.2026 (D-780, D-781): an account that went silent is stopped early, its container killed by name
  const stalling = (rows: (string | null)[], gapMs: number) => {
    const calls: string[][] = [];
    let release: (() => void) | null = null;
    const docker: DockerRunner = {
      run: (args, o) => {
        calls.push(args);
        if (args[0] === "rm") {
          release?.();
          return Promise.resolve({ exitCode: 0, timedOut: false });
        }
        return new Promise((resolve) => {
          const timers: ReturnType<typeof setTimeout>[] = [];
          release = () => {
            for (const x of timers) clearTimeout(x);
            resolve({ exitCode: 137, timedOut: false });
          };
          // null = the stream ends here (the CLI finished)
          rows.forEach((r, i) => timers.push(setTimeout(() => (r === null ? release?.() : o.onStdout?.(Buffer.from(`${r}\n`))), gapMs * (i + 1))));
        });
      },
    };
    return { docker, calls };
  };
  const argv = ["claude", "-p", "--output-format", "stream-json", "--verbose", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--model", "m", "--system-prompt", "s"];
  const init = JSON.stringify({ type: "system", subtype: "init" });
  const retry = (status: number | null, error: string) => JSON.stringify({ type: "system", subtype: "api_retry", attempt: 1, max_retries: 10, retry_delay_ms: 10, error_status: status, error });
  it("D-780: no sign of life for the stall window → account_not_responding, and the call's own container is removed by name", async () => {
    const s = stalling([init], 5);
    const err = await profilePrintExec(s.docker, { idleMs: 60, totalMs: 2000 })("lichno", argv, "x").catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "E_ACCOUNT_NOT_RESPONDING", message: "account_not_responding" });
    const run = s.calls[0] ?? [];
    const name = run[run.indexOf("--name") + 1] ?? "";
    expect(name).toMatch(/^mandat-print-[a-z0-9]{16}$/);
    expect(s.calls[1]).toEqual(["rm", "-f", name]);
  });
  it("D-780: the CLI only retrying a 429 is the limit; retrying a 529 is an overloaded provider — both stop at the stall window", async () => {
    const limited = stalling([init, retry(429, "rate_limit"), retry(429, "rate_limit"), retry(429, "rate_limit")], 20);
    await expect(profilePrintExec(limited.docker, { idleMs: 70, totalMs: 2000 })("lichno", argv, "x")).rejects.toMatchObject({ code: "E_SUBSCRIPTION_LIMIT", message: "subscription_limit" });
    const busy = stalling([init, retry(529, "overloaded"), retry(529, "overloaded"), retry(529, "overloaded")], 20);
    await expect(profilePrintExec(busy.docker, { idleMs: 70, totalMs: 2000 })("lichno", argv, "x")).rejects.toThrow(/answered 529/);
  });
  it("D-780: a stream that keeps coming is not a stall; it ends with its answer", async () => {
    const delta = JSON.stringify({ type: "stream_event", event: { type: "content_block_delta" } });
    const done = JSON.stringify({ type: "result", is_error: false, result: "hi" });
    const s = stalling([init, delta, delta, delta, delta, delta, done, null], 30);
    const out = await profilePrintExec(s.docker, { idleMs: 80, totalMs: 2000 })("lichno", argv, "x");
    expect(out).toContain('"result":"hi"');
    expect(s.calls.filter((c) => c[0] === "rm")).toEqual([]);
  });
  it("D-781: the whole-call timeout and a stopped conversation also remove the container (it no longer lives on for minutes)", async () => {
    const delta = JSON.stringify({ type: "stream_event", event: { type: "content_block_delta" } });
    const slow = stalling(Array.from({ length: 40 }, () => delta), 10);
    await expect(profilePrintExec(slow.docker, { idleMs: 200, totalMs: 120 })("lichno", argv, "x")).rejects.toThrow(/timed out/);
    expect(slow.calls.some((c) => c[0] === "rm" && c[1] === "-f")).toBe(true);
    const stopped = stalling(Array.from({ length: 40 }, () => delta), 10);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 50);
    await expect(profilePrintExec(stopped.docker, { idleMs: 200, totalMs: 2000 })("lichno", argv, "x", ac.signal)).rejects.toMatchObject({ code: "E_INTERRUPTED" });
    expect(stopped.calls.some((c) => c[0] === "rm" && c[1] === "-f")).toBe(true);
  });
  it("ask: queued in the database, followed while the worker runs it, the report written", async () => {
    const db = await pgliteDb();
    try {
      await seedMinimal(db, { remoteUrl: "file:///tmp/x.git" });
      const t = io();
      const asking = researchAsk(t.io, { db, org: DEMO_ORG_ID, request: { question: "How does JCS sort keys?", depth: "standard", goal: "balanced" }, format: "json", pollMs: 20 });
      let ran: string | null = null;
      for (let i = 0; i < 50 && !ran; i++) {
        ran = await runResearchOnce({ db, envFor: async () => demoEnv(), stopPollMs: 50 });
        if (!ran) await new Promise((r) => setTimeout(r, 20));
      }
      expect(await asking).toBe(0);
      expect(ResearchReport.parse(JSON.parse(t.out.join(""))).status).toBe("done");
      expect(t.err.some((l) => l.includes("■ done"))).toBe(true);
    } finally {
      await db.end();
    }
    // a fresh PGlite with every migration takes a while on a busy machine
  }, 120_000);

  it("engine: start runs SearXNG with a fresh secret by env and waits for health; status and stop", async () => {
    const calls: { args: string[]; env: Record<string, string> }[] = [];
    let running = "";
    const docker: DockerRunner = {
      run: async (args, o) => {
        calls.push({ args, env: o.env });
        if (args[0] === "inspect") o.onStdout?.(Buffer.from(running));
        if (args[0] === "run") running = "true";
        if (args[0] === "rm") running = "";
        return { exitCode: args[0] === "inspect" && running === "" ? 1 : 0, timedOut: false } as Awaited<ReturnType<DockerRunner["run"]>>;
      },
    };
    const t = io();
    expect(await researchEngine(t.io, docker, "start", { health: async () => true })).toBe(0);
    const run = calls.find((c) => c.args[0] === "run")!;
    expect(run.args).toEqual(expect.arrayContaining(["-p", "127.0.0.1:8888:8080", "-e", "SEARXNG_SECRET"]));
    expect(run.env.SEARXNG_SECRET).toMatch(/^[0-9a-f]{48}$/);
    expect(run.args.join(" ")).not.toContain(run.env.SEARXNG_SECRET!);
    expect(await researchEngine(t.io, docker, "start", { health: async () => true })).toBe(0);
    expect(t.out.at(-1)).toMatch(/already running/);
    expect(await researchEngine(t.io, docker, "status", { health: async () => true })).toBe(0);
    expect(await researchEngine(t.io, docker, "stop")).toBe(0);
    expect(await researchEngine(t.io, docker, "status")).toBe(1);
  });
  // live test 28.11.2026: in the installed app the settings are inside /Applications/Harnova.app, which Docker Desktop
  // does not share, so the container was created and never started. With a home they are copied there and mounted.
  it("engine: with a home, the settings are copied there and mounted from there", async () => {
    const home = mkdtempSync(path.join(tmpdir(), "mandat-searxng-"));
    const calls: string[][] = [];
    const docker: DockerRunner = {
      run: async (args, o) => {
        calls.push(args);
        if (args[0] === "inspect") o.onStdout?.(Buffer.from(""));
        return { exitCode: args[0] === "inspect" ? 1 : 0, timedOut: false } as Awaited<ReturnType<DockerRunner["run"]>>;
      },
    };
    expect(await researchEngine(io().io, docker, "start", { health: async () => true, home })).toBe(0);
    const copied = path.join(home, "searxng", "settings.yml");
    expect(existsSync(copied)).toBe(true);
    const run = calls.find((c) => c[0] === "run")!;
    expect(run).toContain(`${copied}:/etc/searxng/settings.yml:ro`);
  });
});

// live test 28.11.2026: research never used the signed-in subscriptions — the worker now hands them to it
describe("researchAccounts", () => {
  it("the signed-in Claude subscriptions, by their agent ref", () => {
    const a = (agent: string, cli: "claude" | "codex", loggedIn: boolean) => ({ name: agent.split("@")[1] ?? "", agent, cli, loggedIn, email: null, plan: null });
    expect(researchAccounts([a("claude@work", "claude", true), a("claude@out", "claude", false), a("codex@x", "codex", true)])).toEqual(["claude@work"]);
  });
});

// D-804: a model on this computer saved as a connection is a research model too (through the proxy)
describe("researchLocalConnections", () => {
  it("the saved local connections Claude Code's format reaches, each with its default model; keys and subscriptions are not", () => {
    const c = (id: string, provider: "llamacpp" | "ollama" | "deepseek" | "claude-sub", model: string) => ({ id, provider, label: id, baseUrl: null, models: [model], defaultModel: model, hasKey: false });
    expect(researchLocalConnections([c("llamacpp", "llamacpp", "qwen3.6-35b-a3b"), c("ollama", "ollama", "qwen3:4b"), c("deepseek", "deepseek", "deepseek-v4-pro"), c("lichno", "claude-sub", "claude-opus-5-5")]))
      .toEqual([{ id: "llamacpp", model: "qwen3.6-35b-a3b" }, { id: "ollama", model: "qwen3:4b" }]);
  });
});
