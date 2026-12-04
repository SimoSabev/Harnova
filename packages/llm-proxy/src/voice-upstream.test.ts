import { describe, expect, it } from "vitest";
import { VOICE_TOOLS } from "@mandat/contract";
import { HARNOVA_DEFAULT, harnovaRules } from "@mandat/contract";
import { ELEVEN_BASE, VoiceError, choosePronunciation, elevenAgentBody, elevenToolConfig, ensureVoiceAgent, syncVoiceAgent, voiceSay, voiceSession, voiceSignedUrl } from "./voice-upstream.js";
import type { VoiceAgentState } from "./voice-upstream.js";

// D-556: Jarvis on ElevenLabs Agents. The key stays in the proxy (AGENTS.md rule 2): the proxy creates the person's
// agent and its tools, and hands out a short-lived signed URL only (docs: elevenlabs.io/docs/eleven-agents, 20.11.2026).
const KEY = "xi_" + "k".repeat(40);

interface Call { method: string; url: string; headers: Record<string, string>; body: unknown }
type Locators = { pronunciation_dictionary_id: string }[] | undefined;
/** D-861: `account` — what the key's account holds (made agents and dictionaries join it); an id it does not hold is a 404,
 * as ElevenLabs answers for an id made with a key of another account. `dictsUnusable` — every dictionary is refused. */
function fakeEleven(o: { agentMissing?: boolean; signed?: string; agentVoice?: string; dictRefused?: boolean; freePlan?: boolean; account?: { agents: string[]; dicts: string[] }; dictsUnusable?: boolean } = {}) {
  const calls: Call[] = [];
  let n = 0;
  let d = 0;
  const agents = new Set(o.account?.agents ?? []);
  const dicts = new Set(o.account?.dicts ?? []);
  const notFound = (id: string) => Response.json({ detail: { status: "document_not_found", message: `Document with id ${id} not found.` } }, { status: 404 });
  const knownAgent = (id: string) => !o.account || agents.has(id);
  const locatorsOk = (body: unknown): boolean => {
    const b = body as { conversation_config?: { tts?: { pronunciation_dictionary_locators?: Locators } }; pronunciation_dictionary_locators?: Locators } | null;
    const locs = b?.conversation_config?.tts?.pronunciation_dictionary_locators ?? b?.pronunciation_dictionary_locators ?? [];
    return locs.every((l) => !o.dictsUnusable && (!o.account || dicts.has(l.pronunciation_dictionary_id)));
  };
  const badDict = () => Response.json({ detail: { status: "invalid_pronunciation_dictionary_locators", message: "Pronunciation dictionary x (version: y) not found. Please make sure that your account can access all the pronunciation dictionaries." } }, { status: 404 });
  const f = async (url: string | URL, init?: RequestInit): Promise<Response> => {
    const u = String(url);
    const method = init?.method ?? "GET";
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, url: u, headers: Object.fromEntries(new Headers(init?.headers).entries()), body });
    if (method === "POST" && u === `${ELEVEN_BASE}/v1/convai/tools`) return Response.json({ id: `tool_${++n}` });
    if (method === "POST" && u === `${ELEVEN_BASE}/v1/convai/agents/create`) {
      if (!locatorsOk(body)) return badDict();
      agents.add("agent_new");
      return Response.json({ agent_id: "agent_new" });
    }
    if (method === "POST" && u === `${ELEVEN_BASE}/v1/pronunciation-dictionaries/add-from-rules`) {
      if (o.dictRefused) return Response.json({ detail: { status: "missing_permissions", message: "no" } }, { status: 403 });
      dicts.add(`dict_${++d}`);
      return Response.json({ id: `dict_${d}`, version_id: `ver_${d}`, name: "x" });
    }
    if (method === "POST" && u.startsWith(`${ELEVEN_BASE}/v1/text-to-speech/`) && o.freePlan) return Response.json({ detail: { status: "payment_required", message: "Free users cannot use library voices via the API." } }, { status: 402 });
    if (method === "POST" && u.startsWith(`${ELEVEN_BASE}/v1/text-to-speech/`)) return locatorsOk(body) ? new Response(new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]), { headers: { "content-type": "audio/mpeg" } }) : badDict();
    if (method === "GET" && u.startsWith(`${ELEVEN_BASE}/v1/convai/agents/`)) {
      const id = u.split("/").pop() ?? "";
      if (!knownAgent(id)) return notFound(id);
      return o.agentMissing ? new Response("{}", { status: 404 }) : Response.json({ agent_id: id, conversation_config: { tts: { voice_id: o.agentVoice ?? "voice_old" } } });
    }
    if (method === "PATCH") {
      const id = u.split("/").pop() ?? "";
      if (!knownAgent(id)) return notFound(id);
      return locatorsOk(body) ? Response.json({ agent_id: id }) : badDict();
    }
    if (u.startsWith(`${ELEVEN_BASE}/v1/convai/conversation/get-signed-url`)) {
      const id = new URL(u).searchParams.get("agent_id") ?? "";
      if (!knownAgent(id)) return notFound(id);
      return Response.json({ signed_url: o.signed ?? "wss://api.elevenlabs.io/v1/convai/conversation?agent_id=agent_new&conversation_signature=abc" });
    }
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

  it("say: the voice reads the Bulgarian stress (D-907), the length check is on the line as written", async () => {
    const st = await ready();
    const { f, calls } = fakeEleven();
    await voiceSay({ fetch: f, key: KEY, state: st, text: "Проекти: всеки има описание и правила." });
    const tts = calls.find((c) => c.url.includes("/v1/text-to-speech/"));
    expect(tts?.body).toMatchObject({ text: "Проекти: всеки има описание и правила\u0301." });
  });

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

