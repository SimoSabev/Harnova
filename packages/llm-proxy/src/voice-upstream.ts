import { createHash } from "node:crypto";
import { HARNOVA_DEFAULT, NOVA_FIRST_MESSAGE_BG, NOVA_PROMPT_BG, VOICE_TOOLS, harnovaRules, withStress } from "@mandat/contract";
import type { HarnovaSaying, VoiceTool } from "@mandat/contract";

// D-556: Jarvis on ElevenLabs Agents. The ElevenLabs key lives only here (AGENTS.md rule 2): the proxy creates the
// person's agent and its client tools, and hands the browser a signed URL valid for 15 minutes — nothing else.
// API (elevenlabs.io/docs/eleven-agents/api-reference, read 20.11.2026): POST /v1/convai/tools, POST
// /v1/convai/agents/create, GET|PATCH /v1/convai/agents/{id}, GET /v1/convai/conversation/get-signed-url; header xi-api-key.
// [НП] until the live run: that agent.language accepts "bg" (the Agents page names 31 languages, not which).
// D-584 (elevenlabs.io/docs/api-reference/agents/create, read 22.11.2026): turn.turn_eagerness patient|normal|eager,
// turn.speculative_turn (bool), agent.disable_first_message_interruptions (bool), tts.speed (double, default 1; range [НП]).

export const ELEVEN_BASE = "https://api.elevenlabs.io";
const AGENT_ID = /^[A-Za-z0-9_-]{1,80}$/;
const TOOL_ANSWER_SECS = 20;
const DEFAULT_LLM = "claude-haiku-5-5";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
/** voice_id and llm since D-588 (older files lack them; the voice is then read from the agent at ElevenLabs) */
/** D-820: dict — the pronunciation dictionary made for these rules (rules: their hash) */
/** D-821: pron — the variant of the name the agent speaks with (Simo's pick by ear); tries — dictionaries made to hear others */
export interface VoiceAgentState {
  agent_id: string; tool_ids: string[]; hash: string; voice_id?: string; llm?: string; dict?: VoiceDict; /** the last failed try (ms) */ dict_tried_at?: number;
  pron?: HarnovaSaying; tries?: Partial<Record<HarnovaSaying, VoiceDict>>;
}
export interface VoiceDict { id: string; version_id: string; rules?: string }

// D-820 (Simo 1.12.2026: "Harnova is said wrong — the stress is on the first syllable, ХА́Р-нова"): a pronunciation
// dictionary of IPA rules on the agent's speech, so every "Harnova" she says — the stage's lines and her own words — is
// [ˈxarnova]. Docs (read 1.12.2026): POST /v1/pronunciation-dictionaries/add-from-rules {name, rules[]} → {id,
// version_id} (elevenlabs.io/docs/api-reference/pronunciation-dictionaries/create-from-rules); the agent's
// conversation_config.tts.pronunciation_dictionary_locators [{pronunciation_dictionary_id, version_id}]
// (elevenlabs.io/docs/eleven-agents/customization/voice/pronunciation-dictionary); phoneme rules work with eleven_v4,
// eleven_v4_turbo, eleven_flash_v2 and eleven_v3 (same page). [НП] by ear: that v4_turbo says it so in Bulgarian.
// D-821: the rules are the chosen variant's (packages/contract HARNOVA_SAYINGS); "хАр нОва" came from ˈxarnova's full vowels
const rulesKey = (p: HarnovaSaying): string => createHash("sha256").update(JSON.stringify(harnovaRules(p))).digest("hex").slice(0, 16);
const pronOf = (st: VoiceAgentState | null | undefined): HarnovaSaying => st?.pron ?? HARNOVA_DEFAULT;
const DICT_ID = /^[A-Za-z0-9_-]{1,80}$/;
/** D-820: the tour, the agent's work and Simo's questions after it fit (the default is 600 s; range 60–7200) */
const MAX_CALL_SECS = 1800;
/** a dictionary that could not be made (a key without the right, ElevenLabs down) is tried again after this long */
const DICT_RETRY_MS = 3_600_000;

export class VoiceError extends Error {
  /** D-579: why ElevenLabs refused — the status and its own message, short, without the key; for the proxy's log.
   * D-861: http and reason (ElevenLabs' detail.status) tell an id of another account from other refusals */
  constructor(readonly code: string, readonly detail = "", readonly http = 0, readonly reason = "") {
    super(code);
  }
}

