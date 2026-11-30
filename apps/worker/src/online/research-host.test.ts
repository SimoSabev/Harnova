import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ResearchRequest, sha256Tag } from "@mandat/contract";
import { verifyTaskToken } from "@mandat/llm-proxy";
import { pgliteDb } from "./pglite-db.test-helper.js";
import { DEMO_ORG_ID, seedChannels, seedMinimal } from "./seed.js";
import { hostResearchEnv } from "./research-host.js";
import type { ServerResponse } from "node:http";

// E9г (D-409): every connected model counts — keys through the proxy, subscriptions through their CLI, local servers.
let db: Awaited<ReturnType<typeof pgliteDb>>;
const secretDir = mkdtempSync(path.join(tmpdir(), "mandat-research-"));
const secretPath = path.join(secretDir, "secret");
writeFileSync(secretPath, Buffer.alloc(32, 7));
beforeAll(async () => {
  db = await pgliteDb();
  await seedMinimal(db, { remoteUrl: "file:///tmp/x.git" });
  await seedChannels(db);
  await db.query("insert into public.model_channels (org_id, label, provider, kind, model, quality, cost) values ($1::uuid, 'claude-profile-lichno', 'anthropic', 'cli_profile', 'claude-sonnet-5-5', 0.9, 0.05), ($1::uuid, 'local-qwen', 'openai', 'local', 'qwen3:32b', 0.6, 0)", [DEMO_ORG_ID]);
});
afterAll(() => db.end());

const req = ResearchRequest.parse({ question: "q", depth: "standard", goal: "balanced" });
const env = { MANDAT_SEARXNG_URL: "http://127.0.0.1:9" };