describe("D-861: a key from another ElevenLabs account never blocks the voice (live 3.12.2026)", () => {
  // the state made with account A's key: its agent, tools and dictionaries (the variant Simo picked) — none exist in B
  const fromA = async (): Promise<VoiceAgentState> => {
    const made = await ensureVoiceAgent({ fetch: fakeEleven().f, key: KEY, voiceId: "voice_1", prev: null });
    const picked = await choosePronunciation({ fetch: fakeEleven().f, key: KEY, state: made, saying: "schwa_spelling" });
    const renamed = JSON.stringify(picked).replace(/"dict_(\d+)"/g, '"dict_A$1"').replace(/"ver_(\d+)"/g, '"ver_A$1"').replace(/"tool_(\d+)"/g, '"tool_A$1"').replace(/"agent_new"/g, '"agent_A"');
    return JSON.parse(renamed) as VoiceAgentState;
  };
  const accountB = () => fakeEleven({ account: { agents: [], dicts: [] } });
  const noA = (s: VoiceAgentState) => expect(JSON.stringify(s)).not.toMatch(/agent_A|tool_A|dict_A|ver_A/);

  it("a session: the saved agent is not found (404 document_not_found) → the agent, its tools and the dictionary are made again with this key, in the same request", async () => {
    const a = await fromA();
    const b = accountB();
    const saved: VoiceAgentState[] = [];
    const logged: VoiceError[] = [];
    const url = await voiceSession({ fetch: b.f, key: KEY, prev: a, now: 5, save: (s) => saved.push(s), log: (e) => logged.push(e) });
    expect(url).toMatch(/^wss:\/\/api\.elevenlabs\.io\//);
    const st = saved.at(-1);
    if (!st) throw new Error("not saved");
    expect(st.agent_id).toBe("agent_new");
    expect(st.tool_ids).toHaveLength(VOICE_TOOLS.length);
    expect(st.dict).toMatchObject({ id: "dict_1", version_id: "ver_1" });
    // the person's pick stays; the dictionary is made for it
    expect(st.pron).toBe("schwa_spelling");
    const made = b.calls.find((c) => c.url.endsWith("/add-from-rules"));
    expect((made?.body as { rules: unknown }).rules).toEqual(harnovaRules("schwa_spelling"));
    noA(st);
    // one refused create (the old dictionary), one made; the signed URL is asked again for the new agent only
    expect(b.calls.filter((c) => c.url.endsWith("/agents/create"))).toHaveLength(2);
    expect(b.calls.filter((c) => c.url.includes("get-signed-url")).map((c) => new URL(c.url).searchParams.get("agent_id"))).toEqual(["agent_A", "agent_new"]);
    expect(logged.map((e) => e.code)).toContain("voice_signed_url_failed");
    // the next session uses what was made: nothing is created again
    const again = fakeEleven({ account: { agents: ["agent_new"], dicts: ["dict_1"] } });
    expect(await voiceSession({ fetch: again.f, key: KEY, prev: st, save: () => undefined, log: () => undefined })).toMatch(/^wss:/);
    expect(again.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("creating again: the old dictionary is refused (invalid_pronunciation_dictionary_locators) → a new one with this key; the pick is kept, the old tries forgotten", async () => {
    const a = await fromA();
    const r = await ensureVoiceAgent({ fetch: accountB().f, key: KEY, voiceId: "voice_1", prev: a, now: 7 });
    expect(r.agent_id).toBe("agent_new");
    expect(r.dict).toMatchObject({ id: "dict_1" });
    expect(r.pron).toBe("schwa_spelling");
    expect(r.dict_tried_at).toBeUndefined();
    noA(r);
  });

  it("no dictionary works with this key: Nova starts without it (and tries again an hour later), never a failure", async () => {
    const a = await fromA();
    const b = fakeEleven({ account: { agents: [], dicts: [] }, dictsUnusable: true });
    const saved: VoiceAgentState[] = [];
    const url = await voiceSession({ fetch: b.f, key: KEY, prev: a, now: 9, save: (s) => saved.push(s), log: () => undefined });
    expect(url).toMatch(/^wss:/);
    const st = saved.at(-1);
    expect(st?.agent_id).toBe("agent_new");
    expect(st?.dict).toBeUndefined();
    expect(st?.dict_tried_at).toBe(9);
    expect(st?.pron).toBe("schwa_spelling");
    const creates = b.calls.filter((c) => c.url.endsWith("/agents/create"));
    expect((creates.at(-1)?.body as { conversation_config: { tts: object } }).conversation_config.tts).not.toHaveProperty("pronunciation_dictionary_locators");
    // the old one, a new one, then without: three tries, no more
    expect(creates).toHaveLength(3);
  });

  it("another refusal of the signed URL (a rejected key) recreates nothing", async () => {
    const a = await fromA();
    const calls: string[] = [];
    const f = async (url: string | URL, init?: RequestInit): Promise<Response> => {
      calls.push(`${init?.method ?? "GET"} ${String(url)}`);
      return Response.json({ detail: { status: "invalid_api_key", message: "bad key" } }, { status: 401 });
    };
    await expect(voiceSession({ fetch: f, key: KEY, prev: a, save: () => undefined, log: () => undefined })).rejects.toThrow(/voice_key_rejected/);
    expect(calls.some((c) => c.startsWith("POST"))).toBe(false);
  });

  it("an agent deleted between the GET and the PATCH is created instead of failing", async () => {
    const prev = await ensureVoiceAgent({ fetch: fakeEleven().f, key: KEY, voiceId: "voice_1", prev: null });
    const inner = fakeEleven({ account: { agents: ["agent_new"], dicts: [prev.dict?.id ?? ""] } });
    const f = async (url: string | URL, init?: RequestInit): Promise<Response> => ((init?.method ?? "GET") === "PATCH" ? Response.json({ detail: { status: "document_not_found", message: "gone" } }, { status: 404 }) : inner.f(url, init));
    const r = await ensureVoiceAgent({ fetch: f, key: KEY, voiceId: "voice_2", prev });
    expect(r.agent_id).toBe("agent_new");
    expect(inner.calls.some((c) => c.url.endsWith("/agents/create"))).toBe(true);
  });

  it("say: the saved dictionary is refused → a new one with this key, the line is said; the agent's old dictionary is forgotten", async () => {
    const a = await fromA();
    const b = accountB();
    const r = await voiceSay({ fetch: b.f, key: KEY, state: a, text: "Това е Harnova.", now: 3 });
    expect(r.audio).toBe(Buffer.from([0x49, 0x44, 0x33, 1, 2, 3]).toString("base64"));
    const tts = b.calls.filter((c) => c.url.includes("/v1/text-to-speech/"));
    expect(tts).toHaveLength(2);
    expect((tts[1]?.body as { pronunciation_dictionary_locators: unknown }).pronunciation_dictionary_locators).toEqual([{ pronunciation_dictionary_id: "dict_1", version_id: "ver_1" }]);
    expect(r.state.dict).toBeUndefined();
    expect(r.state.tries?.schwa_spelling?.id).toBe("dict_1");
    expect(r.state.pron).toBe("schwa_spelling");
    expect(JSON.stringify(r.state)).not.toMatch(/dict_A|ver_A/);
    // the next session gives the agent the new dictionary (the tools stay)
    const next = fakeEleven({ account: { agents: [r.state.agent_id], dicts: ["dict_1"] } });
    const st = await syncVoiceAgent({ fetch: next.f, key: KEY, prev: r.state });
    expect(st.dict?.id).toBe("dict_1");
    expect(next.calls.some((c) => c.url.endsWith("/v1/convai/tools"))).toBe(false);
  });

  it("say: no dictionary works → the line is said without one, and the next lines do not ask again (for an hour)", async () => {
    const a = await fromA();
    const b = fakeEleven({ dictsUnusable: true });
    const r = await voiceSay({ fetch: b.f, key: KEY, state: a, text: "Едно.", now: 4 });
    expect(r.audio).toBeTruthy();
    expect(b.calls.filter((c) => c.url.includes("/v1/text-to-speech/")).at(-1)?.body).not.toHaveProperty("pronunciation_dictionary_locators");
    expect(r.state.dict_tried_at).toBe(4);
    const c = fakeEleven({ dictsUnusable: true });
    await voiceSay({ fetch: c.f, key: KEY, state: r.state, text: "Две.", now: 60_000 });
    expect(c.calls.filter((x) => x.url.includes("/v1/text-to-speech/"))).toHaveLength(1);
    expect(c.calls.some((x) => x.url.includes("add-from-rules"))).toBe(false);
  });

  it("pick a variant: a dictionary of the other account is made again; an agent of the other account is made again", async () => {
    const a = await fromA();
    const heard = await voiceSay({ fetch: fakeEleven().f, key: KEY, state: a, text: "x", saying: "ipa_schwa" });
    const t = heard.state.tries?.ipa_schwa;
    if (!t) throw new Error("no try");
    const stale: VoiceAgentState = { ...heard.state, agent_id: "agent_B", tool_ids: ["tool_B1"], tries: { ...heard.state.tries, ipa_schwa: { ...t, id: "dict_A9", version_id: "ver_A9" } } };
    const b = fakeEleven({ account: { agents: ["agent_B"], dicts: [] } });
    const r = await choosePronunciation({ fetch: b.f, key: KEY, state: stale, saying: "ipa_schwa" });
    expect(r.pron).toBe("ipa_schwa");
    expect(r.dict?.id).toBe("dict_1");
    expect(r.agent_id).toBe("agent_B");
    noA(r);
    const g = await choosePronunciation({ fetch: accountB().f, key: KEY, state: a, saying: "ipa_schwa" });
    expect(g.agent_id).toBe("agent_new");
    expect(g.pron).toBe("ipa_schwa");
    expect(g.dict?.id).toMatch(/^dict_\d+$/);
  });
});