const DETAIL_MAX = 300;

/** "422 body.x.y: msg" from a validation list, "400 status: message" from an error object, else just the status */
async function refusal(r: Response, key: string, code: string): Promise<VoiceError> {
  const v = (await r.json().catch(() => null)) as { detail?: unknown } | null;
  const d = v?.detail;
  let text = "";
  let reason = "";
  if (Array.isArray(d)) {
    text = d
      .map((x: { loc?: unknown; msg?: unknown }) => `${Array.isArray(x.loc) ? x.loc.join(".") : ""}: ${typeof x.msg === "string" ? x.msg : ""}`)
      .join("; ");
  } else if (d && typeof d === "object") {
    const o = d as { status?: unknown; message?: unknown };
    if (typeof o.status === "string" && /^[a-z0-9_]{1,80}$/.test(o.status)) reason = o.status;
    text = [o.status, o.message].filter((x): x is string => typeof x === "string").join(": ");
  } else if (typeof d === "string") text = d;
  const line = `${r.status}${text ? ` ${text}` : ""}`.split(key).join("[key]").replace(/[^\x20-\x7e\u0400-\u04ff]/g, " ");
  const detail = line.length > DETAIL_MAX ? `${line.slice(0, DETAIL_MAX - 1)}…` : line;
  return new VoiceError(r.status === 401 ? "voice_key_rejected" : code, detail, r.status, reason);
}

// D-861 (live 3.12.2026: a key of another ElevenLabs account): the ids in voice-agent.json belong to the account of the
// key that made them; another account answers 404 — `document_not_found` for the agent (signed URL, GET/PATCH),
// `invalid_pronunciation_dictionary_locators` for a dictionary (agent create/update; the TTS [НП] — matched the same way).
/** ElevenLabs does not know this pronunciation dictionary (another account's) */
const dictRefused = (e: unknown): boolean => e instanceof VoiceError && (e.reason === "invalid_pronunciation_dictionary_locators" || /pronunciation[ _]dictionar/i.test(`${e.reason} ${e.detail}`));
/** ElevenLabs does not know the saved agent (another account's, or deleted) */
const agentGone = (e: unknown): boolean => e instanceof VoiceError && e.http === 404 && !dictRefused(e);
/** the state without its agent: the next ensureVoiceAgent makes the agent and its tools again with this key */
const forgetAgent = (s: VoiceAgentState): VoiceAgentState => ({ ...s, agent_id: "", tool_ids: [], hash: "" });

export function elevenToolConfig(t: VoiceTool) {
  const properties = Object.fromEntries(t.params.map((p) => [p.name, { type: p.type, description: p.description, ...(p.enum ? { enum: [...p.enum] } : {}) }]));
  return {
    tool_config: {
      type: "client", name: t.name, description: t.description, expects_response: true, response_timeout_secs: TOOL_ANSWER_SECS,
      parameters: { type: "object", properties, required: t.params.filter((p) => p.required).map((p) => p.name) },
    },
  };
}

export function elevenAgentBody(o: { voiceId: string; toolIds: string[]; llm?: string; dict?: VoiceDict }) {
  return {
    name: "Harnova · Nova", // D-596; a changed name changes specHash, so syncVoiceAgent renames an existing agent
    conversation_config: {
      // D-584: the greeting can be cut off too (barge-in is on by default; this keeps it on for the first message)
      agent: { language: "bg", first_message: NOVA_FIRST_MESSAGE_BG, disable_first_message_interruptions: false, prompt: { prompt: NOVA_PROMPT_BG, llm: o.llm ?? DEFAULT_LLM, tool_ids: o.toolIds } },
      // D-584: a little faster speech
      tts: { voice_id: o.voiceId, model_id: "eleven_v4_turbo", speed: 1.1, ...(o.dict ? { pronunciation_dictionary_locators: [{ pronunciation_dictionary_id: o.dict.id, version_id: o.dict.version_id }] } : {}) },
      conversation: { max_duration_seconds: MAX_CALL_SECS },
      asr: { provider: "scribe_realtime" },
      // D-584: answer as soon as the person stops (eager) and start the reply during the pause (speculative)
      turn: { turn_eagerness: "eager", speculative_turn: true },
    },
    // a private agent: a session starts only with a signed URL from this proxy. D-807: a session may replace the first
    // message and the prompt (Nova on stage; elevenlabs.io/docs/agents-platform/customization/personalization/overrides,
    // read 30.11.2026) — never the voice, the tools or the language
    platform_settings: { auth: { enable_auth: true }, overrides: { conversation_config_override: { agent: { first_message: true, prompt: { prompt: true } } } } },
  };
}

