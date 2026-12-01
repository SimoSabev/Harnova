import { createHash } from "node:crypto";
import { NOVA_FIRST_MESSAGE_BG, NOVA_PROMPT_BG, VOICE_TOOLS } from "@mandat/contract";
import type { VoiceTool } from "@mandat/contract";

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
export interface VoiceAgentState { agent_id: string; tool_ids: string[]; hash: string; voice_id?: string; llm?: string; dict?: VoiceDict; /** the last failed try (ms) */ dict_tried_at?: number }
export interface VoiceDict { id: string; version_id: string; rules?: string }

// D-820 (Simo 1.12.2026: "Harnova is said wrong — the stress is on the first syllable, ХА́Р-нова"): a pronunciation
// dictionary of IPA rules on the agent's speech, so every "Harnova" she says — the stage's lines and her own words — is
// [ˈxarnova]. Docs (read 1.12.2026): POST /v1/pronunciation-dictionaries/add-from-rules {name, rules[]} → {id,
// version_id} (elevenlabs.io/docs/api-reference/pronunciation-dictionaries/create-from-rules); the agent's
// conversation_config.tts.pronunciation_dictionary_locators [{pronunciation_dictionary_id, version_id}]
// (elevenlabs.io/docs/eleven-agents/customization/voice/pronunciation-dictionary); phoneme rules work with eleven_v4,
// eleven_v4_turbo, eleven_flash_v2 and eleven_v3 (same page). [НП] by ear: that v4_turbo says it so in Bulgarian.
export const NOVA_PRONUNCIATION = (["Harnova", "Харнова"] as const).map((w) => ({ string_to_replace: w, type: "phoneme" as const, phoneme: "ˈxarnova", alphabet: "ipa" as const, case_sensitive: false, word_boundaries: true }));
const DICT_RULES = createHash("sha256").update(JSON.stringify(NOVA_PRONUNCIATION)).digest("hex").slice(0, 16);
const DICT_ID = /^[A-Za-z0-9_-]{1,80}$/;
/** D-820: the tour, the agent's work and Simo's questions after it fit (the default is 600 s; range 60–7200) */
const MAX_CALL_SECS = 1800;
/** a dictionary that could not be made (a key without the right, ElevenLabs down) is tried again after this long */
const DICT_RETRY_MS = 3_600_000;

export class VoiceError extends Error {
  /** D-579: why ElevenLabs refused — the status and its own message, short, without the key; for the proxy's log */
  constructor(readonly code: string, readonly detail = "") {
    super(code);
  }
}

const DETAIL_MAX = 300;

/** "422 body.x.y: msg" from a validation list, "400 status: message" from an error object, else just the status */
async function refusalDetail(r: Response, key: string): Promise<string> {
  const v = (await r.json().catch(() => null)) as { detail?: unknown } | null;
  const d = v?.detail;
  let text = "";
  if (Array.isArray(d)) {
    text = d
      .map((x: { loc?: unknown; msg?: unknown }) => `${Array.isArray(x.loc) ? x.loc.join(".") : ""}: ${typeof x.msg === "string" ? x.msg : ""}`)
      .join("; ");
  } else if (d && typeof d === "object") {
    const o = d as { status?: unknown; message?: unknown };
    text = [o.status, o.message].filter((x): x is string => typeof x === "string").join(": ");
  } else if (typeof d === "string") text = d;
  const line = `${r.status}${text ? ` ${text}` : ""}`.split(key).join("[key]").replace(/[^\x20-\x7e\u0400-\u04ff]/g, " ");
  return line.length > DETAIL_MAX ? `${line.slice(0, DETAIL_MAX - 1)}…` : line;
}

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
  const spec = { tools: VOICE_TOOLS.map(elevenToolConfig), agent: elevenAgentBody({ voiceId, toolIds: [], llm }), pronunciation: NOVA_PRONUNCIATION };
  return createHash("sha256").update(JSON.stringify(spec)).digest("hex");
}

