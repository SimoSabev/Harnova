import { describe, expect, it } from "vitest";
import { VOICE_TOOLS } from "@mandat/contract";
import { HARNOVA_DEFAULT, harnovaRules } from "@mandat/contract";
import { ELEVEN_BASE, VoiceError, choosePronunciation, elevenAgentBody, elevenToolConfig, ensureVoiceAgent, syncVoiceAgent, voiceSay, voiceSignedUrl } from "./voice-upstream.js";

// D-556: Jarvis on ElevenLabs Agents. The key stays in the proxy (AGENTS.md rule 2): the proxy creates the person's
// agent and its tools, and hands out a short-lived signed URL only (docs: elevenlabs.io/docs/eleven-agents, 20.11.2026).
const KEY = "xi_" + "k".repeat(40);

interface Call { method: string; url: string; headers: Record<string, string>; body: unknown }
function fakeEleven(o: { agentMissing?: boolean; signed?: string; agentVoice?: string; dictRefused?: boolean; freePlan?: boolean } = {}) {
  const calls: Call[] = [];
  let n = 0;
  let d = 0;
  const f = async (url: string | URL, init?: RequestInit): Promise<Response> => {
    const u = String(url);
    const method = init?.method ?? "GET";
    calls.push({ method, url: u, headers: Object.fromEntries(new Headers(init?.headers).entries()), body: init?.body ? JSON.parse(String(init.body)) : null });
    if (method === "POST" && u === `${ELEVEN_BASE}/v1/convai/tools`) return Response.json({ id: `tool_${++n}` });
    if (method === "POST" && u === `${ELEVEN_BASE}/v1/convai/agents/create`) return Response.json({ agent_id: "agent_new" });
    if (method === "POST" && u === `${ELEVEN_BASE}/v1/pronunciation-dictionaries/add-from-rules`) return o.dictRefused ? Response.json({ detail: { status: "missing_permissions", message: "no" } }, { status: 403 }) : Response.json({ id: `dict_${++d}`, version_id: `ver_${d}`, name: "x" });
    if (method === "POST" && u.startsWith(`${ELEVEN_BASE}/v1/text-to-speech/`) && o.freePlan) return Response.json({ detail: { status: "payment_required", message: "Free users cannot use library voices via the API." } }, { status: 402 });
    if (method === "POST" && u.startsWith(`${ELEVEN_BASE}/v1/text-to-speech/`)) return new Response(new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]), { headers: { "content-type": "audio/mpeg" } });
    if (method === "GET" && u.startsWith(`${ELEVEN_BASE}/v1/convai/agents/`)) return o.agentMissing ? new Response("{}", { status: 404 }) : Response.json({ agent_id: u.split("/").pop(), conversation_config: { tts: { voice_id: o.agentVoice ?? "voice_old" } } });
    if (method === "PATCH") return Response.json({ agent_id: u.split("/").pop() });
    if (u.startsWith(`${ELEVEN_BASE}/v1/convai/conversation/get-signed-url`)) return Response.json({ signed_url: o.signed ?? "wss://api.elevenlabs.io/v1/convai/conversation?agent_id=agent_new&conversation_signature=abc" });
    return new Response("{}", { status: 500 });
  };
  return { f, calls };
}

