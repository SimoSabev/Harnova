import { z } from "zod";
import { Connection, ConnectionId, KeyHint, ModelId, Preferences } from "@mandat/contract";
import type { AddConnectionReply, ConnectionsReply, HostedLoginCli } from "@mandat/contract";
import { pgKeyStore, requestProjectAdd, waitProjectAdd } from "@mandat/worker";
import type { KeysClient, KeysStatus } from "../keys";
import { asService, asUser } from "../sql";
import { hostedLogins } from "./hosted-logins";
import type { Db } from "../sql";

// D-921: the online web's KeysClient. On the desktop the same interface talks to `mandat local` (keys.ts,
// controlKeys); online there is no computer of the person's to talk to, so keys go to private.api_keys of the
// profile's org, sealed under the server's KEK (AES-256-GCM, D-313; the database only ever holds ciphertext). The org
// comes from the signed-in profile on every call, never from the request body. A key never comes back: the status
// names providers, a connection carries only the last four characters. What needs the person's own computer — the
// folder picker, adding a local folder, the subscription sign-in of a CLI, system jobs, finding local model servers —
// answers "not here" (null / [] / online_unavailable) and the pages say so.
export interface Who { uid: string; org: string }
export interface OnlineKeysDeps {
  db: Db;
  /** MANDAT_KEK as 32 bytes; null = this server cannot save keys */
  kek: Buffer | null;
  /** the signed-in profile and its org, or null */
  who: () => Promise<Who | null>;
  /** D-932: how long "Add project" waits for the worker's clone before it answers `queued` (default 50 s) */
  projectWaitMs?: number;
  /** D-1072: the subscriptions that sign in on the hosted worker (MANDAT_HOSTED_SUBSCRIPTIONS); none = not offered */
  hosted?: readonly HostedLoginCli[];
}

type Slot = "anthropic" | "openai" | "research:exa" | "voice:elevenlabs";
const SHOWN: Record<Slot, KeysStatus["providers"][number]> = { anthropic: "anthropic", openai: "openai", "research:exa": "exa", "voice:elevenlabs": "elevenlabs" };
const UNAVAILABLE: KeysStatus = { proxy: "unavailable", providers: [] };

// the profile's own settings row (user_settings, RLS: only its owner): preferences and the API-key connections' models
const Saved = z.object({ models: z.array(ModelId).min(1).max(20), defaultModel: ModelId, label: z.string().min(1).max(60), keyHint: KeyHint.optional() });
const Settings = z.object({
  prefs: Preferences.optional(),
  connections: z.record(ConnectionId, Saved).optional(),
}).passthrough();
type Settings = z.infer<typeof Settings>;

