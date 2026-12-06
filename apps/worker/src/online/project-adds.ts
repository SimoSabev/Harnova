import { randomUUID } from "node:crypto";
import { AddProjectReply, publicGitUrl } from "@mandat/contract";
import type { SqlClient } from "@mandat/ledger";
import { openKey, sealKey } from "@mandat/llm-proxy";
import { addRemoteProject } from "./add-project.js";

// D-932: the online web may run where it has no disk and no git (Vercel). "Add project by address" is then a request:
// the web writes it to private.project_adds (service role), the worker clones the mirror on its own disk
// (addRemoteProject, D-922) and writes the answer, the web reads it. A private repository's token (D-929) is sealed under
// the KEK with the request's id as associated data, and wiped as soon as the clone is over, whatever the outcome.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const aad = (id: string) => `project:${id}` as const;

/** The web's half: a request (its id), or the refusal of an address outside the rules (nothing is written). */
export async function requestProjectAdd(db: SqlClient, o: { org: string; url: string; token?: string | null; kek: Buffer }): Promise<{ id: string } | AddProjectReply> {
  const g = publicGitUrl(o.url);
  if (!g || !UUID_RE.test(o.org)) return { ok: false, error: "bad_url" };
  if (o.token && !g.url.startsWith("https://github.com/")) return { ok: false, error: "bad_url" };
  const id = randomUUID();
  const s = o.token ? sealKey(o.token, o.kek, aad(id)) : null;
  await db.query(
    "insert into private.project_adds (id, org_id, url, token_ciphertext, token_nonce, token_kek_id) values ($1::uuid, $2::uuid, $3, decode($4, 'base64'), decode($5, 'base64'), $6)",
    [id, o.org, g.url, s?.ciphertext ?? null, s?.nonce ?? null, s?.kek_id ?? null],
  );
  return { id };
}

/** The worker's half: one pending request (or one a crashed worker left working for 10 minutes) → its answer. */
export async function serveProjectAdds(o: { db: SqlClient; home: string; kek: Buffer; source?: (url: string) => string; add?: typeof addRemoteProject; storage?: string }): Promise<string | null> {
  const claimed = (await o.db.query<{ id: string; org_id: string; url: string; ciphertext: string | null; nonce: string | null; kek_id: string | null }>(
    `update private.project_adds set state = 'working'
      where id = (select id from private.project_adds
                   where state = 'pending' or (state = 'working' and created_at < now() - interval '10 minutes')
                   order by created_at limit 1 for update skip locked)
      returning id::text as id, org_id::text as org_id, url, encode(token_ciphertext, 'base64') as ciphertext, encode(token_nonce, 'base64') as nonce, token_kek_id as kek_id`,
  )).rows[0];
  if (!claimed) return null;
  let reply: AddProjectReply = { ok: false, error: "failed" };
  try {
    let token: string | null = null;
    if (claimed.ciphertext && claimed.nonce && claimed.kek_id) {
      token = openKey({ ciphertext: claimed.ciphertext.replace(/\s/g, ""), nonce: claimed.nonce.replace(/\s/g, ""), kek_id: claimed.kek_id }, o.kek, aad(claimed.id));
    }
    reply = await (o.add ?? addRemoteProject)({ db: o.db, home: o.home, org: claimed.org_id, url: claimed.url, ...(token ? { token } : {}), ...(o.source ? { source: o.source } : {}), ...(o.storage ? { storage: o.storage } : {}) });
  } catch {
    reply = { ok: false, error: "failed" }; // a token sealed under another KEK, or anything else: never its text
  } finally {
    await o.db.query(
      "update private.project_adds set state = $2, reply = $3::jsonb, token_ciphertext = null, token_nonce = null, token_kek_id = null, done_at = now() where id = $1::uuid",
      [claimed.id, reply.ok ? "done" : "failed", JSON.stringify(reply)],
    );
  }
  return claimed.id;
}

/**
 * The web's wait: the answer, or `queued` when the worker has not answered within waitMs (the project still appears in
 * Projects once it has). Another org's request, or one that does not exist, is `failed`.
 */
export async function waitProjectAdd(db: SqlClient, o: { id: string; org: string; waitMs: number; pollMs?: number }): Promise<AddProjectReply> {
  if (!UUID_RE.test(o.id) || !UUID_RE.test(o.org)) return { ok: false, error: "failed" };
  const until = Date.now() + o.waitMs;
  for (;;) {
    const r = (await db.query<{ state: string; reply: unknown }>("select state, reply from private.project_adds where id = $1::uuid and org_id = $2::uuid", [o.id, o.org])).rows[0];
    if (!r) return { ok: false, error: "failed" };
    if (r.state === "done" || r.state === "failed") {
      const p = AddProjectReply.safeParse(r.reply);
      return p.success ? p.data : { ok: false, error: "failed" };
    }
    if (Date.now() >= until) return { ok: false, error: "queued" };
    await new Promise((res) => setTimeout(res, o.pollMs ?? 500));
  }
}

/** The worker's loop (online only): requests one after another; with none waiting, a poll. A database error waits too. */
export async function projectAddsLoop(d: { db: SqlClient; home: string; kek: Buffer; source?: (url: string) => string; storage?: string; log?: (line: string) => void }, o: { once: boolean; pollMs: number; signal?: AbortSignal }): Promise<void> {
  for (;;) {
    const id = await serveProjectAdds(d).catch(() => {
      d.log?.("[projects] a request could not be served; retrying");
      return null;
    });
    if (id) d.log?.(`[projects] answered ${id}`);
    if (o.signal?.aborted || (o.once && !id)) return;
    if (!id) await new Promise((r) => setTimeout(r, o.pollMs));
    if (o.signal?.aborted) return;
  }
}