async function call(f: Fetch, key: string, method: string, path: string, body?: unknown): Promise<Response> {
  return f(`${ELEVEN_BASE}${path}`, { method, headers: { "xi-api-key": key, "content-type": "application/json", accept: "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

async function json(r: Response, code: string, key: string): Promise<Record<string, unknown>> {
  if (!r.ok) throw new VoiceError(r.status === 401 ? "voice_key_rejected" : code, await refusalDetail(r, key));
  const v = (await r.json()) as unknown;
  if (typeof v !== "object" || v === null) throw new VoiceError(code);
  return v as Record<string, unknown>;
}

/** creates the agent the first time, updates it in place when the settings change, recreates it when it was deleted */
export async function ensureVoiceAgent(o: { fetch: Fetch; key: string; voiceId: string; llm?: string; prev: VoiceAgentState | null; now?: number }): Promise<VoiceAgentState> {
  const llm = o.llm ?? DEFAULT_LLM;
  const hash = specHash(o.voiceId, llm);
  const prev = o.prev && AGENT_ID.test(o.prev.agent_id) ? o.prev : null;
  const exists = prev !== null && (await call(o.fetch, o.key, "GET", `/v1/convai/agents/${prev.agent_id}`)).ok;
  if (exists && prev.hash === hash) return { ...prev, voice_id: o.voiceId, llm };
  const toolIds: string[] = [];
  for (const t of VOICE_TOOLS) {
    const id = (await json(await call(o.fetch, o.key, "POST", "/v1/convai/tools", elevenToolConfig(t)), "voice_tool_create_failed", o.key)).id;
    if (typeof id !== "string") throw new VoiceError("voice_tool_create_failed");
    toolIds.push(id);
  }
  const dict = o.prev?.dict?.rules === DICT_RULES ? o.prev.dict : await makeDict(o.fetch, o.key);
  const body = elevenAgentBody({ voiceId: o.voiceId, toolIds, llm, ...(dict ? { dict } : {}) });
  const kept = dict ? { dict } : { dict_tried_at: o.now ?? Date.now() };
  if (exists) {
    await json(await call(o.fetch, o.key, "PATCH", `/v1/convai/agents/${prev.agent_id}`, { name: body.name, conversation_config: body.conversation_config, platform_settings: body.platform_settings }), "voice_agent_update_failed", o.key);
    return { agent_id: prev.agent_id, tool_ids: toolIds, hash, voice_id: o.voiceId, llm, ...kept };
  }
  const id = (await json(await call(o.fetch, o.key, "POST", "/v1/convai/agents/create", body), "voice_agent_create_failed", o.key)).agent_id;
  if (typeof id !== "string" || !AGENT_ID.test(id)) throw new VoiceError("voice_agent_create_failed");
  return { agent_id: id, tool_ids: toolIds, hash, voice_id: o.voiceId, llm, ...kept };
}

/** D-820: the dictionary for NOVA_PRONUNCIATION; a key that may not make one leaves Nova as she was (never stops her) */
async function makeDict(f: Fetch, key: string): Promise<VoiceDict | undefined> {
  try {
    const v = await json(await call(f, key, "POST", "/v1/pronunciation-dictionaries/add-from-rules", { name: "Harnova · Nova", rules: NOVA_PRONUNCIATION }), "voice_dict_failed", key);
    return typeof v.id === "string" && DICT_ID.test(v.id) && typeof v.version_id === "string" && DICT_ID.test(v.version_id) ? { id: v.id, version_id: v.version_id, rules: DICT_RULES } : undefined;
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
  if (p.dict?.rules === DICT_RULES || (p.dict_tried_at !== undefined && now - p.dict_tried_at < DICT_RETRY_MS) || !AGENT_ID.test(p.agent_id)) return p;
  const dict = await makeDict(o.fetch, o.key);
  const { dict_tried_at: _tried, ...rest } = p;
  if (!dict) return { ...rest, dict_tried_at: now };
  const body = elevenAgentBody({ voiceId, toolIds: p.tool_ids, llm, dict });
  const r = await call(o.fetch, o.key, "PATCH", `/v1/convai/agents/${p.agent_id}`, { conversation_config: body.conversation_config }).catch(() => null);
  return r?.ok ? { ...rest, dict } : { ...rest, dict_tried_at: now };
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