export function onlineKeys(d: OnlineKeysDeps): KeysClient {
  const sql = { query: <T>(text: string, params?: unknown[]) => asService(d.db, (s) => s.query<T>(text, params)) };
  const logins = hostedLogins(sql, d.hosted ?? []);
  const store = (w: Who) => {
    if (!d.kek) throw new Error("no KEK");
    return pgKeyStore(sql, w.org, d.kek);
  };
  const status = async (w: Who): Promise<KeysStatus> => {
    const r = await sql.query<{ provider: string }>("select provider from private.api_keys where org_id = $1::uuid order by provider", [w.org]);
    const providers = r.rows.map((x) => SHOWN[x.provider as Slot]).filter((x): x is KeysStatus["providers"][number] => x !== undefined);
    return { proxy: providers.includes("anthropic") || providers.includes("openai") ? "running" : "stopped", providers };
  };
  /** run fn for the signed-in profile; null when no one is signed in or the server has no KEK for a write */
  const as = async <T>(write: boolean, fn: (w: Who) => Promise<T>): Promise<T | null> => {
    const w = await d.who();
    if (!w || (write && !d.kek)) return null;
    return fn(w);
  };
  const put = (slots: [Slot, string][]) => as(true, async (w) => {
    for (const [slot, value] of slots) await store(w).put(slot, value);
    return status(w);
  });
  const drop = (slots: Slot[]) => as(true, async (w) => {
    for (const slot of slots) await store(w).delete(slot);
    return status(w);
  });
  const settings = async (w: Who): Promise<Settings> => {
    const r = await asUser(d.db, w.uid, (s) => s.query<{ settings: unknown }>("select settings from public.user_settings where user_id = auth.uid()"));
    const v = Settings.safeParse(r.rows[0]?.settings ?? {});
    return v.success ? v.data : {};
  };
  const saveSettings = (w: Who, next: Settings) =>
    asUser(d.db, w.uid, (s) => s.query("insert into public.user_settings (user_id, settings, updated_at) values (auth.uid(), $1::jsonb, now()) on conflict (user_id) do update set settings = excluded.settings, updated_at = now()", [JSON.stringify(next)]));
  const connectionsOf = async (w: Who): Promise<ConnectionsReply> => {
    const s = await settings(w);
    const have = new Set((await status(w)).providers);
    const connections = Object.entries(s.connections ?? {})
      .filter(([id]) => (id === "anthropic" || id === "openai") && have.has(id))
      .map(([id, c]) => Connection.parse({ id, provider: id, label: c.label, baseUrl: null, models: c.models, defaultModel: c.defaultModel, hasKey: true, ...(c.keyHint ? { keyHint: c.keyHint } : {}) }));
    return { connections, preferences: Preferences.parse(s.prefs ?? {}) };
  };
  const nothing = <T>(v: T) => () => Promise.resolve(v);

  return {
    status: async () => (await as(false, status)) ?? UNAVAILABLE,
    set: (k) => put([["anthropic", k.anthropic], ...(k.openai ? [["openai", k.openai] as [Slot, string]] : [])]),
    clear: async () => (await drop(["anthropic", "openai"])) ?? UNAVAILABLE,
    setResearch: (k) => put([["research:exa", k.exa]]),
    clearResearch: () => drop(["research:exa"]),
    setVoice: (k) => put([["voice:elevenlabs", k.elevenlabs]]),
    clearVoice: () => drop(["voice:elevenlabs"]),
    connections: () => as(false, connectionsOf),
    addConnection: async (b): Promise<AddConnectionReply | null> => {
      // online: the API keys of Anthropic and OpenAI (the plain claude / codex agents); a local server is not reachable from here
      if ((b.provider !== "anthropic" && b.provider !== "openai") || !b.key) return { ok: false, error: "failed" };
      const provider = b.provider;
      const key = b.key;
      return as(true, async (w) => {
        await store(w).put(provider, key);
        const s = await settings(w);
        const saved = { models: b.models, defaultModel: b.defaultModel ?? b.models[0] ?? "", label: b.label ?? (provider === "anthropic" ? "Anthropic" : "OpenAI"), keyHint: key.slice(-4) };
        await saveSettings(w, { ...s, connections: { ...(s.connections ?? {}), [provider]: saved } });
        return { ok: true, connection: Connection.parse({ id: provider, provider, baseUrl: null, hasKey: true, ...saved }) };
      });
    },
    setModels: async (id, b) => (await as(false, async (w) => {
      const s = await settings(w);
      const c = s.connections?.[id];
      if (!c) return false;
      await saveSettings(w, { ...s, connections: { ...s.connections, [id]: { ...c, models: b.models, defaultModel: b.defaultModel } } });
      return true;
    })) ?? null,
    removeConnection: async (id) => (await as(true, async (w) => {
      if (id !== "anthropic" && id !== "openai") return false;
      await store(w).delete(id);
      const s = await settings(w);
      const { [id]: _gone, ...rest } = s.connections ?? {};
      await saveSettings(w, { ...s, connections: rest });
      return true;
    })) ?? null,
    setPrefs: async (p) => (await as(false, async (w) => {
      const s = await settings(w);
      await saveSettings(w, { ...s, prefs: Preferences.parse({ ...(s.prefs ?? {}), ...p }) });
      return true;
    })) ?? false,
    // D-922: a project from its public git address → the server's own mirror in the profile's org (as `mandat local`
    // does for a folder). D-932: the worker clones it (the web may have no disk and no git, as on Vercel): the web asks,
    // the token sealed under the KEK, and waits for the answer
    addProjectUrl: async (url, token) => {
      if (token && !d.kek) return null;
      const kek = d.kek ?? Buffer.alloc(32);
      return as(false, async (w) => {
        const q = await requestProjectAdd(sql, { org: w.org, url, kek, ...(token ? { token } : {}) });
        return "id" in q ? waitProjectAdd(sql, { id: q.id, org: w.org, waitMs: d.projectWaitMs ?? 50_000 }) : q;
      });
    },
    // the key check needs a request through the proxy of the worker; online it is not offered (unknown = null)
    checkConnection: nothing(null),
    // needs the person's computer (D-921): no folders, no local mirrors, no CLI sign-in, no system jobs, no local servers
    // D-1072: a Claude subscription signs in on the hosted worker, through the database (online/hosted-logins.ts)
    accounts: async () => (await as(false, (w) => logins.accounts(w))) ?? [],
    login: async (op) => (await as(false, (w) => logins.login(w, op))) ?? { ok: false as const, error: "online_unavailable" },
    logout: async (name, cli) => as(false, (w) => logins.logout(w, name, cli)),
    folders: nothing(null),
    foundProjects: nothing(null),
    addProject: nothing(null),
    jobs: nothing(null),
    runJob: nothing(null),
    detect: nothing(null),
  };
}
