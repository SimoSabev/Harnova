import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";
import type net from "node:net";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { ulid } from "@mandat/contract";
import { adminBearer, createProxyServer, mintTaskToken, verifyTaskToken } from "./index.js";
import type { RequestLine, TokenClaims } from "./index.js";

// D-925: in the online web every profile (its org) pays with its own key. The worker hands the proxy the org's keys over
// the admin port before a run; the task token names the org (claim o). The agent still sees only its mdt_ token. The
// operator's key is a fallback only when the operator turned it on (MANDAT_PROXY_OPERATOR_FALLBACK=1).
const secret = randomBytes(32);
const NOW = 1_792_454_400;
const ORG_A = "a0000000-0000-4000-8000-00000000000a";
const ORG_B = "b0000000-0000-4000-8000-00000000000b";
const ORG_C = "c0000000-0000-4000-8000-00000000000c";
const k = (who: string) => ["sk", "ant", "test", who, randomBytes(18).toString("base64url")].join("-"); // test values only
const KEY_A = k("a");
const KEY_B = k("b");
const KEY_OP = k("operator");
const OAI_A = ["sk", "test", "oai", randomBytes(18).toString("base64url")].join("-");

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (closers.length) await closers.pop()?.();
});
async function listen(s: http.Server): Promise<string> {
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  closers.push(() => new Promise((r) => { s.closeAllConnections(); s.close(() => r()); }));
  return `http://127.0.0.1:${(s.address() as net.AddressInfo).port}`;
}
function call(base: string, p: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const r = http.request(base + p, { method: o.method ?? "POST", headers: o.headers ?? {} }, (res) => {
      let b = "";
      res.on("data", (c: Buffer) => (b += c.toString()));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b }));
    });
    r.on("error", reject);
    r.end(o.body);
  });
}
async function upstream() {
  const seen: { key: string | undefined; auth: string | undefined }[] = [];
  const s = http.createServer((req, res) => {
    seen.push({ key: req.headers["x-api-key"] as string | undefined, auth: req.headers.authorization });
    req.resume();
    req.on("end", () => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ usage: { input_tokens: 10, output_tokens: 1 } })));
  });
  return { url: await listen(s), seen };
}
async function proxy(o: { fallback?: boolean; operatorKey?: string } = {}) {
  const up = await upstream();
  const dir = mkdtempSync(path.join(tmpdir(), "orgk-"));
  const logs: RequestLine[] = [];
  const p = createProxyServer({
    secret, apiKey: o.operatorKey ?? "", upstream: up.url, usageLogPath: path.join(dir, "usage.jsonl"), now: () => NOW * 1000, log: (l) => logs.push(l), allowHttpUpstream: true,
    openai: { apiKey: "", upstream: up.url, prices: { "gpt-5-codex": { input: 1, cached_input: 0.1, output: 2 } } },
    orgKeys: { operatorFallback: o.fallback === true },
  });
  const inf = await listen(p.inference);
  const adm = await listen(p.admin);
  const setOrg = (org: string, keys: Record<string, string>, bearer = adminBearer(secret)) =>
    call(adm, "/admin/org-keys", { headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: JSON.stringify({ org, keys }) });
  return { inf, adm, up, logs, setOrg };
}
const token = (over: Partial<TokenClaims> = {}) => mintTaskToken(secret, { t: "t_x", r: `r_${ulid()}`, a: 1, e: NOW + 600, b: 5, n: "aa", ...over });
const ask = (inf: string, t: string) => call(inf, "/v1/messages", { headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 1, messages: [] }) });

describe("each profile pays with its own key (D-925)", () => {
  it("a token names its org (claim o, a UUID); the verifier refuses anything else", () => {
    const v = verifyTaskToken(secret, token({ o: ORG_A }), NOW);
    expect(v.ok && v.claims.o).toBe(ORG_A);
    expect(verifyTaskToken(secret, token({ o: "not-a-uuid" }), NOW).ok).toBe(false);
  });

  it("A's run goes out with A's key and B's with B's — never the other's, never the operator's", async () => {
    const p = await proxy({ operatorKey: KEY_OP });
    expect((await p.setOrg(ORG_A, { anthropic: KEY_A })).status).toBe(204);
    expect((await p.setOrg(ORG_B, { anthropic: KEY_B })).status).toBe(204);
    expect((await ask(p.inf, token({ o: ORG_A }))).status).toBe(200);
    expect((await ask(p.inf, token({ o: ORG_B }))).status).toBe(200);
    expect((await ask(p.inf, token({ o: ORG_A }))).status).toBe(200);
    expect(p.up.seen.map((s) => s.key)).toEqual([KEY_A, KEY_B, KEY_A]);
    expect(p.up.seen.map((s) => s.key)).not.toContain(KEY_OP);
  });

  it("an org without a key is refused before anything leaves; a token without an org too", async () => {
    const p = await proxy({ operatorKey: KEY_OP });
    await p.setOrg(ORG_A, { anthropic: KEY_A });
    const none = await ask(p.inf, token({ o: ORG_C }));
    expect(none.status).toBe(403);
    expect(none.body).toContain("org_key_missing");
    const noOrg = await ask(p.inf, token());
    expect(noOrg.status).toBe(403);
    expect(noOrg.body).toContain("org_required");
    expect(p.up.seen).toEqual([]);
  });

  it("the operator's key is a fallback only when turned on", async () => {
    const p = await proxy({ operatorKey: KEY_OP, fallback: true });
    await p.setOrg(ORG_A, { anthropic: KEY_A });
    expect((await ask(p.inf, token({ o: ORG_C }))).status).toBe(200);
    expect((await ask(p.inf, token({ o: ORG_A }))).status).toBe(200);
    expect(p.up.seen.map((s) => s.key)).toEqual([KEY_OP, KEY_A]);
  });

  it("OpenAI too: the org's key as the bearer", async () => {
    const p = await proxy();
    await p.setOrg(ORG_A, { openai: OAI_A });
    const r = await call(p.inf, "/v1/responses", { headers: { authorization: `Bearer ${token({ o: ORG_A, p: "openai" })}`, "content-type": "application/json" }, body: JSON.stringify({ model: "gpt-5-codex", input: "hi" }) });
    expect(r.status).toBe(200);
    expect(p.up.seen[0]?.auth).toBe(`Bearer ${OAI_A}`);
  });

  it("setting keys needs the admin bearer and a UUID org; an empty set clears the org; keys never come back", async () => {
    const p = await proxy();
    expect((await p.setOrg(ORG_A, { anthropic: KEY_A }, "wrong")).status).toBe(401);
    expect((await p.setOrg("x", { anthropic: KEY_A })).status).toBe(400);
    expect((await p.setOrg(ORG_A, { anthropic: "short" })).status).toBe(400);
    expect((await p.setOrg(ORG_A, { anthropic: KEY_A })).status).toBe(204);
    const h = await call(p.adm, "/healthz", { method: "GET" });
    expect(h.body).not.toContain(KEY_A);
    expect((await p.setOrg(ORG_A, {})).status).toBe(204);
    expect((await ask(p.inf, token({ o: ORG_A }))).status).toBe(403);
    expect(JSON.stringify(p.logs)).not.toContain(KEY_A);
  });
});