/** D-808: the model client streams, so a fake proxy answers with server-sent events */
function streamText(rs: ServerResponse, text: string): void {
  const ev = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  rs.writeHead(200, { "content-type": "text/event-stream" });
  rs.write(ev("message_start", { message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }));
  rs.write(ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }));
  rs.write(ev("content_block_delta", { index: 0, delta: { type: "text_delta", text } }));
  rs.write(ev("content_block_stop", { index: 0 }));
  rs.write(ev("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }));
  rs.end(ev("message_stop", {}));
}

describe("the host research environment (D-409)", () => {
  it("with the proxy and a profile runner: API keys, the subscription and the local model are all channels", async () => {
    const e = await hostResearchEnv({ db, env, proxy: { url: "http://127.0.0.1:1", secretPath }, profileExec: async () => "{}" }, DEMO_ORG_ID, req, "q_host");
    expect(e.channels.map((c) => c.kind).sort()).toEqual(["api_key", "api_key", "cli_profile", "local"]);
    expect(e.providers.map((p) => p.name)).toContain("anthropic-web-search");
    // SearXNG is not running on port 9: it is left out instead of failing every query
    expect(e.providers.map((p) => p.name)).not.toContain("searxng");
    expect(e.providers.map((p) => p.name)).toEqual(expect.arrayContaining(["wikipedia", "arxiv", "github", "stackexchange"]));
  });
  it("without the proxy, API-key channels are left out (the key is only in the proxy); without a runner, so is the subscription", async () => {
    const e = await hostResearchEnv({ db, env, proxy: null, profileExec: null }, DEMO_ORG_ID, req, "q_host2");
    expect(e.channels.map((c) => c.kind)).toEqual(["local"]);
    expect(e.providers.map((p) => p.name)).not.toContain("anthropic-web-search");
  });
  it("Exa only when the proxy holds its key: a search provider plus the fetch ladder's extractor", async () => {
    const on = await hostResearchEnv({ db, env, proxy: { url: "http://127.0.0.1:1", secretPath, search: ["anthropic", "exa"] }, profileExec: null }, DEMO_ORG_ID, req, "q_exa");
    expect(on.providers.map((p) => p.name)).toContain("exa");
    const off = await hostResearchEnv({ db, env, proxy: { url: "http://127.0.0.1:1", secretPath, search: ["anthropic"] }, profileExec: null }, DEMO_ORG_ID, req, "q_exa2");
    expect(off.providers.map((p) => p.name)).not.toContain("exa");
  });
  it("the subscription channel runs `claude -p` with no tools through the profile runner", async () => {
    let seen: { profile: string; argv: string[]; stdin: string } | null = null;
    const e = await hostResearchEnv({ db, env, proxy: null, profileExec: async (profile, argv, stdin) => ((seen = { profile, argv, stdin }), JSON.stringify({ result: "ok", usage: {} })) }, DEMO_ORG_ID, req, "q_host3");
    const sub = e.channels.find((c) => c.kind === "cli_profile")!;
    expect((await e.clientOf(sub).complete({ system: "s", user: "u", maxTokens: 10, json: false })).text).toBe("ok");
    expect(seen).toMatchObject({ profile: "lichno", stdin: "u" });
    expect(seen!.argv.slice(0, 8)).toEqual(["claude", "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--tools", ""]);
  });
  // live test 28.11.2026: research failed in 0.4 s with "?" — its only models were the seed's demo keys, which the proxy
  // does not hold, and the signed-in subscriptions were never channels
  it("an API-key channel whose key the proxy does not hold is left out", async () => {
    const e = await hostResearchEnv({ db, env, proxy: { url: "http://127.0.0.1:1", secretPath, search: ["openai"] }, profileExec: null }, DEMO_ORG_ID, req, "q_keys");
    expect(e.channels.filter((c) => c.kind === "api_key").map((c) => c.label)).toEqual(["openai-key-demo"]);
    expect(e.providers.map((p) => p.name)).not.toContain("anthropic-web-search");
  });
  it("each signed-in Claude subscription is a model, unless it is out of its limit or already a channel", async () => {
    const text = JSON.stringify({ agent: "claude@spent", at: new Date().toISOString(), windows: [{ id: "seven_day", used: 1, status: null, minutes: 10080, resets_at: new Date(Date.now() + 86_400_000).toISOString() }] });
    await db.query("select private.ledger_append($1::uuid, 'limit_windows', null, $2, $3)", [DEMO_ORG_ID, text, sha256Tag(text)]);
    const seen: string[] = [];
    const e = await hostResearchEnv({ db, env, proxy: null, accounts: ["claude@work", "claude@lichno", "claude@spent", "codex@x"], profileExec: async (profile) => (seen.push(profile), JSON.stringify({ result: "ok", usage: {} })) }, DEMO_ORG_ID, req, "q_acc");
    expect(e.channels.filter((c) => c.kind === "cli_profile").map((c) => c.label).sort()).toEqual(["claude-profile-lichno", "claude-profile-work"]);
    const work = e.channels.find((c) => c.label === "claude-profile-work")!;
    expect(work).toMatchObject({ enabled: true, health: "ok", model: "claude-sonnet-5-5" });
    await e.clientOf(work).complete({ system: "s", user: "u", maxTokens: 10, json: false });
    expect(seen).toEqual(["work"]);
  });
  // D-804: a model on this computer saved as a connection (llama.cpp, Ollama, LM Studio) answers research through the proxy
  it("a saved local connection is a research model through the proxy: its own upstream in the token, $0; none without the proxy", async () => {
    const seenAuth: string[] = [];
    const { createServer } = await import("node:http");
    const s = createServer((rq, rs) => {
      seenAuth.push(String(rq.headers.authorization));
      streamText(rs, "здравей");
    });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    const port = (s.address() as { port: number }).port;
    const localConnections = [{ id: "llamacpp", model: "qwen3.6-35b-a3b" }];
    const e = await hostResearchEnv({ db, env, proxy: { url: `http://127.0.0.1:${port}`, secretPath, search: [] }, profileExec: null, localConnections }, DEMO_ORG_ID, req, "q_local");
    const ch = e.channels.find((c) => c.label === "conn-llamacpp")!;
    expect(ch).toMatchObject({ kind: "local", model: "qwen3.6-35b-a3b", enabled: true, health: "ok", cost: 0 });
    expect((await e.clientOf(ch).complete({ system: "s", user: "u", maxTokens: 10, json: false })).text).toBe("здравей");
    s.close();
    const v = verifyTaskToken(Buffer.alloc(32, 7), seenAuth[0]!.replace(/^Bearer /, ""), Math.floor(Date.now() / 1000));
    expect(v.ok && v.claims).toMatchObject({ t: "q_local", u: "llamacpp" });
    const off = await hostResearchEnv({ db, env, proxy: null, profileExec: null, localConnections }, DEMO_ORG_ID, req, "q_local2");
    expect(off.channels.map((c) => c.label)).not.toContain("conn-llamacpp");
  });
  it("the mdt_ token of an API-key channel is scoped to this run and its budget", async () => {
    const seenAuth: string[] = [];
    const { createServer } = await import("node:http");
    const s = createServer((rq, rs) => {
      seenAuth.push(String(rq.headers.authorization));
      streamText(rs, "hi");
    });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    const port = (s.address() as { port: number }).port;
    const e = await hostResearchEnv({ db, env, proxy: { url: `http://127.0.0.1:${port}`, secretPath }, profileExec: null }, DEMO_ORG_ID, req, "q_host4");
    const api = e.channels.find((c) => c.label === "anthropic-key-demo")!;
    await e.clientOf(api).complete({ system: "s", user: "u", maxTokens: 10, json: false });
    s.close();
    const tok = seenAuth[0]!.replace(/^Bearer /, "");
    const v = verifyTaskToken(Buffer.alloc(32, 7), tok, Math.floor(Date.now() / 1000));
    expect(v.ok && v.claims).toMatchObject({ t: "q_host4", b: 1 });
  });
});
