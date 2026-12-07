import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asService } from "../sql";
import { webDb } from "../web-db.test-helper";
import { provisionProfile } from "./auth";
import { onlineKeys } from "./keys";

// D-910: in the online web a profile's API keys live in private.api_keys, sealed under the server's KEK (AES-256-GCM,
// D-313) — per org, so one profile never reads, lists or overwrites another's. The web never answers with a key.
const KEK = Buffer.alloc(32, 7); // test value only
const ANTHROPIC = "sk-ant-test-0000000000000000000000000000"; // test value only, not a real key
const OPENAI = "sk-test-openai-00000000000000000000000"; // test value only, not a real key
const EXA = "exa-test-000000000000000000000000"; // test value only, not a real key

let db: Awaited<ReturnType<typeof webDb>>;
const A = { uid: "c3000000-0000-4000-8000-000000000001", org: "" };
const B = { uid: "c3000000-0000-4000-8000-000000000002", org: "" };
beforeAll(async () => {
  db = await webDb();
  A.org = await provisionProfile(db, { id: A.uid, email: "a@keys.test", name: "A" });
  B.org = await provisionProfile(db, { id: B.uid, email: "b@keys.test", name: "B" });
});
afterAll(async () => db.end());

const keysOf = (who: { uid: string; org: string } | null, kek: Buffer | null = KEK) => onlineKeys({ db, kek, who: () => Promise.resolve(who) });
const sealed = (org: string) => asService(db, async (sql) => (await sql.query<{ provider: string; ct: string }>("select provider, encode(ciphertext, 'escape') as ct from private.api_keys where org_id = $1::uuid order by provider", [org])).rows);

describe("online keys per profile (D-910)", () => {
  it("saving keys seals them in the profile's org; the status names providers, never values", async () => {
    const k = keysOf(A);
    expect(await k.status()).toEqual({ proxy: "stopped", providers: [] });
    const s = await k.set({ anthropic: ANTHROPIC, openai: OPENAI });
    expect(s).toEqual({ proxy: "running", providers: ["anthropic", "openai"] });
    expect(JSON.stringify(s)).not.toContain(ANTHROPIC);
    const rows = await sealed(A.org);
    expect(rows.map((r) => r.provider)).toEqual(["anthropic", "openai"]);
    for (const r of rows) expect(r.ct).not.toContain("sk-");
  });

  it("another profile sees none of them and its clear() touches only its own", async () => {
    const b = keysOf(B);
    expect((await b.status()).providers).toEqual([]);
    await b.clear();
    expect((await keysOf(A).status()).providers).toEqual(["anthropic", "openai"]);
  });

  it("research and voice keys have their own slots", async () => {
    const k = keysOf(A);
    expect((await k.setResearch({ exa: EXA }))?.providers).toContain("exa");
    expect((await k.setVoice?.({ elevenlabs: EXA }))?.providers).toContain("elevenlabs");
    expect((await k.clearResearch())?.providers).not.toContain("exa");
    expect((await k.clearVoice?.())?.providers).not.toContain("elevenlabs");
  });

  it("no KEK on the server → keys cannot be saved (null), and nothing is stored", async () => {
    expect(await keysOf(B, null).set({ anthropic: ANTHROPIC })).toBeNull();
    expect(await sealed(B.org)).toEqual([]);
  });

  it("not signed in → nothing, and saving refuses", async () => {
    const k = keysOf(null);
    expect(await k.status()).toEqual({ proxy: "unavailable", providers: [] });
    expect(await k.set({ anthropic: ANTHROPIC })).toBeNull();
  });

  it("an API-key connection is saved with its models; preferences live in the profile's own settings", async () => {
    const k = keysOf(B);
    const r = await k.addConnection({ provider: "anthropic", key: ANTHROPIC, models: ["claude-sonnet-5-5", "claude-opus-5-5"], defaultModel: "claude-opus-5-5" });
    expect(r).toMatchObject({ ok: true, connection: { id: "anthropic", provider: "anthropic", hasKey: true, defaultModel: "claude-opus-5-5", keyHint: ANTHROPIC.slice(-4) } });
    expect(JSON.stringify(r)).not.toContain(ANTHROPIC.slice(0, 12));
    expect((await k.connections())?.connections.map((c) => c.id)).toEqual(["anthropic"]);
    expect(await k.setPrefs({ onboarded: true, defaultAgent: "claude" })).toBe(true);
    expect((await k.connections())?.preferences).toMatchObject({ onboarded: true, defaultAgent: "claude" });
    expect((await keysOf(A).connections())?.preferences.onboarded).toBe(false);
    expect(await k.removeConnection("anthropic")).toBe(true);
    expect((await k.status()).providers).not.toContain("anthropic");
  });

  it("what needs this computer says so instead of pretending: no folders, no subscription sign-in, no system jobs", async () => {
    const k = keysOf(A);
    expect(await k.accounts()).toEqual([]);
    expect(await k.login({ kind: "state" })).toEqual({ ok: false, error: "online_unavailable" });
    expect(await k.folders()).toBeNull();
    expect(await k.foundProjects()).toBeNull();
    expect(await k.addProject("/Users/x/code/shop")).toBeNull();
    expect(await k.jobs()).toBeNull();
    expect(await k.detect()).toBeNull();
  });

  it("D-921: a project by address is a request for the worker (no disk, no git in the web); a bad address writes nothing", async () => {
    const k = onlineKeys({ db, kek: KEK, projectWaitMs: 0, who: () => Promise.resolve(A) });
    expect(await k.addProjectUrl?.("file:///etc")).toEqual({ ok: false, error: "bad_url" });
    // no worker answers in this test: the web says the project is on its way
    expect(await k.addProjectUrl?.("https://github.com/a/b")).toEqual({ ok: false, error: "queued" });
    const TOKEN = "github_pat_test_0000000000000000000000"; // test value only
    expect(await k.addProjectUrl?.("https://github.com/a/private", TOKEN)).toEqual({ ok: false, error: "queued" });
    const rows = await asService(db, async (sql) => (await sql.query<{ org_id: string; url: string; state: string; ct: string | null }>("select org_id::text as org_id, url, state, encode(token_ciphertext, 'escape') as ct from private.project_adds order by created_at")).rows);
    expect(rows.map((r) => [r.org_id, r.url, r.state])).toEqual([[A.org, "https://github.com/a/b.git", "pending"], [A.org, "https://github.com/a/private.git", "pending"]]);
    expect(rows[1]?.ct).not.toBeNull();
    expect(rows[1]?.ct).not.toContain(TOKEN);
    const nobody = onlineKeys({ db, kek: KEK, projectWaitMs: 0, who: () => Promise.resolve(null) });
    expect(await nobody.addProjectUrl?.("https://github.com/a/b")).toBeNull();
    // a token needs the KEK to be sealed: a server without one does not take it
    expect(await onlineKeys({ db, kek: null, projectWaitMs: 0, who: () => Promise.resolve(A) }).addProjectUrl?.("https://github.com/a/c", TOKEN)).toBeNull();
  });
});
