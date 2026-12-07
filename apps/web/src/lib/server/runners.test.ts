import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRunnerToken, listRunners, revokeRunner, runnerAgents, runnerView, waitingComputer } from "./runners";
import type { RunnerView } from "./runners";
import { U, webDb } from "./web-db.test-helper";

// D-1027: Settings → Свързани компютри. An owner makes a one-time token (shown once), sees the team's computers (online
// or not, the last heartbeat, what they run) and revokes them; the agent picker offers a subscription or a local model
// only while a live computer advertises it, "чрез <компютър>"; a task waiting for an offline one names it.
let db: Awaited<ReturnType<typeof webDb>>;
let org = "";
beforeAll(async () => {
  db = await webDb();
  org = (await db.query<{ org_id: string }>("select org_id::text as org_id from public.members where user_id = $1", [U.owner])).rows[0]?.org_id ?? "";
});
afterAll(async () => db.end());

const caps = { agents: [{ ref: "claude@simo", kind: "subscription", status: "ready", model: null, label: "Claude Code · simo" }, { ref: "claude+ollama", kind: "local", status: "ready", model: "qwen3-coder", label: "Ollama · qwen3-coder" }, { ref: "codex@work", kind: "subscription", status: "signed_out", model: null, label: "Codex · work" }], api_keys: false, slots: 1, version: "0.9.0" };

describe("runnerView (pure)", () => {
  const now = Date.parse("2026-12-07T12:00:00Z");
  it("live within 45 s of the last heartbeat; capabilities parsed, a bad caps object is no capabilities", () => {
    const v = runnerView({ id: "r1", name: "simo-mac", kinds: ["task"], caps, last_seen_at: "2026-12-07T11:59:30Z", created_at: "2026-12-01T00:00:00Z" }, now);
    expect(v.live).toBe(true);
    expect(v.agents.map((a) => a.ref)).toEqual(["claude@simo", "claude+ollama", "codex@work"]);
    expect(runnerView({ id: "r1", name: "x", kinds: ["task"], caps, last_seen_at: "2026-12-07T11:59:00Z", created_at: "2026-12-01T00:00:00Z" }, now).live).toBe(false);
    expect(runnerView({ id: "r1", name: "x", kinds: ["task"], caps: { token: "x" }, last_seen_at: null, created_at: "2026-12-01T00:00:00Z" }, now).agents).toEqual([]);
  });
  it("the picker: ready agents of live computers, each once, with the computer's name", () => {
    const live: RunnerView = { id: "r1", name: "simo-mac", kinds: ["task"], live: true, lastSeen: null, createdAt: "", agents: caps.agents as RunnerView["agents"] };
    const off: RunnerView = { ...live, id: "r2", name: "old-pc", live: false };
    const a = runnerAgents([off, live, { ...live, id: "r3", name: "second" }], (name) => `via ${name}`);
    expect(a.map((x) => [x.id, x.label, x.local])).toEqual([
      ["claude@simo", "Claude Code · simo · via simo-mac", false],
      ["claude+ollama", "Ollama · qwen3-coder · via simo-mac", true],
    ]);
    expect(a[1]?.defaultModel).toBe("qwen3-coder");
  });
  it("whom a queued task waits for: none when a live computer runs its agent; the advertising one when offline", () => {
    const live: RunnerView = { id: "r1", name: "simo-mac", kinds: ["task"], live: true, lastSeen: null, createdAt: "", agents: caps.agents as RunnerView["agents"] };
    expect(waitingComputer("claude@simo", [live])).toBeNull();
    expect(waitingComputer("claude@simo", [{ ...live, live: false }])).toEqual({ name: "simo-mac" });
    expect(waitingComputer("codex@x", [live])).toEqual({ name: null });
    expect(waitingComputer("claude", [])).toBeNull(); // a key task never waits for a computer
  });
});

describe("token, list, revoke (D-1027)", () => {
  it("an owner makes a one-time token; a viewer cannot; the list shows the team's computer after it registers", async () => {
    const r = await createRunnerToken(db, { uid: U.owner, org, body: { name: "simo-mac" } });
    expect(r.status).toBe(201);
    expect((r.body as { token: string }).token).toMatch(/^mrr_[0-9a-f]{64}$/);
    expect((await createRunnerToken(db, { uid: U.viewer, org, body: { name: "x" } })).status).toBe(403);
    expect((await createRunnerToken(db, { uid: U.owner, org, body: { name: "bad name\n" } })).status).toBe(400);
    await db.query("insert into public.runners (id, org_id, name, kinds, secret_hash, caps, agents, last_seen_at) values ('e4000000-0000-4000-8000-000000000001', $1::uuid, 'simo-mac', '{task}', $2, $3::jsonb, '{claude@simo,claude+ollama}', now())", [org, "sha256:" + "1".repeat(64), JSON.stringify(caps)]);
    const list = await listRunners(db, { uid: U.viewer, org });
    expect(list.map((x) => [x.name, x.live])).toEqual([["simo-mac", true]]);
  });
  it("revoke: an owner only; a revoked computer leaves the list", async () => {
    expect((await revokeRunner(db, { uid: U.viewer, org, id: "e4000000-0000-4000-8000-000000000001" })).status).toBe(403);
    expect((await revokeRunner(db, { uid: U.owner, org, id: "not-a-uuid" })).status).toBe(400);
    expect((await revokeRunner(db, { uid: U.owner, org, id: "e4000000-0000-4000-8000-000000000001" })).status).toBe(200);
    expect(await listRunners(db, { uid: U.owner, org })).toEqual([]);
  });
});

describe("the routes (D-1027): sign-in, origin and CSRF as every POST", () => {
  const csrf = "c".repeat(43);
  const req = (p: string, body: unknown, h: Record<string, string> = {}) =>
    new Request(`http://localhost:3000${p}`, { method: "POST", headers: { host: "localhost:3000", origin: "http://localhost:3000", cookie: `mandat_csrf=${csrf}`, "x-mandat-csrf": csrf, "content-type": "application/json", ...h }, body: JSON.stringify(body) });
  it("token: 401 signed out, 403 bad origin, 201 for the owner; list as JSON", async () => {
    const { getRunners, postRunnerToken } = await import("./api");
    const { RateLimiter } = await import("./guard");
    const deps = (who: string | null) => ({ db, user: () => Promise.resolve(who), secondFactor: () => Promise.resolve(null), createLimiter: new RateLimiter(10, 60_000) });
    expect((await postRunnerToken(req("/api/runners", { name: "a" }), deps(null))).status).toBe(401);
    expect((await postRunnerToken(req("/api/runners", { name: "a" }, { origin: "https://evil.example" }), deps(U.owner))).status).toBe(403);
    const ok = await postRunnerToken(req("/api/runners", { name: "laptop" }), deps(U.owner));
    expect(ok.status).toBe(201);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    const list = await getRunners(new Request("http://localhost:3000/api/runners", { headers: { host: "localhost:3000" } }), deps(U.viewer));
    expect(((await list.json()) as { runners: unknown[] }).runners).toEqual([]);
  });
});
