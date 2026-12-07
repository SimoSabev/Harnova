import { describe, expect, it } from "vitest";
import { RUNNER_KINDS, RunnerRegisterBody, runnerRoute } from "./runner.js";
import {
  RUNNER_RESULT_MAX_BYTES,
  RunnerCaps,
  RunnerHeartbeatBody,
  RunnerRunClaimReply,
  RunnerRunEventsBody,
  RunnerRunResultBody,
  agentNeedsRunner,
  runnerFilePath,
  runnerRunRoute,
  runnerWaitText,
} from "./runner-task.js";

// D-1022…D-1025: "Свързан компютър" — a person's own computer joins the online org as a runner for task runs whose agent
// is a subscription (<cli>@<account>) or a saved connection (<cli>+<id>, e.g. a local model). Every body is strict.
const RID = "3f2a6c1e-8b7d-4e5f-9a0b-1c2d3e4f5a6b";

describe("connected machine: who needs a runner (D-1022)", () => {
  it("subscriptions and saved connections need the person's computer; keys, fakes and unknown refs do not", () => {
    expect(agentNeedsRunner("claude@simo")).toBe(true);
    expect(agentNeedsRunner("codex@work")).toBe(true);
    expect(agentNeedsRunner("claude+ollama")).toBe(true);
    expect(agentNeedsRunner("claude")).toBe(false);
    expect(agentNeedsRunner("codex")).toBe(false);
    expect(agentNeedsRunner("fake:success")).toBe(false);
    expect(agentNeedsRunner("nonsense@x")).toBe(false);
    expect(agentNeedsRunner("claude@Bad Name")).toBe(false);
  });
  it("'task' is a runner kind a registration may ask for", () => {
    expect(RUNNER_KINDS).toContain("task");
    expect(RunnerRegisterBody.parse({ token: "mrr_" + "a".repeat(64), name: "simo-mac", kinds: ["task"] }).kinds).toEqual(["task"]);
  });
});

describe("connected machine: capabilities are names and status only (D-1023)", () => {
  const caps = { agents: [{ ref: "claude@simo", kind: "subscription", status: "ready", model: "claude-sonnet-5-5", label: "Claude Code · simo" }, { ref: "claude+ollama", kind: "local", status: "ready", model: "qwen3-coder", label: "Ollama · qwen3-coder" }], api_keys: false, slots: 1, version: "0.9.0" };
  it("a heartbeat carries the agents the computer can run", () => {
    expect(RunnerCaps.parse(caps)).toEqual(caps);
    expect(RunnerHeartbeatBody.parse({})).toEqual({});
    expect(RunnerHeartbeatBody.parse({ caps }).caps?.agents).toHaveLength(2);
  });
  it("never a token: unknown keys, key refs and secret-looking strings are refused", () => {
    expect(() => RunnerCaps.parse({ ...caps, token: "x" })).toThrow();
    expect(() => RunnerCaps.parse({ ...caps, agents: [{ ...caps.agents[0], oauth: "sk-ant-oat01-x" }] })).toThrow();
    expect(() => RunnerCaps.parse({ ...caps, agents: [{ ...caps.agents[0], ref: "claude" }] })).toThrow(); // a key is the hosted worker's
    expect(() => RunnerCaps.parse({ ...caps, agents: [{ ...caps.agents[0], label: "mdt_abcdef" }] })).toThrow();
    expect(() => RunnerCaps.parse({ ...caps, agents: [{ ...caps.agents[0], model: "sk-ant-api03-zzz" }] })).toThrow();
  });
});

describe("connected machine: the run protocol (D-1024)", () => {
  it("routes: claim, and per run bundle / beat / events / result / failed; POST only", () => {
    expect(runnerRunRoute("POST", "/api/runner/runs/claim")).toEqual({ kind: "run_claim" });
    expect(runnerRunRoute("POST", `/api/runner/runs/${RID}/bundle`)).toEqual({ kind: "run_bundle", id: RID });
    expect(runnerRunRoute("POST", `/api/runner/runs/${RID}/beat?x=1`)).toEqual({ kind: "run_beat", id: RID });
    expect(runnerRunRoute("POST", `/api/runner/runs/${RID}/events`)).toEqual({ kind: "run_events", id: RID });
    expect(runnerRunRoute("POST", `/api/runner/runs/${RID}/result`)).toEqual({ kind: "run_result", id: RID });
    expect(runnerRunRoute("POST", `/api/runner/runs/${RID}/failed`)).toEqual({ kind: "run_failed", id: RID });
    expect(runnerRunRoute("GET", "/api/runner/runs/claim")).toBeNull();
    expect(runnerRunRoute("POST", "/api/runner/runs/not-a-uuid/beat")).toBeNull();
    expect(runnerRoute("POST", "/api/runner/runs/claim")).toBeNull(); // the outbox routes stay as they were
  });
  it("a claimed run: the contract, the agent and its options; hidden files as base64", () => {
    const run = { run_id: RID, task_id: "t_1", attempt: 1, agent: "claude@simo", contract: { a: 1 }, options: { hidden: { dir: "tests/__hidden__", files: [{ path: "a.test.ts", data: "YQ==" }] }, subjects: ["account:simo"] }, bundle_sha256: "sha256:" + "a".repeat(64) };
    expect(RunnerRunClaimReply.parse({ runs: [run] }).runs[0]?.agent).toBe("claude@simo");
    expect(() => RunnerRunClaimReply.parse({ runs: [{ ...run, agent: "claude" }] })).toThrow();
    expect(() => RunnerRunClaimReply.parse({ runs: [{ ...run, options: { mcpSecrets: {} } }] })).toThrow(); // secrets never leave the server
  });
  it("events are bounded", () => {
    expect(RunnerRunEventsBody.parse({ events: [{ kind: "x" }] }).events).toHaveLength(1);
    expect(() => RunnerRunEventsBody.parse({ events: Array.from({ length: 201 }, () => ({})) })).toThrow();
  });
  it("a result: the verdict-bearing output and only the files the worker reads after a run", () => {
    const body = { output: { verdict: null, exit: 10, ledger: null, agentExit: null, error: { code: "E_INFRA", message: "x" } }, files: [{ path: "export/diff.patch", data: "" }] };
    expect(RunnerRunResultBody.parse(body).files).toHaveLength(1);
    expect(() => RunnerRunResultBody.parse({ ...body, files: [{ path: "../etc/passwd", data: "" }] })).toThrow();
    expect(() => RunnerRunResultBody.parse({ ...body, files: [{ path: "ui/route-9.png", data: "" }] })).toThrow();
    expect(runnerFilePath.safeParse("ui/base-route-2.png").success).toBe(true);
    expect(runnerFilePath.safeParse("notes.txt").success).toBe(true);
    expect(runnerFilePath.safeParse("verify/report-b.json").success).toBe(true);
    expect(RUNNER_RESULT_MAX_BYTES).toBeLessThan(5 * 1024 * 1024); // Caddy's request_body max_size
  });
  it("the words of a task waiting for a computer", () => {
    expect(runnerWaitText("simo-mac")).toBe("чака компютъра simo-mac");
    expect(runnerWaitText(null)).toBe("чака свързан компютър");
  });
});
