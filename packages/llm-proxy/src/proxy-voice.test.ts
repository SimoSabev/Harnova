import { mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";
import type net from "node:net";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { adminBearer, bootTokenHash, createProxyServer, mintBootToken } from "./index.js";
import { ELEVEN_BASE } from "./voice-upstream.js";

// D-556: the proxy holds the ElevenLabs key (boot payload "voice"), makes the person's Jarvis agent and hands out a
// signed URL — over the loopback admin port only, never the key itself.
const secret = randomBytes(32);
const XI = ["xi", randomBytes(30).toString("base64url")].join("_");
const NOW = 1_792_454_400;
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
/** D-861: `accounts` — ElevenLabs knows only the agents and dictionaries made since the last `switchAccount()` (a key of
 * another account); an unknown id is a 404, as seen live on 3.12.2026 */
function fakeEleven(o: { refuseCreate?: boolean; accounts?: boolean } = {}) {
  const keys: string[] = [];
  let n = 0;
  const agents = new Set<string>();
  const dicts = new Set<string>();
  const unknownAgent = (id: string) => o.accounts === true && !agents.has(id);
  const notFound = (id: string) => Response.json({ detail: { status: "document_not_found", message: `Document with id ${id} not found.` } }, { status: 404 });
  const badDict = (body: string | undefined) => {
    if (!o.accounts) return false;
    const ids = [...(body ?? "").matchAll(/"pronunciation_dictionary_id":"([^"]+)"/g)].map((m) => m[1] ?? "");
    return ids.some((id) => !dicts.has(id));
  };
  const refusedDict = () => Response.json({ detail: { status: "invalid_pronunciation_dictionary_locators", message: "Pronunciation dictionary x (version: y) not found. Please make sure that your account can access all the pronunciation dictionaries." } }, { status: 404 });
  const f = async (url: string, init?: RequestInit): Promise<Response> => {
    keys.push(new Headers(init?.headers).get("xi-api-key") ?? "");
    const m = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    if (m === "POST" && url === `${ELEVEN_BASE}/v1/convai/tools`) return Response.json({ id: `tool_${++n}` });
    if (m === "POST" && url === `${ELEVEN_BASE}/v1/convai/agents/create`) {
      if (o.refuseCreate) return Response.json({ detail: [{ loc: ["body", "conversation_config", "agent", "language"], msg: "bad language" }] }, { status: 422 });
      if (badDict(body)) return refusedDict();
      const id = o.accounts ? `agent_j${++n}` : "agent_j";
      agents.add(id);
      return Response.json({ agent_id: id });
    }
    if (m === "GET" && url.startsWith(`${ELEVEN_BASE}/v1/convai/agents/`)) return unknownAgent(url.split("/").pop() ?? "") ? notFound("x") : Response.json({ conversation_config: { tts: { voice_id: "voice_1" } } });
    if (url.startsWith(`${ELEVEN_BASE}/v1/convai/conversation/get-signed-url`)) {
      const id = new URL(url).searchParams.get("agent_id") ?? "";
      return unknownAgent(id) ? notFound(id) : Response.json({ signed_url: `wss://api.elevenlabs.io/v1/convai/conversation?agent_id=${id}&conversation_signature=s` });
    }
    if (m === "PATCH" && url.startsWith(`${ELEVEN_BASE}/v1/convai/agents/`)) {
      const id = url.split("/").pop() ?? "";
      return unknownAgent(id) ? notFound(id) : badDict(body) ? refusedDict() : Response.json({ agent_id: id });
    }
    if (m === "POST" && url === `${ELEVEN_BASE}/v1/pronunciation-dictionaries/add-from-rules`) {
      dicts.add(`dict_${++n}`);
      return Response.json({ id: `dict_${n}`, version_id: `ver_${n}` });
    }
    if (m === "POST" && url.startsWith(`${ELEVEN_BASE}/v1/text-to-speech/`)) return badDict(body) ? refusedDict() : new Response(new Uint8Array([0x49, 0x44, 0x33, 9]), { headers: { "content-type": "audio/mpeg" } });
    return new Response("{}", { status: 500 });
  };
  const switchAccount = () => {
    agents.clear();
    dicts.clear();
  };
  return { f, keys, switchAccount };
}
async function proxy(bootBody: unknown, o: { refuseCreate?: boolean; accounts?: boolean; voiceLog?: (l: { voice_error: string; detail: string }) => void } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "voice-"));
  const t = mintBootToken();
  const el = fakeEleven(o);
  const p = createProxyServer({
    secret, apiKey: "", upstream: "http://127.0.0.1:9", usageLogPath: path.join(dir, "usage.jsonl"), now: () => NOW * 1000, log: () => undefined,
    boot: { tokenHash: bootTokenHash(t), expiresAtMs: (NOW + 60) * 1000, spentFile: path.join(dir, "boot-spent") }, voiceFetch: el.f,
    ...(o.voiceLog ? { voiceLog: o.voiceLog } : {}),
  });
  const adm = await listen(p.admin);
  await listen(p.inference);
  const b = await call(adm, "/admin/boot", { headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify(bootBody) });
  return { adm, dir, el, boot: b.status };
}
const auth = { authorization: `Bearer ${adminBearer(secret)}`, "content-type": "application/json" };

