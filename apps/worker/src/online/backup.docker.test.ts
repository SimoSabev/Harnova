import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { appendLedgerOnline } from "@mandat/ledger";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { repoRoot } from "../testing.js";
import { openDb } from "./db.js";
import type { Db } from "./db.js";
import { startPostgres } from "./pg-container.test-helper.js";

// D-948 on a real Postgres 17: deploy/online/migrate.sh makes the database, backup.sh dumps it (twice-checked, kept to
// MANDAT_BACKUP_KEEP), restore.sh brings it back into an EMPTY database only — same rows, the same ledger chain, the
// roles' memberships — and refuses a changed dump, a missing confirmation and a database that already has tasks.
const NAME = `mandat-pgbackup-${process.pid}`;
const ORG = "00000000-0000-4000-8000-0000000000b1";
const REPO = "00000000-0000-4000-8000-0000000000b2";
const USER = "00000000-0000-4000-8000-0000000000b3";
let pg: { url: string; stop(): void };
let admin: Db;
let dir: string;

/** One of the deploy/online scripts in a postgres:17.6 container on the test database's network. */
function script(file: string, env: Record<string, string>, args: string[] = []): { code: number; out: string } {
  const e = Object.entries({ PGHOST: "127.0.0.1", PGUSER: "postgres", PGPASSWORD: "postgres", PGDATABASE: "postgres", ...env }).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  const uid = typeof process.getuid === "function" ? `${process.getuid()}:${process.getgid?.() ?? 0}` : "0:0";
  const r = spawnSync(
    "docker",
    ["run", "--rm", "--network", `container:${NAME}`, "--user", uid, ...e,
      "-v", `${path.join(repoRoot, "supabase")}:/mandat/supabase:ro`, "-v", `${path.join(repoRoot, "deploy/online")}:/mandat/bin:ro`, "-v", `${dir}:/backup`,
      "postgres:17.6-alpine", "sh", `/mandat/bin/${file}`, ...args],
    { encoding: "utf8" },
  );
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}
const one = async <T>(db: Db, q: string): Promise<T | undefined> => (await db.query<{ v: T }>(q)).rows[0]?.v;
const backups = () => readdirSync(dir).filter((f) => f.endsWith(".json")).sort();

beforeAll(async () => {
  pg = startPostgres(NAME);
  admin = openDb(pg.url);
  for (let k = 0; k < 60; k++) {
    try {
      await admin.query("select 1");
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  dir = mkdtempSync(path.join(os.tmpdir(), "mandat-backup-"));
  const m = script("migrate.sh", { MANDAT_WEB_DB_PASSWORD: "web-pass-for-the-test", MANDAT_WORKER_DB_PASSWORD: "worker-pass-for-the-test" });
  expect(m.out).toContain("migrations up to date");
  await admin.query("insert into auth.users (id, email) values ($1, 'ana@example.org')", [USER]);
  await admin.query("insert into public.orgs (id, name) values ($1, 'demo')", [ORG]);
  await admin.query("insert into public.repos (id, org_id, provider, full_name, remote_url) values ($1, $2, 'local', 'local/a', 'file:///tmp/a.git')", [REPO, ORG]);
  for (let k = 0; k < 5; k++) {
    await admin.query("insert into public.tasks (id, org_id, repo_id, type, agent, text) values ($1, $2, $3, 'bugfix', 'claude', 'x')", [`t_b${k}`, ORG, REPO]);
    await appendLedgerOnline(admin, { org_id: ORG, kind: "task_created", task_id: `t_b${k}`, payload: { k } });
  }
}, 300_000);
afterAll(async () => {
  await admin?.end().catch(() => undefined);
  pg?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("backup and restore of the online database (D-948, docker)", () => {
  it("backup.sh: two dumps, checksums and a manifest; only the newest MANDAT_BACKUP_KEEP stay", async () => {
    for (let k = 0; k < 3; k++) {
      const r = script("backup.sh", { MANDAT_BACKUP_KEEP: "2" });
      expect(r.code, r.out).toBe(0);
      expect(r.out).toMatch(/backup harnova-\d{8}T\d{6}Z: \d+ tables/);
      expect(r.out).not.toContain("ana@example.org");
      await new Promise((res) => setTimeout(res, 1100)); // a new stamp each run
    }
    expect(backups()).toHaveLength(2);
    const last = backups().at(-1) ?? "";
    expect(JSON.parse(readFileSync(path.join(dir, last), "utf8"))).toMatchObject({ format: "harnova-online-backup/1", server: expect.stringMatching(/^17\./) });
    expect(readdirSync(dir).filter((f) => f.includes(".partial"))).toEqual([]);
  });

  it("restore.sh: refuses without the confirmation; brings back rows, the ledger chain and the roles into an empty database", async () => {
    const name = (backups().at(-1) ?? "").replace(/\.json$/, "");
    await admin.query("create database restored");
    expect(script("restore.sh", { PGDATABASE: "restored" }, [name]).code).toBe(2);
    const r = script("restore.sh", { PGDATABASE: "restored", MANDAT_RESTORE_CONFIRM: "restored" }, [name]);
    expect(r.code, r.out).toBe(0);
    const back = openDb(pg.url.replace(/\/postgres$/, "/restored"));
    try {
      const sig = "select count(*)::text || ':' || md5(string_agg(hash, ',' order by seq)) as v from public.ledger";
      expect(await one<string>(back, sig)).toBe(await one<string>(admin, sig));
      expect(await one<number>(back, "select count(*)::int as v from public.tasks")).toBe(5);
      expect(await one<string>(back, "select email as v from auth.users")).toBe("ana@example.org");
      expect(await one<boolean>(back, "select pg_has_role('mandat_worker', 'service_role', 'member') as v")).toBe(true);
      expect(await one<boolean>(back, "select pg_has_role('mandat_web', 'authenticated', 'member') as v")).toBe(true);
    } finally {
      await back.end();
    }
    // migrate.sh afterwards: every migration already counted, nothing applied twice
    const m = script("migrate.sh", { PGDATABASE: "restored" });
    expect(m.code, m.out).toBe(0);
    expect(m.out).not.toMatch(/^applied /m);
    // never over a database that has tasks
    expect(script("restore.sh", { PGDATABASE: "restored", MANDAT_RESTORE_CONFIRM: "restored" }, [name]).code).toBe(2);
  });

  it("a changed dump is refused before anything is written", async () => {
    const name = (backups().at(0) ?? "").replace(/\.json$/, "");
    const f = path.join(dir, `${name}.users.dump`);
    const b = readFileSync(f);
    b[b.length - 1] = (b[b.length - 1] ?? 0) ^ 0xff;
    writeFileSync(f, b);
    await admin.query("create database restored2");
    const r = script("restore.sh", { PGDATABASE: "restored2", MANDAT_RESTORE_CONFIRM: "restored2" }, [name]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("checksums do not match");
    const back = openDb(pg.url.replace(/\/postgres$/, "/restored2"));
    try {
      expect(await one<boolean>(back, "select to_regclass('public.tasks') is null as v")).toBe(true);
    } finally {
      await back.end();
    }
  });
});
