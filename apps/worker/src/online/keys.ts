import { pushOrgKeys } from "@mandat/channels";
import { openKey, sealKey } from "@mandat/llm-proxy";
import type { KeyProvider } from "@mandat/llm-proxy";
import type { SqlClient } from "@mandat/ledger";

// E7в / D-313: the sealed keys of an org in private.api_keys (service role). The KEK stays with the worker (MANDAT_KEK
// on a VPS); the database only ever holds ciphertext.
export interface KeyStore {
  put(provider: KeyProvider, value: string): Promise<void>;
  get(provider: KeyProvider): Promise<string | null>;
  delete(provider: KeyProvider): Promise<void>;
  providers(): Promise<string[]>;
}

export function pgKeyStore(db: SqlClient, org: string, kek: Buffer): KeyStore {
  return {
    async put(provider, value) {
      const s = sealKey(value, kek, provider);
      await db.query("select private.store_api_key($1, $2, decode($3, 'base64'), decode($4, 'base64'), $5)", [org, provider, s.ciphertext, s.nonce, s.kek_id]);
    },
    async get(provider) {
      const r = await db.query<{ ciphertext: string; nonce: string; kek_id: string }>(
        "select encode(ciphertext, 'base64') as ciphertext, encode(nonce, 'base64') as nonce, kek_id from private.api_keys where org_id = $1 and provider = $2",
        [org, provider],
      );
      const row = r.rows[0];
      if (!row) return null;
      try {
        return openKey({ ciphertext: row.ciphertext.replace(/\s/g, ""), nonce: row.nonce.replace(/\s/g, ""), kek_id: row.kek_id }, kek, provider);
      } catch {
        return null;
      }
    },
    async delete(provider) {
      await db.query("select private.delete_api_key($1, $2)", [org, provider]);
    },
    async providers() {
      const r = await db.query<{ provider: string }>("select provider from private.api_keys where org_id = $1 order by provider", [org]);
      return r.rows.map((x) => x.provider);
    },
  };
}

/** D-914: with MANDAT_ORG_KEYS=1 every online run pays with its org's own key; the reader unseals only when a run starts. */
export function orgKeyReader(env: Record<string, string | undefined>, open: (org: string) => KeyStore): ((org: string) => () => Promise<{ anthropic: string | null; openai: string | null }>) | undefined {
  if (env.MANDAT_ORG_KEYS !== "1") return undefined;
  return (org) => async () => {
    const s = open(org);
    return { anthropic: await s.get("anthropic"), openai: await s.get("openai") };
  };
}

/**
 * D-919: research and conversations of an org pay with its own key too. Before one starts, the org's keys go to the
 * proxy's memory (admin port); the answer is the providers the org holds (names only), so a key channel the org has no
 * key for is left out, as one the proxy does not hold (live test 28.11).
 */
export function orgKeyPusher(o: { proxyAdminUrl: string; secretPath: string; read: (org: string) => () => Promise<{ anthropic: string | null; openai: string | null }>; fetchImpl?: typeof fetch }): (org: string) => Promise<string[]> {
  return (org) => pushOrgKeys({ proxyAdminUrl: o.proxyAdminUrl, secretPath: o.secretPath, org: { id: org, keys: o.read(org) }, ...(o.fetchImpl ? { fetchImpl: o.fetchImpl } : {}) });
}
