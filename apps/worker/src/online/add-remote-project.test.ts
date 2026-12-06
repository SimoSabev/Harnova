import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addRemoteProject } from "./add-project.js";
import { pgliteDb } from "./pglite-db.test-helper.js";

// D-922: the online web adds a project by its public git address. The server keeps its own bare mirror (per org, under
// MANDAT_HOME/projects/<org>), so every task, the rules scan and the local delivery work as they do on the desktop.
// The test stands a local repository in for github.com (the `source` hook); the address check itself is the contract's.
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const ORG_A = "c4000000-0000-4000-8000-00000000000a";
const ORG_B = "c4000000-0000-4000-8000-00000000000b";
let db: Awaited<ReturnType<typeof pgliteDb>>;
const tmp = mkdtempSync(path.join(os.tmpdir(), "add-remote-"));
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

describe("addRemoteProject (D-922)", () => {
  it("a public address → local/<repo>, a mirror under the org's own folder whose main is the default branch, the scan queued", async () => {
    const r = await addRemoteProject({ db, home, org: ORG_A, url: "https://github.com/ana/Shop", source });
    expect(r).toMatchObject({ ok: true, full_name: "local/shop", created: true });
    if (!r.ok) return;
    const row = (await db.query<{ provider: string; remote_url: string }>("select provider, remote_url from public.repos where id = $1", [r.repo_id])).rows[0];
    const mirror = (row?.remote_url ?? "").replace(/^file:\/\//, "");
    expect(mirror.startsWith(path.join(realpathSync(home), "projects", ORG_A) + path.sep)).toBe(true);
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: upstream, env, encoding: "utf8" }).trim();
    expect(execFileSync("git", ["--git-dir", mirror, "rev-parse", "main"], { env, encoding: "utf8" }).trim()).toBe(head);
    expect(execFileSync("git", ["--git-dir", mirror, "config", "--get", "mandat.source"], { env, encoding: "utf8" }).trim()).toBe("https://github.com/ana/Shop.git");
    expect((await db.query("select 1 from public.outbox where kind = 'harness_scan' and payload->>'repo_id' = $1", [r.repo_id])).rows).toHaveLength(1);
  });

  it("the same address again in the same org → the same project; in another org → its own mirror", async () => {
    const again = await addRemoteProject({ db, home, org: ORG_A, url: "https://github.com/ana/Shop.git", source });
    expect(again).toMatchObject({ ok: true, created: false });
    const b = await addRemoteProject({ db, home, org: ORG_B, url: "https://github.com/ana/Shop", source });
    expect(b).toMatchObject({ ok: true, created: true });
    if (!b.ok || !again.ok) return;
    expect(b.repo_id).not.toBe(again.repo_id);
  });
  it("D-941: the project names the storage that holds its mirror (only workers there take its tasks); none given → null", async () => {
    const r = await addRemoteProject({ db, home, org: ORG_A, url: "https://github.com/ana/stored", source, storage: "vps-1" });
    expect(r).toMatchObject({ ok: true, created: true });
    if (!r.ok) return;
    expect((await db.query<{ storage: string | null }>("select storage from public.repos where id = $1::uuid", [r.repo_id])).rows[0]?.storage).toBe("vps-1");
    const first = (await db.query<{ storage: string | null }>("select storage from public.repos where full_name = 'local/shop' and org_id = $1::uuid", [ORG_A])).rows[0];
    expect(first?.storage ?? null).toBeNull();
  });

  it("an address outside the rules → bad_url, nothing cloned; a clone that fails → unreachable, no row", async () => {
    expect(await addRemoteProject({ db, home, org: ORG_A, url: "file:///etc", source })).toEqual({ ok: false, error: "bad_url" });
    expect(await addRemoteProject({ db, home, org: ORG_A, url: "https://169.254.169.254/a/b", source })).toEqual({ ok: false, error: "bad_url" });
    const before = (await db.query("select count(*)::int as n from public.repos")).rows[0];
    expect(await addRemoteProject({ db, home, org: ORG_A, url: "https://github.com/ana/missing", source: () => path.join(tmp, "nope") })).toEqual({ ok: false, error: "unreachable" });
    expect((await db.query("select count(*)::int as n from public.repos")).rows[0]).toEqual(before);
  });
});

describe("a private GitHub repository by the profile's token (D-929)", () => {
  const TOKEN = ["ghp", "T".repeat(36)].join("_"); // test value only
  it("the token goes to git as a header scoped to github.com, through the environment (never argv, never another host)", async () => {
    const { gitTokenEnv } = await import("./add-project.js");
    expect(gitTokenEnv("https://github.com/ana/secret.git", null)).toEqual({});
    expect(gitTokenEnv("https://gitlab.com/ana/secret.git", TOKEN)).toEqual({});
    const e = gitTokenEnv("https://github.com/ana/secret.git", TOKEN);
    expect(Object.keys(e).sort()).toEqual(["GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0"]);
    // git itself: the header applies to github.com addresses only
    const ask = (url: string) => {
      try {
        return execFileSync("git", ["config", "--get-urlmatch", "http.extraheader", url], { env: { ...env, ...e }, encoding: "utf8" }).trim();
      } catch {
        return "";
      }
    };
    expect(ask("https://github.com/ana/secret.git")).toBe(`Authorization: Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString("base64")}`);
    expect(ask("https://gitlab.com/ana/secret.git")).toBe("");
    expect(ask("https://github.com.evil.example/a/b.git")).toBe("");
  });

  it("a clone with a token works and the mirror keeps no trace of it", async () => {
    const r = await addRemoteProject({ db, home, org: ORG_B, url: "https://github.com/ana/secret", source, token: TOKEN });
    expect(r).toMatchObject({ ok: true, full_name: "local/secret", created: true });
    const mirror = path.join(realpathSync(home), "projects", ORG_B, "secret.git");
    const config = execFileSync("git", ["--git-dir", mirror, "config", "--list", "--local"], { env, encoding: "utf8" });
    expect(config).not.toContain(TOKEN);
    expect(config).not.toMatch(/extraheader|origin/i);
  });
});
