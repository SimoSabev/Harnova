import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addRemoteProject } from "./add-project.js";
import { pgliteDb } from "./pglite-db.test-helper.js";
import { projectAddsLoop, requestProjectAdd, serveProjectAdds, waitProjectAdd } from "./project-adds.js";

// D-921: on Vercel the web has no disk and no git. "Add project by address" is a request in private.project_adds: the
// web writes it (a private repository's token sealed under the KEK), the worker clones the mirror on its own disk and
// answers, and the web reads the answer. A local repository stands in for github.com (the `source` hook).
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const ORG_A = "c5000000-0000-4000-8000-00000000000a";
const ORG_B = "c5000000-0000-4000-8000-00000000000b";
const kek = randomBytes(32);
const TOKEN = ["github", "pat", "test", randomBytes(12).toString("hex")].join("_"); // a test value only
let db: Awaited<ReturnType<typeof pgliteDb>>;
const tmp = mkdtempSync(path.join(os.tmpdir(), "project-adds-"));
const home = path.join(tmp, "home");
let upstream = "";
beforeAll(async () => {
  db = await pgliteDb();
  await db.query("insert into public.orgs (id, name) values ($1, 'a'), ($2, 'b')", [ORG_A, ORG_B]);
  mkdirSync(home, { recursive: true });
  upstream = path.join(tmp, "upstream");
  mkdirSync(upstream);
  execFileSync("git", ["init", "-q", "-b", "trunk"], { cwd: upstream, env });
  writeFileSync(path.join(upstream, "README.md"), "# shop\n");
  execFileSync("git", ["add", "-A"], { cwd: upstream, env });
  execFileSync("git", ["commit", "-q", "-m", "first"], { cwd: upstream, env });
});
afterAll(async () => {
  await db.end();
  rmSync(tmp, { recursive: true, force: true });
});
const source = () => upstream;
const row = async (id: string) => (await db.query<{ state: string; token: boolean; reply: unknown }>("select state, token_ciphertext is not null as token, reply from private.project_adds where id = $1", [id])).rows[0];

describe("project requests: the web asks, the worker clones (D-921)", () => {
  it("the web's request is pending; the worker clones it into the org's mirror and answers; the web reads the answer", async () => {
    const q = await requestProjectAdd(db, { org: ORG_A, url: "https://github.com/ana/Shop", kek });
    if (!("id" in q)) throw new Error("no request");
    expect((await row(q.id))?.state).toBe("pending");
    expect(await waitProjectAdd(db, { id: q.id, org: ORG_A, waitMs: 0 })).toEqual({ ok: false, error: "queued" });

    expect(await serveProjectAdds({ db, home, kek, source })).toBe(q.id);
    const r = await waitProjectAdd(db, { id: q.id, org: ORG_A, waitMs: 0 });
    expect(r).toMatchObject({ ok: true, full_name: "local/shop", created: true });
    expect((await row(q.id))?.state).toBe("done");
    if (!r.ok) return;
    expect((await db.query("select 1 from public.repos where id = $1 and org_id = $2", [r.repo_id, ORG_A])).rows).toHaveLength(1);
    expect(await serveProjectAdds({ db, home, kek, source })).toBeNull(); // nothing left
  });

  it("another org cannot read the answer", async () => {
    const q = await requestProjectAdd(db, { org: ORG_A, url: "https://github.com/ana/Other", kek });
    if (!("id" in q)) throw new Error("no request");
    await serveProjectAdds({ db, home, kek, source });
    expect(await waitProjectAdd(db, { id: q.id, org: ORG_B, waitMs: 0 })).toEqual({ ok: false, error: "failed" });
  });

  it("a private repository's token: sealed in the request (never in clear), handed to the clone, wiped afterwards", async () => {
    const q = await requestProjectAdd(db, { org: ORG_B, url: "https://github.com/ana/Private", token: TOKEN, kek });
    if (!("id" in q)) throw new Error("no request");
    const raw = (await db.query<{ t: string }>("select encode(token_ciphertext, 'escape') || url as t from private.project_adds where id = $1", [q.id])).rows[0]?.t ?? "";
    expect(raw).not.toContain(TOKEN);
    expect((await row(q.id))?.token).toBe(true);
    const seen: (string | null | undefined)[] = [];
    await serveProjectAdds({ db, home, kek, source, add: (o) => (seen.push(o.token), addRemoteProject(o)) });
    expect(seen).toEqual([TOKEN]);
    expect(await row(q.id)).toMatchObject({ state: "done", token: false });
  });

  it("a clone that fails: the answer is unreachable, the token is wiped as well", async () => {
    const q = await requestProjectAdd(db, { org: ORG_B, url: "https://github.com/ana/Gone", token: TOKEN, kek });
    if (!("id" in q)) throw new Error("no request");
    await serveProjectAdds({ db, home, kek, source: () => path.join(tmp, "nothing-here") });
    expect(await row(q.id)).toMatchObject({ state: "failed", token: false });
    expect(await waitProjectAdd(db, { id: q.id, org: ORG_B, waitMs: 0 })).toEqual({ ok: false, error: "unreachable" });
  });

  it("an address outside the rules is refused at once, without a request", async () => {
    expect(await requestProjectAdd(db, { org: ORG_A, url: "https://10.0.0.1/a/b", kek })).toEqual({ ok: false, error: "bad_url" });
    expect(await requestProjectAdd(db, { org: ORG_A, url: "https://gitlab.com/a/b", token: TOKEN, kek })).toEqual({ ok: false, error: "bad_url" });
  });

  it("the web waits for the answer while the worker works", async () => {
    const q = await requestProjectAdd(db, { org: ORG_A, url: "https://github.com/ana/Later", kek });
    if (!("id" in q)) throw new Error("no request");
    const waiting = waitProjectAdd(db, { id: q.id, org: ORG_A, waitMs: 10_000, pollMs: 20 });
    await serveProjectAdds({ db, home, kek, source });
    expect(await waiting).toMatchObject({ ok: true, full_name: "local/later" });
  });

  it("the worker's loop answers every waiting request (once: until none is left)", async () => {
    const a = await requestProjectAdd(db, { org: ORG_B, url: "https://github.com/ana/One", kek });
    const b = await requestProjectAdd(db, { org: ORG_B, url: "https://github.com/ana/Two", kek });
    if (!("id" in a) || !("id" in b)) throw new Error("no request");
    await projectAddsLoop({ db, home, kek, source }, { once: true, pollMs: 10 });
    expect((await row(a.id))?.state).toBe("done");
    expect((await row(b.id))?.state).toBe("done");
  });
});