describe("Jarvis through the proxy (D-556)", () => {
  it("boot takes {voice: {elevenlabs}}; healthz names the provider, never the key", async () => {
    const p = await proxy({ voice: { elevenlabs: XI } });
    expect(p.boot).toBe(204);
    const h = await call(p.adm, "/healthz", { method: "GET" });
    expect(JSON.parse(h.body).providers).toContain("elevenlabs");
    expect(h.body).not.toContain(XI);
  });

  it("boot refuses an unknown voice provider or a value that is not a key", async () => {
    expect((await proxy({ voice: { elevenlabs: "short" } })).boot).toBe(400);
    expect((await proxy({ voice: { acme: XI } })).boot).toBe(400);
  });

  it("admin: the agent is made once and kept on disk (not secret); a session gets only a signed URL", async () => {
    const p = await proxy({ voice: { elevenlabs: XI } });
    const a = await call(p.adm, "/admin/voice/agent", { headers: auth, body: JSON.stringify({ voice_id: "voice_1" }) });
    expect([a.status, JSON.parse(a.body)]).toEqual([200, { agent_id: "agent_j" }]);
    const saved = readFileSync(path.join(p.dir, "voice-agent.json"), "utf8");
    expect(saved).toContain("agent_j");
    expect(saved).not.toContain(XI);
    const s = await call(p.adm, "/admin/voice/session", { headers: auth, body: "{}" });
    expect(s.status).toBe(200);
    expect(JSON.parse(s.body)).toEqual({ signed_url: expect.stringMatching(/^wss:\/\/api\.elevenlabs\.io\//) });
    expect(s.body + a.body).not.toContain(XI);
    expect(p.el.keys.every((k) => k === XI)).toBe(true);
  });

  it("no admin bearer → 401; no key → 409 voice_not_configured; a session before the agent → 409 voice_no_agent", async () => {
    const p = await proxy({ voice: { elevenlabs: XI } });
    expect((await call(p.adm, "/admin/voice/session", { body: "{}" })).status).toBe(401);
    expect(JSON.parse((await call(p.adm, "/admin/voice/session", { headers: auth, body: "{}" })).body)).toEqual({ error: "voice_no_agent" });
    const none = await proxy({ anthropic: ["sk", "ant", "api03", "a".repeat(40)].join("-") });
    const r = await call(none.adm, "/admin/voice/agent", { headers: auth, body: JSON.stringify({ voice_id: "voice_1" }) });
    expect([r.status, JSON.parse(r.body)]).toEqual([409, { error: "voice_not_configured" }]);
    expect(existsSync(path.join(none.dir, "voice-agent.json"))).toBe(false);
  });

  it("a bad voice id is refused before anything is sent", async () => {
    const p = await proxy({ voice: { elevenlabs: XI } });
    const r = await call(p.adm, "/admin/voice/agent", { headers: auth, body: JSON.stringify({ voice_id: "../../x" }) });
    expect(r.status).toBe(400);
    expect(p.el.keys).toEqual([]);
  });

  it("D-579: ElevenLabs refuses → the answer is still only the code; the proxy's log says why, never the key", async () => {
    const lines: { voice_error: string; detail: string }[] = [];
    const p = await proxy({ voice: { elevenlabs: XI } }, { refuseCreate: true, voiceLog: (l) => lines.push(l) });
    const r = await call(p.adm, "/admin/voice/agent", { headers: auth, body: JSON.stringify({ voice_id: "voice_1" }) });
    expect([r.status, JSON.parse(r.body)]).toEqual([502, { error: "voice_agent_create_failed" }]);
    expect(lines).toEqual([{ voice_error: "voice_agent_create_failed", detail: "422 body.conversation_config.agent.language: bad language" }]);
    expect(JSON.stringify(lines)).not.toContain(XI);
  });

  it("D-588: a session with an agent from an older tool list updates it first, then hands out the signed URL", async () => {
    const p = await proxy({ voice: { elevenlabs: XI } });
    writeFileSync(path.join(p.dir, "voice-agent.json"), JSON.stringify({ agent_id: "agent_j", tool_ids: ["tool_old"], hash: "old" }));
    const s = await call(p.adm, "/admin/voice/session", { headers: auth, body: "{}" });
    expect(s.status).toBe(200);
    const saved = JSON.parse(readFileSync(path.join(p.dir, "voice-agent.json"), "utf8")) as { tool_ids: string[]; hash: string };
    expect(saved.hash).not.toBe("old");
    expect(saved.tool_ids.length).toBeGreaterThan(1);
  });

  it("D-821: say — a line in her voice as mp3 (base64); pronunciation — the variant she speaks with, kept on disk", async () => {
    const p = await proxy({ voice: { elevenlabs: XI } });
    await call(p.adm, "/admin/voice/agent", { headers: auth, body: JSON.stringify({ voice_id: "voice_1" }) });
    const said = await call(p.adm, "/admin/voice/say", { headers: auth, body: JSON.stringify({ text: "Това е Harnova.", saying: "schwa_spelling" }) });
    expect(said.status).toBe(200);
    expect(JSON.parse(said.body)).toEqual({ audio: Buffer.from([0x49, 0x44, 0x33, 9]).toString("base64") });
    expect(JSON.parse(readFileSync(path.join(p.dir, "voice-agent.json"), "utf8")).tries.schwa_spelling).toBeDefined();
    const now = await call(p.adm, "/admin/voice/pronunciation", { headers: auth, body: "{}" });
    expect(JSON.parse(now.body)).toEqual({ pron: "cyrillic" });
    const picked = await call(p.adm, "/admin/voice/pronunciation", { headers: auth, body: JSON.stringify({ saying: "schwa_spelling" }) });
    expect([picked.status, JSON.parse(picked.body)]).toEqual([200, { pron: "schwa_spelling" }]);
    expect(JSON.parse(readFileSync(path.join(p.dir, "voice-agent.json"), "utf8")).pron).toBe("schwa_spelling");
    for (const r of [said, now, picked]) expect(r.body).not.toContain(XI);
  });
  it("D-821: a bad text or variant is refused before anything is sent; without the agent: voice_no_agent", async () => {
    const p = await proxy({ voice: { elevenlabs: XI } });
    expect(JSON.parse((await call(p.adm, "/admin/voice/say", { headers: auth, body: JSON.stringify({ text: "x" }) })).body)).toEqual({ error: "voice_no_agent" });
    await call(p.adm, "/admin/voice/agent", { headers: auth, body: JSON.stringify({ voice_id: "voice_1" }) });
    expect((await call(p.adm, "/admin/voice/say", { headers: auth, body: JSON.stringify({ text: 5 }) })).status).toBe(400);
    expect((await call(p.adm, "/admin/voice/say", { headers: auth, body: JSON.stringify({ text: "x", saying: "nope" }) })).status).toBe(400);
    expect((await call(p.adm, "/admin/voice/pronunciation", { headers: auth, body: JSON.stringify({ saying: "nope" }) })).status).toBe(400);
    expect((await call(p.adm, "/admin/voice/say", { body: "{}" })).status).toBe(401);
  });

  it("D-861: a key of another ElevenLabs account — the session, a line and the agent still work; the file is made again, never moved aside by hand", async () => {
    const lines: { voice_error: string; detail: string }[] = [];
    const p = await proxy({ voice: { elevenlabs: XI } }, { accounts: true, voiceLog: (l) => lines.push(l) });
    await call(p.adm, "/admin/voice/agent", { headers: auth, body: JSON.stringify({ voice_id: "voice_1" }) });
    const file = path.join(p.dir, "voice-agent.json");
    const before = JSON.parse(readFileSync(file, "utf8")) as { agent_id: string; dict: { id: string } };
    p.el.switchAccount();
    // a line first: the old dictionary is refused, a new one is made
    const said = await call(p.adm, "/admin/voice/say", { headers: auth, body: JSON.stringify({ text: "Това е Harnova." }) });
    expect(said.status).toBe(200);
    // the session: the old agent is not found → made again, then the signed URL for it
    const s = await call(p.adm, "/admin/voice/session", { headers: auth, body: "{}" });
    expect(s.status).toBe(200);
    const after = JSON.parse(readFileSync(file, "utf8")) as { agent_id: string; dict?: { id: string }; tries?: Record<string, { id: string }> };
    expect(after.agent_id).not.toBe(before.agent_id);
    expect(JSON.parse(s.body).signed_url).toContain(`agent_id=${after.agent_id}`);
    expect(JSON.stringify(after)).not.toContain(`"${before.dict.id}"`);
    // and "Create Nova" again works too
    p.el.switchAccount();
    const a = await call(p.adm, "/admin/voice/agent", { headers: auth, body: JSON.stringify({ voice_id: "voice_1" }) });
    expect(a.status).toBe(200);
    expect(JSON.parse(a.body).agent_id).not.toBe(after.agent_id);
    expect(lines.length).toBeGreaterThan(0);
    expect(JSON.stringify(lines) + s.body + a.body + said.body + readFileSync(file, "utf8")).not.toContain(XI);
  });
});
