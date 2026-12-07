import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConnectionStore } from "@mandat/llm-proxy";
import type { Io } from "./output.js";
import { localCaps, runnerConnect, runnerDisconnect, runnerStatus } from "./commands/runner.js";

// D-1026: `mandat runner connect | status | disconnect`. The one-time mrr_ token is traded once for the computer's id and
// its mrs_ secret; the secret is sealed in keys.sealed.json (like every key), runner.json holds only the address and ids.
const RID = "3f2a6c1e-8b7d-4e5f-9a0b-1c2d3e4f5a6b";
const ORG = "c0000000-0000-4000-8000-00000000000a";
const SECRET = "mrs_" + "5".repeat(64);
const TOKEN = "mrr_" + "6".repeat(64);

function io(): Io & { out: string; err: string } {
  const o = { out: "", err: "", env: { MANDAT_KEK: "ab".repeat(32) } as Record<string, string | undefined>, cwd: "/", stdout: (s: string) => void (o.out += s), stderr: (s: string) => void (o.err += s) };
  return o;
}
type Call = { url: string; body: unknown; auth: string | undefined };
function server(answers: Record<string, (c: Call) => { status: number; json: unknown }>) {
  const calls: Call[] = [];
  const f = async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    const c = { url, body: JSON.parse(init.body) as unknown, auth: init.headers.authorization };
    calls.push(c);
    const a = answers[new URL(url).pathname]?.(c) ?? { status: 404, json: { error: "not_found" } };
    return { status: a.status, json: async () => a.json };
  };
  return { f, calls };
}
const online = () =>
  server({
    "/api/runner/register": () => ({ status: 201, json: { runner_id: RID, secret: SECRET, org_id: ORG } }),
    "/api/runner/token": () => ({ status: 200, json: { token: "a.b.c", expires_at: new Date(Date.now() + 600_000).toISOString() } }),
    "/api/runner/heartbeat": () => ({ status: 200, json: { runner_id: RID, org_id: ORG, kinds: ["task"] } }),
  });

describe("mandat runner (D-1026)", () => {
  it("connect: registers once as kind task, seals the secret, keeps only the address and ids in runner.json", async () => {
    const home = mkdtempSync(path.join(tmpdir(), "mandat-runner-"));
    const s = online();
    const o = io();
    expect(await runnerConnect(o, { home, url: "https://harnova.example/", token: TOKEN, name: "simo-mac", fetch: s.f, run: false })).toBe(0);
    expect(s.calls[0]?.body).toEqual({ token: TOKEN, name: "simo-mac", kinds: ["task"] });
    const cfg = JSON.parse(readFileSync(path.join(home, "runner.json"), "utf8")) as Record<string, unknown>;
    expect(cfg).toEqual({ url: "https://harnova.example", runner_id: RID, org_id: ORG, name: "simo-mac", connected_at: expect.any(String) });
    const all = readFileSync(path.join(home, "keys.sealed.json"), "utf8") + readFileSync(path.join(home, "runner.json"), "utf8") + o.out + o.err;
    expect(all).not.toContain(SECRET.slice(4)); // sealed, never printed
    expect(all).not.toContain(TOKEN.slice(4));
    expect(o.out).toContain("simo-mac");
  });
  it("connect refuses a token that is not mrr_ and a plain-http address other than localhost", async () => {
    const home = mkdtempSync(path.join(tmpdir(), "mandat-runner-"));
    expect(await runnerConnect(io(), { home, url: "https://x.example", token: "nope", fetch: online().f, run: false })).toBe(2);
    expect(await runnerConnect(io(), { home, url: "http://x.example", token: TOKEN, fetch: online().f, run: false })).toBe(2);
    expect(await runnerConnect(io(), { home, url: "http://127.0.0.1:3200", token: TOKEN, fetch: online().f, run: false })).toBe(0);
  });
  it("status: connected and live (a heartbeat with the sealed secret); disconnect forgets the secret and the address", async () => {
    const home = mkdtempSync(path.join(tmpdir(), "mandat-runner-"));
    const s = online();
    await runnerConnect(io(), { home, url: "https://h.example", token: TOKEN, name: "simo-mac", fetch: s.f, run: false });
    const st = io();
    expect(await runnerStatus(st, { home, fetch: s.f, json: true })).toBe(0);
    expect(JSON.parse(st.out)).toMatchObject({ connected: true, live: true, name: "simo-mac", url: "https://h.example", kinds: ["task"] });
    expect(s.calls.find((c) => c.url.endsWith("/api/runner/token"))?.body).toEqual({ runner_id: RID, secret: SECRET });
    expect(await runnerDisconnect(io(), { home })).toBe(0);
    expect(existsSync(path.join(home, "runner.json"))).toBe(false);
    expect(readFileSync(path.join(home, "keys.sealed.json"), "utf8")).not.toContain("runner:");
    const after = io();
    expect(await runnerStatus(after, { home, fetch: s.f, json: true })).toBe(1);
    expect(JSON.parse(after.out)).toEqual({ connected: false });
  });
  it("status of a revoked computer: connected here, refused there", async () => {
    const home = mkdtempSync(path.join(tmpdir(), "mandat-runner-"));
    await runnerConnect(io(), { home, url: "https://h.example", token: TOKEN, fetch: online().f, run: false });
    const revoked = server({ "/api/runner/token": () => ({ status: 401, json: { error: "unauthorized" } }) });
    const o = io();
    expect(await runnerStatus(o, { home, fetch: revoked.f, json: true })).toBe(1);
    expect(JSON.parse(o.out)).toMatchObject({ connected: true, live: false, error: "unauthorized" });
  });
  it("capabilities: signed-in subscriptions and local connections, names and status only", () => {
    const home = mkdtempSync(path.join(tmpdir(), "mandat-runner-"));
    new ConnectionStore(home).put({ id: "ollama", provider: "ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434", models: ["qwen3-coder"], defaultModel: "qwen3-coder" });
    const caps = localCaps({ home, accounts: [{ agent: "claude@simo", cli: "claude", name: "simo", loggedIn: true }, { agent: "codex@work", cli: "codex", name: "work", loggedIn: false }], apiKeys: false, version: "0.9.0" });
    expect(caps.agents).toEqual([
      { ref: "claude@simo", kind: "subscription", status: "ready", model: null, label: "Claude Code · simo" },
      { ref: "codex@work", kind: "subscription", status: "signed_out", model: null, label: "Codex · work" },
      { ref: "claude+ollama", kind: "local", status: "ready", model: "qwen3-coder", label: "Ollama · qwen3-coder" },
    ]);
    expect(caps.api_keys).toBe(false);
  });
});
