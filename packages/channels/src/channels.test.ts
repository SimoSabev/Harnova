import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GateRouteSchema, MandatError, ulid } from "@mandat/contract";
import { adminBearer, verifyTaskToken } from "@mandat/llm-proxy";
import { apiKeyChannel, channelFor, pushOrgKeys } from "./index.js";

const secret = randomBytes(32);
const secretPath = path.join(mkdtempSync(path.join(tmpdir(), "mandat-ch-")), "secret");
writeFileSync(secretPath, secret);

describe("apiKeyChannel", () => {
  it("gateRoutes = трите маршрута от 6.8", () => {
    const ch = apiKeyChannel({ label: "anthropic-key-main", model: "claude-sonnet-5-5", proxyAdminUrl: "http://127.0.0.1:8788", secretPath });
    const routes = ch.gateRoutes();
    expect(routes).toEqual([
      { id: "llm-messages", method: "POST", match: { kind: "exact", path: "/v1/messages" }, upstream: "llm_proxy" },
      { id: "llm-count", method: "POST", match: { kind: "exact", path: "/v1/messages/count_tokens" }, upstream: "llm_proxy" },
      { id: "hello", method: "HEAD", match: { kind: "exact", path: "/api/hello" }, upstream: "local_ok" },
    ]);
    for (const r of routes) expect(() => GateRouteSchema.parse(r)).not.toThrow();
  });

  it("токен, env, revoke и usage през admin API", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = (async (url: URL | string, init?: RequestInit) => {
      calls.push({ url: String(url), ...(init ? { init } : {}) });
      if (String(url).includes("/admin/revoke")) return new Response(null, { status: 204 });
      return new Response(JSON.stringify({ usd: 1, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, requests: 2, budgetStop: false }), { status: 200 });
    }) as typeof fetch;
    const now = new Date("2026-10-20T10:00:00Z");
    const ch = apiKeyChannel({ label: "anthropic-key-main", model: "claude-sonnet-5-5", proxyAdminUrl: "http://127.0.0.1:8788", secretPath, fetchImpl, now: () => now });
    const runId = "r_" + ulid();
    const c = await ch.issueTaskCredential({ taskId: "t_fix_discount", runId, attempt: 1, budgetUsd: 2, ttlMin: 35 });
    const v = verifyTaskToken(secret, c.token, Math.floor(now.getTime() / 1000));
    expect(v.ok && v.claims).toMatchObject({ t: "t_fix_discount", r: runId, b: 2 });
    expect(c.expiresAt).toBe("2026-10-20T10:35:00.000Z");
    expect(c.tokenHash).toMatch(/^sha256:/);
    expect(ch.sandboxEnv(c)).toEqual({ ANTHROPIC_BASE_URL: "http://egress-gate", ANTHROPIC_API_KEY: c.token });
    expect(c.token.startsWith("mdt_")).toBe(true);
    await ch.revokeTaskCredential(runId);
    expect((await ch.usage(runId)).requests).toBe(2);
    expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe(`Bearer ${adminBearer(secret)}`);
    const bad = apiKeyChannel({ label: "anthropic-key-main", model: "claude-sonnet-5-5", proxyAdminUrl: "http://x", secretPath, fetchImpl: (async () => new Response(null, { status: 500 })) as typeof fetch });
    await expect(bad.revokeTaskCredential(runId)).rejects.toThrow(MandatError);
    await expect(bad.usage(runId)).rejects.toThrow(MandatError);
  });

  it("D-925: with an org, the org's own keys go to the proxy before the token, and the token names the org", async () => {
    const ORG = "a0000000-0000-4000-8000-00000000000a";
    const calls: { url: string; body: string; auth: string | null }[] = [];
    const fetchImpl = (async (url: URL | string, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? ""), auth: new Headers(init?.headers).get("authorization") });
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const key = ["sk", "ant", "test", randomBytes(16).toString("hex")].join("-");
    const ch = apiKeyChannel({ label: "anthropic-key-main", model: "claude-sonnet-5-5", proxyAdminUrl: "http://proxy:8788", secretPath, fetchImpl, org: { id: ORG, keys: () => Promise.resolve({ anthropic: key, openai: null }) } });
    const c = await ch.issueTaskCredential({ taskId: "t_x", runId: "r_" + ulid(), attempt: 1, budgetUsd: 1, ttlMin: 5 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://proxy:8788/admin/org-keys");
    expect(calls[0]?.auth).toBe(`Bearer ${adminBearer(secret)}`);
    expect(JSON.parse(calls[0]?.body ?? "")).toEqual({ org: ORG, keys: { anthropic: key } });
    const v = verifyTaskToken(secret, c.token, Math.floor(Date.now() / 1000));
    expect(v.ok && v.claims.o).toBe(ORG);
    expect(c.token).not.toContain(key);
    expect(ch.sandboxEnv(c)).not.toEqual(expect.objectContaining({ ANTHROPIC_API_KEY: key }));
    // a proxy that refuses the keys stops the run before a token exists
    const bad = apiKeyChannel({ label: "anthropic-key-main", model: "claude-sonnet-5-5", proxyAdminUrl: "http://proxy:8788", secretPath, fetchImpl: (async () => new Response(null, { status: 400 })) as typeof fetch, org: { id: ORG, keys: () => Promise.resolve({ anthropic: key, openai: null }) } });
    await expect(bad.issueTaskCredential({ taskId: "t_x", runId: "r_" + ulid(), attempt: 1, budgetUsd: 1, ttlMin: 5 })).rejects.toMatchObject({ code: "E_PROXY_DOWN" });
  });

  it("D-930: pushOrgKeys hands the org's keys to the proxy and says which providers the org holds", async () => {
    const ORG = "c0000000-0000-4000-8000-00000000000c";
    const calls: { url: string; body: string; auth: string | null }[] = [];
    const fetchImpl = (async (url: URL | string, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? ""), auth: new Headers(init?.headers).get("authorization") });
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const key = ["sk", "test", "oai", randomBytes(16).toString("hex")].join("-");
    const held = await pushOrgKeys({ proxyAdminUrl: "http://proxy:8788", secretPath, fetchImpl, org: { id: ORG, keys: () => Promise.resolve({ anthropic: null, openai: key }) } });
    expect(held).toEqual(["openai"]);
    expect(calls).toEqual([{ url: "http://proxy:8788/admin/org-keys", body: JSON.stringify({ org: ORG, keys: { openai: key } }), auth: `Bearer ${adminBearer(secret)}` }]);
    await expect(pushOrgKeys({ proxyAdminUrl: "http://proxy:8788", secretPath, fetchImpl: (async () => new Response(null, { status: 401 })) as typeof fetch, org: { id: ORG, keys: () => Promise.resolve({ anthropic: null, openai: key }) } })).rejects.toMatchObject({ code: "E_PROXY_DOWN" });
  });

  it("D-925: channelFor passes the org to the key channels", async () => {
    const ORG = "b0000000-0000-4000-8000-00000000000b";
    const fetchImpl = (async () => new Response(null, { status: 204 })) as typeof fetch;
    const ch = channelFor({ kind: "api_key", label: "openai-key-main", model: "gpt-5-codex" }, { proxyAdminUrl: "http://proxy:8788", secretPath, fetchImpl, org: { id: ORG, keys: () => Promise.resolve({ anthropic: null, openai: null }) } });
    const c = await ch.issueTaskCredential({ taskId: "t_x", runId: "r_" + ulid(), attempt: 1, budgetUsd: 1, ttlMin: 5 });
    const v = verifyTaskToken(secret, c.token, Math.floor(Date.now() / 1000));
    expect(v.ok && v.claims).toMatchObject({ o: ORG, p: "openai" });
  });

  it("D-811: revoke и usage към проксито, което не отговаря, спират с ясна причина", async () => {
    // a proxy that never answers: only the call's own signal ends the wait
    const hang = ((_u: URL | string, init?: RequestInit) =>
      new Promise<Response>((_r, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error));
      })) as typeof fetch;
    const ch = apiKeyChannel({ label: "anthropic-key-main", model: "claude-sonnet-5-5", proxyAdminUrl: "http://x", secretPath, fetchImpl: hang, adminMs: 30 });
    const runId = ulid();
    await expect(ch.revokeTaskCredential(runId)).rejects.toMatchObject({ code: "E_PROXY_DOWN", message: expect.stringMatching(/did not answer/) as unknown });
    await expect(ch.usage(runId)).rejects.toMatchObject({ code: "E_PROXY_DOWN", message: expect.stringMatching(/did not answer/) as unknown });
  });

  it("cli_profile → E_CHANNEL_UNSUPPORTED", () => {
    const o = { proxyAdminUrl: "http://x", secretPath };
    expect(() => channelFor({ label: "x", kind: "cli_profile", model: "m" }, o)).toThrow(expect.objectContaining({ code: "E_CHANNEL_UNSUPPORTED" }));
    expect(() => channelFor({ label: "x", kind: "api_key", model: "m" }, o)).toThrow(expect.objectContaining({ code: "E_CHANNEL_UNSUPPORTED" }));
    expect(channelFor({ label: "anthropic-key-main", kind: "api_key", model: "claude-sonnet-5-5" }, o).kind).toBe("api_key");
  });
  it("E3в: openai-key канал — токен с p=openai, OPENAI_API_KEY в пясъчника, маршрут /v1/responses", async () => {
    const { channelFor, OPENAI_KEY_ROUTES } = await import("./index.js");
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = mkdtempSync(path.join(os.tmpdir(), "ch-"));
    const sp = path.join(dir, "secret");
    const sec = Buffer.alloc(32, 7);
    writeFileSync(sp, sec);
    const oc = channelFor({ label: "openai-key-demo", kind: "api_key", model: "gpt-5-codex" }, { proxyAdminUrl: "http://x", secretPath: sp });
    expect(oc.provider).toBe("openai");
    const cred = await oc.issueTaskCredential({ taskId: "t_x", runId: "r_x", attempt: 1, budgetUsd: 1, ttlMin: 5 });
    const v = verifyTaskToken(sec, cred.token, Math.floor(Date.now() / 1000));
    expect(v.ok && v.claims.p).toBe("openai");
    expect(oc.sandboxEnv(cred)).toEqual({ OPENAI_API_KEY: cred.token });
    expect(oc.gateRoutes()).toEqual([...OPENAI_KEY_ROUTES]);
    expect(() => channelFor({ label: "openai-key-x", kind: "api_key", model: "m" }, { proxyAdminUrl: "http://x", secretPath: sp })).toThrow();
  });
});