describe("Jarvis on ElevenLabs: the agent and its tools (D-556)", () => {
  it("a client tool: the contract's name, description and parameters as JSON schema; the agent waits for the answer", () => {
    const t = VOICE_TOOLS.find((x) => x.name === "open_screen");
    if (!t) throw new Error("no open_screen");
    expect(elevenToolConfig(t)).toEqual({
      tool_config: {
        type: "client", name: "open_screen", description: t.description, expects_response: true, response_timeout_secs: 20,
        parameters: { type: "object", properties: { screen: { type: "string", description: "Кой екран", enum: [...(t.params[0]?.enum ?? [])] }, project_id: { type: "string", description: "Проект, ако екранът е за проект" } }, required: ["screen"] },
      },
    });
  });

  it("the agent speaks Bulgarian with Eleven v4, listens with Scribe, uses the given tools and needs a signed URL", () => {
    const b = elevenAgentBody({ voiceId: "voice_1", toolIds: ["tool_1"], llm: "claude-haiku-5-5" });
    expect(b.conversation_config.agent.language).toBe("bg");
    expect(b.conversation_config.agent.prompt.tool_ids).toEqual(["tool_1"]);
    expect(b.conversation_config.agent.prompt.llm).toBe("claude-haiku-5-5");
    expect(b.conversation_config.tts).toEqual({ voice_id: "voice_1", model_id: "eleven_v4_turbo", speed: 1.1 });
    expect(b.conversation_config.asr.provider).toBe("scribe_realtime");
    expect(b.platform_settings.auth.enable_auth).toBe(true);
    // D-596: the voice is Nova, the assistant of Harnova; the old names are gone
    expect(b.name).toBe("Harnova · Nova");
    expect(b.conversation_config.agent.prompt.prompt).toMatch(/^Ти си Nova, асистентът на Harnova/);
    expect(b.conversation_config.agent.prompt.prompt).not.toMatch(/Jarvis|Мандат|Mandat|харнес/i);
    expect(b.conversation_config.agent.prompt.prompt).toMatch(/TOTP/);
  });

  it("D-807: a session may replace only the first message and the prompt (Nova on stage); nothing else", () => {
    const b = elevenAgentBody({ voiceId: "voice_1", toolIds: [] });
    expect(b.platform_settings.overrides).toEqual({ conversation_config_override: { agent: { first_message: true, prompt: { prompt: true } } } });
  });

  it("D-584: answers as soon as the person stops, starts thinking in the pause, can be cut off even in the greeting", () => {
    const c = elevenAgentBody({ voiceId: "voice_1", toolIds: [] }).conversation_config;
    expect(c.turn).toEqual({ turn_eagerness: "eager", speculative_turn: true });
    expect(c.agent.disable_first_message_interruptions).toBe(false);
    expect(c.agent.first_message.length).toBeLessThan(40);
  });

  it("first time: creates every tool, then the agent; the key goes only in xi-api-key", async () => {
    const { f, calls } = fakeEleven();
    const r = await ensureVoiceAgent({ fetch: f, key: KEY, voiceId: "voice_1", prev: null });
    expect(r.agent_id).toBe("agent_new");
    expect(r.tool_ids).toHaveLength(VOICE_TOOLS.length);
    expect(calls.filter((c) => c.url.endsWith("/v1/convai/tools"))).toHaveLength(VOICE_TOOLS.length);
    expect(calls.at(-1)?.url).toBe(`${ELEVEN_BASE}/v1/convai/agents/create`);
    for (const c of calls) {
      expect(c.headers["xi-api-key"]).toBe(KEY);
      expect(JSON.stringify(c.body)).not.toContain(KEY);
      expect(c.url).not.toContain(KEY);
    }
  });

  it("the same settings again: nothing is created; changed settings: new tools and the agent is updated in place", async () => {
    const first = fakeEleven();
    const prev = await ensureVoiceAgent({ fetch: first.f, key: KEY, voiceId: "voice_1", prev: null });
    const same = fakeEleven();
    expect(await ensureVoiceAgent({ fetch: same.f, key: KEY, voiceId: "voice_1", prev })).toEqual(prev);
    expect(same.calls.filter((c) => c.method !== "GET")).toEqual([]);
    const changed = fakeEleven();
    const r = await ensureVoiceAgent({ fetch: changed.f, key: KEY, voiceId: "voice_2", prev });
    expect(r.agent_id).toBe(prev.agent_id);
    expect(changed.calls.some((c) => c.method === "PATCH" && c.url === `${ELEVEN_BASE}/v1/convai/agents/${prev.agent_id}`)).toBe(true);
  });

  it("an agent deleted at ElevenLabs is created again", async () => {
    const prev = await ensureVoiceAgent({ fetch: fakeEleven().f, key: KEY, voiceId: "voice_1", prev: null });
    const gone = fakeEleven({ agentMissing: true });
    const r = await ensureVoiceAgent({ fetch: gone.f, key: KEY, voiceId: "voice_1", prev: { ...prev, agent_id: "agent_old" } });
    expect(r.agent_id).toBe("agent_new");
  });

  it("a signed URL only from ElevenLabs over wss; anything else is refused", async () => {
    expect(await voiceSignedUrl({ fetch: fakeEleven().f, key: KEY, agentId: "agent_new" })).toMatch(/^wss:\/\/api\.elevenlabs\.io\//);
    await expect(voiceSignedUrl({ fetch: fakeEleven({ signed: "wss://evil.example/x" }).f, key: KEY, agentId: "agent_new" })).rejects.toThrow(/voice_bad_signed_url/);
    await expect(voiceSignedUrl({ fetch: fakeEleven().f, key: KEY, agentId: "../x" })).rejects.toThrow(/voice_bad_agent/);
  });
});

describe("Harnova is said with the stress on the first syllable (D-820)", () => {
  it("the agent's speech goes through the dictionary; a longer call (the tour and the questions after it)", () => {
    const c = elevenAgentBody({ voiceId: "voice_1", toolIds: [], dict: { id: "dict_1", version_id: "ver_1" } }).conversation_config;
    expect(c.tts.pronunciation_dictionary_locators).toEqual([{ pronunciation_dictionary_id: "dict_1", version_id: "ver_1" }]);
    expect(c.conversation.max_duration_seconds).toBe(1800);
    expect(elevenAgentBody({ voiceId: "voice_1", toolIds: [] }).conversation_config.tts).not.toHaveProperty("pronunciation_dictionary_locators");
  });
  it("first time: the dictionary is made and the agent uses it; the same settings again make nothing", async () => {
    const { f, calls } = fakeEleven();
    const r = await ensureVoiceAgent({ fetch: f, key: KEY, voiceId: "voice_1", prev: null });
    const made = calls.find((c) => c.url.endsWith("/v1/pronunciation-dictionaries/add-from-rules"));
    // D-821: the rules of the chosen variant (the default until Simo picks one by ear)
    expect((made?.body as { rules: unknown[] }).rules).toEqual(harnovaRules(HARNOVA_DEFAULT));
    expect(made?.headers["xi-api-key"]).toBe(KEY);
    const create = calls.find((c) => c.url.endsWith("/v1/convai/agents/create"));
    expect((create?.body as { conversation_config: { tts: { pronunciation_dictionary_locators: unknown } } }).conversation_config.tts.pronunciation_dictionary_locators).toEqual([{ pronunciation_dictionary_id: "dict_1", version_id: "ver_1" }]);
    expect(r.dict).toMatchObject({ id: "dict_1", version_id: "ver_1" });
    const again = fakeEleven();
    expect(await ensureVoiceAgent({ fetch: again.f, key: KEY, voiceId: "voice_2", prev: r })).toMatchObject({ dict: r.dict });
    expect(again.calls.some((c) => c.url.includes("pronunciation-dictionaries"))).toBe(false);
  });
  it("a dictionary that could not be made is tried again an hour later — not at every session, never remaking the tools", async () => {
    const made = await ensureVoiceAgent({ fetch: fakeEleven({ dictRefused: true }).f, key: KEY, voiceId: "voice_1", prev: null, now: 0 });
    expect(made.dict_tried_at).toBe(0);
    const soon = fakeEleven();
    expect(await syncVoiceAgent({ fetch: soon.f, key: KEY, prev: made, now: 10 * 60_000 })).toEqual(made);
    expect(soon.calls.filter((c) => c.method !== "GET")).toEqual([]);
    const later = fakeEleven();
    const r = await syncVoiceAgent({ fetch: later.f, key: KEY, prev: made, now: 2 * 3_600_000 });
    expect(r.dict).toMatchObject({ id: "dict_1", version_id: "ver_1" });
    expect(r.dict_tried_at).toBeUndefined();
    expect(later.calls.some((c) => c.url.endsWith("/v1/convai/tools"))).toBe(false);
    const patch = later.calls.find((c) => c.method === "PATCH");
    expect((patch?.body as { conversation_config: { tts: { pronunciation_dictionary_locators: unknown } } }).conversation_config.tts.pronunciation_dictionary_locators).toEqual([{ pronunciation_dictionary_id: "dict_1", version_id: "ver_1" }]);
    expect(r.tool_ids).toEqual(made.tool_ids);
  });
  it("a key that may not make dictionaries: Nova still starts, without it", async () => {
    const { f, calls } = fakeEleven({ dictRefused: true });
    const r = await ensureVoiceAgent({ fetch: f, key: KEY, voiceId: "voice_1", prev: null });
    expect(r.agent_id).toBe("agent_new");
    expect(r.dict).toBeUndefined();
    const create = calls.find((c) => c.url.endsWith("/v1/convai/agents/create"));
    expect((create?.body as { conversation_config: { tts: object } }).conversation_config.tts).not.toHaveProperty("pronunciation_dictionary_locators");
  });
});

describe("Simo hears the variants and picks one; the tour's lines in her voice (D-821)", () => {
  const ready = async () => ensureVoiceAgent({ fetch: fakeEleven().f, key: KEY, voiceId: "voice_1", prev: null });

  it("say: the text in the agent's voice, through the chosen variant's dictionary, as mp3 (base64)", async () => {
    const st = await ready();
    const { f, calls } = fakeEleven();
    const r = await voiceSay({ fetch: f, key: KEY, state: st, text: "Това е Harnova." });
    expect(r.audio).toBe(Buffer.from([0x49, 0x44, 0x33, 1, 2, 3]).toString("base64"));
    const tts = calls.find((c) => c.url.includes("/v1/text-to-speech/"));
    expect(tts?.url).toBe(`${ELEVEN_BASE}/v1/text-to-speech/voice_1?output_format=mp3_44100_128`);
    expect(tts?.headers["xi-api-key"]).toBe(KEY);
    expect(tts?.body).toMatchObject({ text: "Това е Harnova.", model_id: "eleven_v4", language_code: "bg", pronunciation_dictionary_locators: [{ pronunciation_dictionary_id: st.dict?.id, version_id: st.dict?.version_id }] });
    // the agent's own dictionary: nothing new is made
    expect(calls.some((c) => c.url.includes("pronunciation-dictionaries"))).toBe(false);
    expect(r.state).toBe(st);
  });
  it("another variant to hear: its dictionary is made once and kept; the agent is not touched", async () => {
    const st = await ready();
    const a = fakeEleven();
    const r = await voiceSay({ fetch: a.f, key: KEY, state: st, text: "Това е Harnova.", saying: "schwa_spelling" });
    const made = a.calls.find((c) => c.url.endsWith("/add-from-rules"));
    expect((made?.body as { rules: unknown }).rules).toEqual(harnovaRules("schwa_spelling"));
    expect(r.state.tries?.schwa_spelling).toBeDefined();
    expect(a.calls.some((c) => c.method === "PATCH")).toBe(false);
    const b = fakeEleven();
    await voiceSay({ fetch: b.f, key: KEY, state: r.state, text: "Пак.", saying: "schwa_spelling" });
    expect(b.calls.some((c) => c.url.includes("pronunciation-dictionaries"))).toBe(false);
  });
  it("choose: the agent speaks with the picked variant from now on (its dictionary, no tools remade)", async () => {
    const st = await ready();
    const heard = await voiceSay({ fetch: fakeEleven().f, key: KEY, state: st, text: "x", saying: "ipa_schwa" });
    const { f, calls } = fakeEleven();
    const r = await choosePronunciation({ fetch: f, key: KEY, state: heard.state, saying: "ipa_schwa" });
    expect(r.pron).toBe("ipa_schwa");
    expect(r.dict).toEqual(heard.state.tries?.ipa_schwa);
    const patch = calls.find((c) => c.method === "PATCH");
    expect((patch?.body as { conversation_config: { tts: { pronunciation_dictionary_locators: unknown } } }).conversation_config.tts.pronunciation_dictionary_locators).toEqual([{ pronunciation_dictionary_id: r.dict?.id, version_id: r.dict?.version_id }]);
    expect(calls.some((c) => c.url.endsWith("/v1/convai/tools") || c.url.includes("add-from-rules"))).toBe(false);
    // a session afterwards keeps it
    const again = fakeEleven();
    expect(await syncVoiceAgent({ fetch: again.f, key: KEY, prev: r })).toEqual(r);
  });
  it("a key that may not make dictionaries: the line is said without one, and the next lines do not ask again (for an hour)", async () => {
    const st = await ready();
    const { pron: _p, dict: _d, ...noDict } = st;
    const a = fakeEleven({ dictRefused: true });
    const r = await voiceSay({ fetch: a.f, key: KEY, state: noDict, text: "Едно.", saying: "ipa_schwa", now: 0 });
    expect(r.state.dict_tried_at).toBe(0);
    const tts = a.calls.find((c) => c.url.includes("/v1/text-to-speech/"));
    expect(tts?.body).not.toHaveProperty("pronunciation_dictionary_locators");
    const b = fakeEleven();
    await voiceSay({ fetch: b.f, key: KEY, state: r.state, text: "Две.", saying: "ipa_schwa", now: 60_000 });
    expect(b.calls.some((c) => c.url.includes("add-from-rules"))).toBe(false);
  });
  it("a free plan with a library voice: voice_plan_required (the agent may use it, the TTS may not)", async () => {
    const st = await ready();
    await expect(voiceSay({ fetch: fakeEleven({ freePlan: true }).f, key: KEY, state: st, text: "Едно." })).rejects.toThrow(/voice_plan_required/);
  });
  it("say refuses an empty or too long text and an unknown model; with no agent yet it says so", async () => {
    const st = await ready();
    await expect(voiceSay({ fetch: fakeEleven().f, key: KEY, state: st, text: " " })).rejects.toThrow(/voice_bad_text/);
    await expect(voiceSay({ fetch: fakeEleven().f, key: KEY, state: st, text: "a".repeat(601) })).rejects.toThrow(/voice_bad_text/);
    await expect(voiceSay({ fetch: fakeEleven().f, key: KEY, state: st, text: "a", model: "gpt" as "eleven_v4" })).rejects.toThrow(/voice_bad_model/);
    const { voice_id: _voice, ...noVoice } = st;
    await expect(voiceSay({ fetch: fakeEleven().f, key: KEY, state: noVoice, text: "a" })).rejects.toThrow(/voice_no_agent/);
  });
});

describe("why ElevenLabs refused (D-579)", () => {
  const refusing = (status: number, body: unknown) => async (url: string | URL, init?: RequestInit): Promise<Response> => {
    const u = String(url);
    if ((init?.method ?? "GET") === "POST" && u === `${ELEVEN_BASE}/v1/convai/tools`) return Response.json({ id: "tool_1" });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  const refusal = async (f: ReturnType<typeof refusing>): Promise<VoiceError> => {
    try {
      await ensureVoiceAgent({ fetch: f, key: KEY, voiceId: "voice_1", prev: null });
    } catch (e) {
      if (e instanceof VoiceError) return e;
    }
    throw new Error("no VoiceError");
  };

  it("the code stays; the detail says the status and ElevenLabs' own message (a validation list or a message), short, never the key", async () => {
    const e = await refusal(refusing(422, { detail: [{ loc: ["body", "conversation_config", "agent", "language"], msg: "Input should be 'en', 'de' or 'fr'", type: "literal_error" }] }));
    expect(e.code).toBe("voice_agent_create_failed");
    expect(e.detail).toBe("422 body.conversation_config.agent.language: Input should be 'en', 'de' or 'fr'");
    const m = await refusal(refusing(400, { detail: { status: "invalid_tts_model", message: "Model eleven_v4_turbo is not available" } }));
    expect(m.detail).toBe("400 invalid_tts_model: Model eleven_v4_turbo is not available");
    const long = await refusal(refusing(400, { detail: { message: `${KEY} ${"x".repeat(500)}` } }));
    expect(long.detail.length).toBeLessThanOrEqual(300);
    expect(long.detail).not.toContain(KEY);
  });

  it("a body that is not JSON: just the status", async () => {
    const f = async (url: string | URL, init?: RequestInit): Promise<Response> => ((init?.method ?? "GET") === "POST" && String(url).endsWith("/v1/convai/tools") ? Response.json({ id: "t" }) : new Response("<html>bad gateway</html>", { status: 502 }));
    expect((await refusal(f)).detail).toBe("502");
  });
});

describe("Jarvis keeps itself current (D-588)", () => {
  it("an agent made with an older tool list is updated at the next session, with the voice it already has; the new state remembers the voice", async () => {
    const { f, calls } = fakeEleven({ agentVoice: "voice_7" });
    const stale = { agent_id: "agent_old", tool_ids: ["t1"], hash: "old-hash" };
    const next = await syncVoiceAgent({ fetch: f, key: KEY, prev: stale });
    expect(next.agent_id).toBe("agent_old");
    expect(next.voice_id).toBe("voice_7");
    expect(next.tool_ids).toHaveLength(VOICE_TOOLS.length);
    const patch = calls.find((c) => c.method === "PATCH");
    expect((patch?.body as { conversation_config: { tts: { voice_id: string } } }).conversation_config.tts.voice_id).toBe("voice_7");
    // D-596: an agent made before the rename (Jarvis) becomes Nova at the next session, through this same sync
    expect((patch?.body as { name: string }).name).toBe("Harnova · Nova");
  });

  it("a current agent: nothing is created or changed", async () => {
    const first = fakeEleven();
    const made = await ensureVoiceAgent({ fetch: first.f, key: KEY, voiceId: "voice_1", prev: null });
    const again = fakeEleven();
    expect(await syncVoiceAgent({ fetch: again.f, key: KEY, prev: made })).toEqual(made);
    expect(again.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
});

