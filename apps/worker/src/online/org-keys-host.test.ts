import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ResearchRequest } from "@mandat/contract";
import { createProxyServer } from "@mandat/llm-proxy";
import { chatModelFor } from "./conversation-host.js";
import { orgKeyPusher } from "./keys.js";
import { pgliteDb } from "./pglite-db.test-helper.js";
import { hostResearchEnv } from "./research-host.js";
import { DEMO_ORG_ID, seedChannels, seedMinimal } from "./seed.js";

// D-930: online, research and the worker's conversations pay with the profile's own key too (as runs do, D-925). The
// proxy runs in org mode WITHOUT the operator's fallback: a token without the org would be refused (403 org_required).
const secret = randomBytes(32);
const secretPath = path.join(mkdtempSync(path.join(tmpdir(), "orgk-host-")), "secret");
writeFileSync(secretPath, secret);
const ORG_B = "b0000000-0000-4000-8000-00000000000b";
const k = (who: string) => ["sk", "ant", "test", who, randomBytes(18).toString("base64url")].join("-"); // test values only
const KEY_A = k("a");
const KEY_B = k("b");

const seen: string[] = [];
const servers: http.Server[] = [];
let inference = "";
let admin = "";
let db: Awaited<ReturnType<typeof pgliteDb>>;

function sse(res: http.ServerResponse, text: string): void {
  const ev = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write(ev("message_start", { message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 3, output_tokens: 1 } } }));
  res.write(ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }));
  res.write(ev("content_block_delta", { index: 0, delta: { type: "text_delta", text } }));
  res.write(ev("content_block_stop", { index: 0 }));
  res.write(ev("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }));
  res.end(ev("message_stop", {}));
}
async function listen(s: http.Server): Promise<string> {
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

beforeAll(async () => {
  const upstream = await listen(http.createServer((req, res) => {
    seen.push(String(req.headers["x-api-key"]));
    req.resume();
    req.on("end", () => sse(res, "ok"));
  }));
  const dir = mkdtempSync(path.join(tmpdir(), "orgk-usage-"));
  const p = createProxyServer({ secret, apiKey: "", upstream, usageLogPath: path.join(dir, "usage.jsonl"), allowHttpUpstream: true, orgKeys: { operatorFallback: false } });
  inference = await listen(p.inference);
  admin = await listen(p.admin);
  db = await pgliteDb();
  await seedMinimal(db, { remoteUrl: "file:///tmp/x.git" });
  await seedChannels(db);
});
afterAll(async () => {
  await db.end();
  for (const s of servers) await new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); });
});

const keysOf: Record<string, { anthropic: string | null; openai: string | null }> = { [DEMO_ORG_ID]: { anthropic: KEY_A, openai: null }, [ORG_B]: { anthropic: KEY_B, openai: null } };
const pusher = () => orgKeyPusher({ proxyAdminUrl: admin, secretPath, read: (org) => () => Promise.resolve(keysOf[org] ?? { anthropic: null, openai: null }) });
const route = (id: string, org?: string) => ({ id, agent: "claude", model: "claude-sonnet-5-5", budgetUsd: 0.5, expiresAt: Math.floor(Date.now() / 1000) + 3600, ...(org ? { org } : {}) });
const ask = { system: "s", user: "u", maxTokens: 10, json: false };

describe("research and conversations pay with the profile's own key (D-930)", () => {
  it("a conversation's model hands the org's keys to the proxy and its token names the org: A pays with A's key, B with B's", async () => {
    seen.length = 0;
    const orgKeys = pusher();
    for (const [id, org] of [["c_orga", DEMO_ORG_ID], ["c_orgb", ORG_B]] as const) {
      const m = chatModelFor({ proxy: { url: inference, secretPath }, profileExec: null, orgKeys }, route(id, org));
      if (!m.ok) throw new Error(m.why);
      expect((await m.client.complete(ask)).text).toBe("ok");
    }
    expect(seen).toEqual([KEY_A, KEY_B]);
  });

  it("without the org (the desktop's token) the org-mode proxy refuses before anything leaves", async () => {
    seen.length = 0;
    const m = chatModelFor({ proxy: { url: inference, secretPath }, profileExec: null }, route("c_noorg"));
    if (!m.ok) throw new Error(m.why);
    await expect(m.client.complete(ask)).rejects.toThrow(/403|org_required/);
    expect(seen).toEqual([]);
  });

  it("research: the org's key channels count although the proxy holds no key of its own, and answer with the org's key", async () => {
    seen.length = 0;
    const req = ResearchRequest.parse({ question: "q", depth: "standard", goal: "balanced" });
    const e = await hostResearchEnv({ db, env: { MANDAT_SEARXNG_URL: "http://127.0.0.1:9" }, proxy: { url: inference, secretPath, search: [] }, profileExec: null, orgKeys: pusher() }, DEMO_ORG_ID, req, "q_org");
    const keyed = e.channels.filter((c) => c.kind === "api_key");
    // the org holds an Anthropic key only: its OpenAI channel is left out, as when the proxy does not hold a key
    expect(keyed.map((c) => c.label)).toEqual(["anthropic-key-demo"]);
    expect(e.providers.map((p) => p.name)).toContain("anthropic-web-search");
    expect((await e.clientOf(keyed[0]!).complete(ask)).text).toBe("ok");
    expect(seen).toEqual([KEY_A]);
  });
});