/** what the agent is made of; the same hash → nothing to change at ElevenLabs */
function specHash(voiceId: string, llm: string): string {
  const spec = { tools: VOICE_TOOLS.map(elevenToolConfig), agent: elevenAgentBody({ voiceId, toolIds: [], llm }) };
  return createHash("sha256").update(JSON.stringify(spec)).digest("hex");
}

async function call(f: Fetch, key: string, method: string, path: string, body?: unknown): Promise<Response> {
  return f(`${ELEVEN_BASE}${path}`, { method, headers: { "xi-api-key": key, "content-type": "application/json", accept: "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

async function json(r: Response, code: string, key: string): Promise<Record<string, unknown>> {
  if (!r.ok) throw await refusal(r, key, code);
  const v = (await r.json()) as unknown;
  if (typeof v !== "object" || v === null) throw new VoiceError(code);
  return v as Record<string, unknown>;
}

/** creates the agent the first time, updates it in place when the settings change, recreates it when it was deleted */
export async function ensureVoiceAgent(o: { fetch: Fetch; key: string; voiceId: string; llm?: string; prev: VoiceAgentState | null; now?: number }): Promise<VoiceAgentState> {
  const llm = o.llm ?? DEFAULT_LLM;
  const hash = specHash(o.voiceId, llm);
  const prev = o.prev && AGENT_ID.test(o.prev.agent_id) ? o.prev : null;
  let exists = prev !== null && (await call(o.fetch, o.key, "GET", `/v1/convai/agents/${prev.agent_id}`)).ok;
  if (exists && prev?.hash === hash) return { ...prev, voice_id: o.voiceId, llm };
  const toolIds: string[] = [];
  for (const t of VOICE_TOOLS) {
    const id = (await json(await call(o.fetch, o.key, "POST", "/v1/convai/tools", elevenToolConfig(t)), "voice_tool_create_failed", o.key)).id;
    if (typeof id !== "string") throw new VoiceError("voice_tool_create_failed");
    toolIds.push(id);
  }
  const pron = pronOf(o.prev);
  const tried = o.prev?.tries?.[pron];
  const saved = o.prev?.dict?.rules === rulesKey(pron) ? o.prev.dict : tried?.rules === rulesKey(pron) ? tried : undefined;
  let dict = saved ?? (await makeDict(o.fetch, o.key, pron));
  let tries = o.prev?.tries;
  /** the dictionary was made just now with this key (not read from the state) */
  let fresh = saved === undefined;
  const done = (id: string): VoiceAgentState => {
    const kept = { ...(dict ? { dict } : { dict_tried_at: o.now ?? Date.now() }), ...(o.prev?.pron ? { pron: o.prev.pron } : {}), ...(tries ? { tries } : {}) };
    return { agent_id: id, tool_ids: toolIds, hash, voice_id: o.voiceId, llm, ...kept };
  };
  for (;;) {
    const body = elevenAgentBody({ voiceId: o.voiceId, toolIds, llm, ...(dict ? { dict } : {}) });
    try {
      if (exists && prev) {
        await json(await call(o.fetch, o.key, "PATCH", `/v1/convai/agents/${prev.agent_id}`, { name: body.name, conversation_config: body.conversation_config, platform_settings: body.platform_settings }), "voice_agent_update_failed", o.key);
        return done(prev.agent_id);
      }
      const made = (await json(await call(o.fetch, o.key, "POST", "/v1/convai/agents/create", body), "voice_agent_create_failed", o.key)).agent_id;
      if (typeof made !== "string" || !AGENT_ID.test(made)) throw new VoiceError("voice_agent_create_failed");
      return done(made);
    } catch (e) {
      // D-861: gone between the GET and the PATCH → made instead
      if (exists && agentGone(e)) {
        exists = false;
        continue;
      }
      if (!dict || !dictRefused(e)) throw e;
      // D-861: a dictionary of another account (a new key) → one with this key, once; then Nova starts without (D-820)
      tries = undefined;
      dict = fresh ? undefined : await makeDict(o.fetch, o.key, pron);
      fresh = true;
    }
  }
}

/** D-820: the dictionary of one variant's rules; a key that may not make one leaves Nova as she was (never stops her) */
async function makeDict(f: Fetch, key: string, pron: HarnovaSaying): Promise<VoiceDict | undefined> {
  try {
    const v = await json(await call(f, key, "POST", "/v1/pronunciation-dictionaries/add-from-rules", { name: `Harnova · Nova · ${pron}`, rules: harnovaRules(pron) }), "voice_dict_failed", key);
    return typeof v.id === "string" && DICT_ID.test(v.id) && typeof v.version_id === "string" && DICT_ID.test(v.version_id) ? { id: v.id, version_id: v.version_id, rules: rulesKey(pron) } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * D-588: at each session the agent is brought up to date with this code (its tools, prompt and settings), so a change to
 * the voice reaches it without anyone pressing "Create Nova" again (D-596: the name too, so an agent made as Jarvis
 * becomes Nova). The voice is the agent's own (from the state, or
 * read once from ElevenLabs for files from before D-588). Same hash → nothing is sent but, for an old file, one GET.
 */
export async function syncVoiceAgent(o: { fetch: Fetch; key: string; prev: VoiceAgentState; now?: number }): Promise<VoiceAgentState> {
  const llm = o.prev.llm ?? DEFAULT_LLM;
  let voiceId = o.prev.voice_id;
  if (!voiceId && AGENT_ID.test(o.prev.agent_id)) {
    const r = await call(o.fetch, o.key, "GET", `/v1/convai/agents/${o.prev.agent_id}`);
    if (r.ok) {
      const v = ((await r.json().catch(() => null)) as { conversation_config?: { tts?: { voice_id?: unknown } } } | null)?.conversation_config?.tts?.voice_id;
      if (typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v)) voiceId = v;
    }
  }
  if (!voiceId) return o.prev;
  if (o.prev.voice_id && o.prev.hash === specHash(voiceId, llm)) return withDict(o, voiceId, llm);
  return ensureVoiceAgent({ fetch: o.fetch, key: o.key, voiceId, llm, prev: o.prev, ...(o.now !== undefined ? { now: o.now } : {}) });
}

/** D-820: a current agent without its dictionary gets it (an hour after a failed try): the dictionary, then the agent's
 * conversation settings with it — the tools stay as they are */
async function withDict(o: { fetch: Fetch; key: string; prev: VoiceAgentState; now?: number }, voiceId: string, llm: string): Promise<VoiceAgentState> {
  const p = o.prev;
  const now = o.now ?? Date.now();
  const pron = pronOf(p);
  if (p.dict?.rules === rulesKey(pron) || (p.dict_tried_at !== undefined && now - p.dict_tried_at < DICT_RETRY_MS) || !AGENT_ID.test(p.agent_id)) return p;
  const { dict_tried_at: _tried, tries: _tries, ...rest } = p;
  try {
    const r = await patchDict({ ...o, state: p, voiceId, llm, saying: pron });
    return { ...rest, dict: r.dict, ...(r.tries ? { tries: r.tries } : {}) };
  } catch {
    return { ...rest, ...(p.tries ? { tries: p.tries } : {}), dict_tried_at: now };
  }
}

/** the agent speaks through a variant's dictionary (the saved one, else made now); D-861: a saved one of another account
 * is made again once with this key (the saved tries are then forgotten). Throws when it cannot be done. */
async function patchDict(o: { fetch: Fetch; key: string; state: VoiceAgentState; voiceId: string; llm: string; saying: HarnovaSaying }): Promise<{ dict: VoiceDict; tries: VoiceAgentState["tries"] }> {
  const p = o.state;
  const saved = p.tries?.[o.saying]?.rules === rulesKey(o.saying) ? p.tries[o.saying] : undefined;
  let dict = saved ?? (await makeDict(o.fetch, o.key, o.saying));
  let tries = p.tries;
  let fresh = saved === undefined;
  for (;;) {
    if (!dict) throw new VoiceError("voice_dict_failed");
    const body = elevenAgentBody({ voiceId: o.voiceId, toolIds: p.tool_ids, llm: o.llm, dict });
    try {
      await json(await call(o.fetch, o.key, "PATCH", `/v1/convai/agents/${p.agent_id}`, { conversation_config: body.conversation_config }), "voice_agent_update_failed", o.key);
      return { dict, tries };
    } catch (e) {
      if (fresh || !dictRefused(e)) throw e;
      tries = undefined;
      dict = await makeDict(o.fetch, o.key, o.saying);
      fresh = true;
    }
  }
}

// D-821: the tour's lines are said by the TTS in the agent's own voice (no LLM turn in between, so no wait and nothing to
// cut her off), and Simo hears the variants of the name the same way. POST /v1/text-to-speech/{voice_id}?output_format=
// mp3_44100_128 {text, model_id, language_code, voice_settings, pronunciation_dictionary_locators (≤ 3), seed} → audio bytes
// (elevenlabs.io/docs/api-reference/text-to-speech/convert, read 1.12.2026).
export const SAY_MODELS = ["eleven_v4", "eleven_v4_turbo", "eleven_multilingual_v2"] as const;
export type SayModel = (typeof SAY_MODELS)[number];
const SAY_TEXT_MAX = 600;
const SAY_AUDIO_MAX = 4 * 1024 * 1024;
/** one line never holds the proxy's voice queue longer than this */
const SAY_TIMEOUT_MS = 30_000;
const VOICE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** the text in the agent's voice through a variant's dictionary (the chosen one by default; another is made once and kept) */
export async function voiceSay(o: { fetch: Fetch; key: string; state: VoiceAgentState; text: string; saying?: HarnovaSaying; model?: SayModel; now?: number }): Promise<{ audio: string; state: VoiceAgentState }> {
  const text = o.text.trim();
  if (!text || text.length > SAY_TEXT_MAX) throw new VoiceError("voice_bad_text");
  const model = o.model ?? "eleven_v4";
  if (!SAY_MODELS.includes(model)) throw new VoiceError("voice_bad_model");
  const voiceId = o.state.voice_id;
  if (!voiceId || !VOICE_ID.test(voiceId)) throw new VoiceError("voice_no_agent");
  const saying = o.saying ?? pronOf(o.state);
  let state = o.state;
  const saved = state.dict?.rules === rulesKey(saying) ? state.dict : state.tries?.[saying]?.rules === rulesKey(saying) ? state.tries[saying] : undefined;
  let dict = saved;
  // a key that may not make dictionaries is not asked again for every line (an hour later it is)
  const now = o.now ?? Date.now();
  if (!dict && !(state.dict_tried_at !== undefined && now - state.dict_tried_at < DICT_RETRY_MS)) {
    dict = await makeDict(o.fetch, o.key, saying);
    state = dict ? { ...state, tries: { ...(state.tries ?? {}), [saying]: dict } } : { ...state, dict_tried_at: now };
  }
  for (;;) {
    const body = {
      text: withStress(text), model_id: model, language_code: "bg", seed: 7,
      voice_settings: { stability: 0.5, similarity_boost: 0.8, speed: 1 },
      ...(dict ? { pronunciation_dictionary_locators: [{ pronunciation_dictionary_id: dict.id, version_id: dict.version_id }] } : {}),
    };
    const r = await o.fetch(`${ELEVEN_BASE}/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`, { method: "POST", headers: { "xi-api-key": o.key, "content-type": "application/json", accept: "audio/mpeg" }, body: JSON.stringify(body), signal: AbortSignal.timeout(SAY_TIMEOUT_MS) }).catch(() => {
      throw new VoiceError("voice_say_failed", "timeout or network");
    });
    if (r.ok) {
      const bytes = Buffer.from(await r.arrayBuffer());
      if (bytes.length === 0 || bytes.length > SAY_AUDIO_MAX) throw new VoiceError("voice_say_failed");
      return { audio: bytes.toString("base64"), state };
    }
    // 402: the free plan may not use a library voice through the API (the agent may) — said as such (live, 1.12.2026)
    const e = await refusal(r, o.key, r.status === 402 ? "voice_plan_required" : "voice_say_failed");
    if (!dict || !dictRefused(e)) throw e;
    if (dict === saved) {
      // D-861: the saved dictionaries are another account's (a new key): forgotten (the agent gets a new one at the next
      // session, D-820), one is made with this key for this line
      const { dict: _dict, tries: _tries, ...rest } = state;
      dict = await makeDict(o.fetch, o.key, saying);
      state = dict ? { ...rest, tries: { [saying]: dict } } : { ...rest, dict_tried_at: now };
    } else {
      // one made just now is refused too: the line is said without it, and not asked again for an hour
      const { tries: _tries, ...rest } = state;
      const others = Object.fromEntries(Object.entries(state.tries ?? {}).filter(([k]) => k !== saying));
      dict = undefined;
      state = { ...rest, ...(Object.keys(others).length ? { tries: others } : {}), dict_tried_at: now };
    }
  }
}

/** Simo's pick: the agent speaks the name this way from now on — its dictionary (made if it is not yet), the tools untouched */
export async function choosePronunciation(o: { fetch: Fetch; key: string; state: VoiceAgentState; saying: HarnovaSaying; now?: number }): Promise<VoiceAgentState> {
  const p = o.state;
  const voiceId = p.voice_id;
  if (!voiceId || !AGENT_ID.test(p.agent_id)) throw new VoiceError("voice_no_agent");
  let r: { dict: VoiceDict; tries: VoiceAgentState["tries"] };
  try {
    r = await patchDict({ fetch: o.fetch, key: o.key, state: p, voiceId, llm: p.llm ?? DEFAULT_LLM, saying: o.saying });
  } catch (e) {
    // D-861: the agent is another account's (a new key) → made again with this key, speaking the picked variant
    if (!agentGone(e)) throw e;
    return ensureVoiceAgent({ fetch: o.fetch, key: o.key, voiceId, ...(p.llm ? { llm: p.llm } : {}), prev: { ...forgetAgent(p), pron: o.saying }, ...(o.now !== undefined ? { now: o.now } : {}) });
  }
  const { dict_tried_at: _tried, tries: _tries, ...rest } = p;
  return { ...rest, pron: o.saying, dict: r.dict, tries: { ...(r.tries ?? {}), [o.saying]: r.dict } };
}

/**
 * One session: the agent is brought up to date (D-588; a failure keeps the old agent and is logged), then its signed URL.
 * D-861: the saved agent is not found (another account's key, or deleted) → the agent and its tools are made again with
 * this key, once, in the same request. Every new state is saved as soon as it exists (a later failure does not lose it).
 */
export async function voiceSession(o: { fetch: Fetch; key: string; prev: VoiceAgentState; now?: number; save: (s: VoiceAgentState) => void; log: (e: VoiceError) => void }): Promise<string> {
  const now = o.now !== undefined ? { now: o.now } : {};
  let state = o.prev;
  try {
    state = await syncVoiceAgent({ fetch: o.fetch, key: o.key, prev: o.prev, ...now });
    if (state !== o.prev) o.save(state);
  } catch (e) {
    if (e instanceof VoiceError) o.log(e);
  }
  try {
    return await voiceSignedUrl({ fetch: o.fetch, key: o.key, agentId: state.agent_id });
  } catch (e) {
    if (!agentGone(e) || !state.voice_id || !(e instanceof VoiceError)) throw e;
    o.log(e);
    const fresh = await ensureVoiceAgent({ fetch: o.fetch, key: o.key, voiceId: state.voice_id, ...(state.llm ? { llm: state.llm } : {}), prev: forgetAgent(state), ...now });
    o.save(fresh);
    return voiceSignedUrl({ fetch: o.fetch, key: o.key, agentId: fresh.agent_id });
  }
}

/** a signed URL for one session (valid 15 minutes); only wss on an ElevenLabs host is handed out */
export async function voiceSignedUrl(o: { fetch: Fetch; key: string; agentId: string }): Promise<string> {
  if (!AGENT_ID.test(o.agentId)) throw new VoiceError("voice_bad_agent");
  const v = (await json(await call(o.fetch, o.key, "GET", `/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(o.agentId)}`), "voice_signed_url_failed", o.key)).signed_url;
  if (typeof v !== "string") throw new VoiceError("voice_bad_signed_url");
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new VoiceError("voice_bad_signed_url");
  }
  if (u.protocol !== "wss:" || !(u.hostname === "elevenlabs.io" || u.hostname.endsWith(".elevenlabs.io"))) throw new VoiceError("voice_bad_signed_url");
  return v;
}
