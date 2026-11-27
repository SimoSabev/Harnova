import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BackupManifest } from "@mandat/contract";
import { appendLedger } from "@mandat/ledger";
import { BACKUP_SKIP, backupCommand, restoreCommand } from "./commands/backup.js";
import type { BackupDeps, DockerCall } from "./commands/backup.js";
import type { Io } from "./output.js";

function io() {
  const out: string[] = [];
  const err: string[] = [];
  const i: Io = { cwd: os.tmpdir(), env: {}, stdout: (s) => void out.push(s), stderr: (s) => void err.push(s) };
  return { io: i, out, err, text: () => out.join("") + err.join("") };
}

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

/** A MANDAT_HOME as the harness leaves it: a ledger with a valid chain, sealed keys, a mirror, caches, a plain KEK. */
function makeHome(): string {
  const h = tmp("mh-");
  const ledger = path.join(h, "ledger.jsonl");
  appendLedger(ledger, { kind: "task_created", task_id: null, payload: { task: "t_1" } }, new Date("2026-11-27T10:00:00.000Z"));
  appendLedger(ledger, { kind: "verdict", task_id: null, payload: { task: "t_1", v: "VERIFIED" } }, new Date("2026-11-27T10:01:00.000Z"));
  writeFileSync(path.join(h, "keys.sealed.json"), '{"sealed":"AAAA"}');
  chmodSync(path.join(h, "keys.sealed.json"), 0o600);
  writeFileSync(path.join(h, "kek.keychain"), "sealed-by-keychain");
  writeFileSync(path.join(h, "kek"), "PLAIN-KEK-MUST-NOT-BE-COPIED");
  mkdirSync(path.join(h, "projects", "shop"), { recursive: true });
  writeFileSync(path.join(h, "projects", "shop", "README.md"), "# shop");
  for (const d of ["cache", "tmp-docker", "logs"]) {
    mkdirSync(path.join(h, d), { recursive: true });
    writeFileSync(path.join(h, d, "x"), "regenerable");
  }
  return h;
}

/** Docker as `pnpm local` leaves it: the container exists and runs; pg_dump / pg_dumpall write fixed bytes. */
function fakeDocker(o: { up?: boolean; container?: boolean; restoreFails?: boolean; running?: boolean } = {}) {
  const calls: DockerCall[] = [];
  const stdins: string[] = [];
  const deps: BackupDeps = {
    docker: async (c) => {
      calls.push(c);
      const a = c.args;
      if (c.stdinFile) stdins.push(readFileSync(c.stdinFile, "utf8"));
      if (a[0] === "info") return { code: o.up === false ? 1 : 0, stdout: "", stderr: "" };
      if (a[0] === "inspect") {
        if (o.container === false) return { code: 1, stdout: "", stderr: "No such object" };
        return { code: 0, stdout: a.includes("{{.Config.Image}}") ? "postgres:17.6-alpine\n" : `${o.running === false ? "false" : "true"}\n`, stderr: "" };
      }
      if (a.includes("pg_dump")) {
        if (c.stdoutFile) writeFileSync(c.stdoutFile, "PGDMP-fake-dump");
        return { code: 0, stdout: "", stderr: "" };
      }
      if (a.includes("pg_dumpall")) {
        if (c.stdoutFile) writeFileSync(c.stdoutFile, "CREATE ROLE anon;\n");
        return { code: 0, stdout: "", stderr: "" };
      }
      if (a.includes("pg_restore")) return { code: o.restoreFails ? 1 : 0, stdout: "", stderr: o.restoreFails ? "pg_restore: error: could not execute query" : "" };
      return { code: 0, stdout: "", stderr: "" };
    },
    harnessRunning: async () => o.running === true,
    now: () => new Date("2026-11-27T12:00:00.000Z"),
    onlineLedgers: async () => [],
    sleep: async () => undefined,
  };
  return { deps, calls, stdins, argv: () => calls.map((c) => c.args.join(" ")) };
}

// D-751 (v1 readiness): `mandat backup` — a consistent copy of the local Postgres, the ledger and MANDAT_HOME.
describe("mandat backup (D-751)", () => {
  it("writes manifest + db.dump + roles.sql + home/ with every file hashed; caches and the plain KEK are not copied", async () => {
    const home = makeHome();
    const out = path.join(tmp("bk-"), "b1");
    const d = fakeDocker();
    const r = io();
    expect(await backupCommand(r.io, { home, out, container: "mandat-local-db", json: false, db: true }, d.deps)).toBe(0);
    const m = BackupManifest.parse(JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8")));
    const files = m.home.files.map((f) => f.path).sort();
    expect(files).toEqual(["kek.keychain", "keys.sealed.json", "ledger.jsonl", "projects/shop/README.md"]);
    for (const s of ["cache", "tmp-docker", "logs", "kek"]) expect(m.home.skipped).toContain(s);
    expect(readFileSync(path.join(out, "home", "keys.sealed.json"), "utf8")).toBe('{"sealed":"AAAA"}');
    expect(existsSync(path.join(out, "home", "kek"))).toBe(false);
    expect(m.db).toMatchObject({ file: "db.dump", roles_file: "roles.sql", image: "postgres:17.6-alpine", bytes: "PGDMP-fake-dump".length });
    expect(m.ledger.lines).toBe(2);
    expect(m.ledger.last_hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    // pg_dump inside the container: one transaction, so the dump is a consistent snapshot; roles without passwords
    expect(d.argv()).toContain("exec mandat-local-db pg_dump -U postgres -d postgres -Fc");
    expect(d.argv()).toContain("exec mandat-local-db pg_dumpall -U postgres --roles-only --no-role-passwords");
    if (process.platform !== "win32") {
      expect(statSync(out).mode & 0o777).toBe(0o700);
      expect(statSync(path.join(out, "home", "keys.sealed.json")).mode & 0o777).toBe(0o600);
      expect(statSync(path.join(out, "manifest.json")).mode & 0o777).toBe(0o600);
    }
    // the output says what was copied, never a file's content
    expect(r.text()).not.toContain("AAAA");
    expect(r.text()).not.toContain("PLAIN-KEK");
    expect(r.text()).toMatch(/4 files/);
  });
  it("the ledger copy is the whole-line prefix: a line being written is left out", async () => {
    const home = makeHome();
    writeFileSync(path.join(home, "ledger.jsonl"), readFileSync(path.join(home, "ledger.jsonl"), "utf8") + '{"seq":3,"half');
    const out = path.join(tmp("bk-"), "b");
    expect(await backupCommand(io().io, { home, out, container: "mandat-local-db", json: false, db: true }, fakeDocker().deps)).toBe(0);
    expect(readFileSync(path.join(out, "home", "ledger.jsonl"), "utf8").split("\n").filter(Boolean)).toHaveLength(2);
  });
  it("symlinks are not followed (listed as skipped)", async () => {
    const home = makeHome();
    symlinkSync("/etc", path.join(home, "projects", "etc-link"));
    const out = path.join(tmp("bk-"), "b");
    expect(await backupCommand(io().io, { home, out, container: "mandat-local-db", json: false, db: true }, fakeDocker().deps)).toBe(0);
    const m = BackupManifest.parse(JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8")));
    expect(m.home.skipped).toContain("link: projects/etc-link");
    expect(existsSync(path.join(out, "home", "projects", "etc-link"))).toBe(false);
  });
  it("refuses: an output folder that is not empty, one inside MANDAT_HOME, a missing MANDAT_HOME", async () => {
    const home = makeHome();
    const busy = tmp("bk-");
    writeFileSync(path.join(busy, "x"), "x");
    expect(await backupCommand(io().io, { home, out: busy, container: "c", json: false, db: true }, fakeDocker().deps)).toBe(2);
    expect(await backupCommand(io().io, { home, out: path.join(home, "backups", "b"), container: "c", json: false, db: true }, fakeDocker().deps)).toBe(2);
    expect(await backupCommand(io().io, { home: path.join(home, "nope"), out: path.join(tmp("bk-"), "b"), container: "c", json: false, db: true }, fakeDocker().deps)).toBe(3);
  });
  it("Docker down → stops and says so (no half backup); --no-db copies the files only", async () => {
    const home = makeHome();
    const out = path.join(tmp("bk-"), "b");
    const r = io();
    expect(await backupCommand(r.io, { home, out, container: "mandat-local-db", json: false, db: true }, fakeDocker({ up: false }).deps)).toBe(3);
    expect(r.text()).toMatch(/Docker/);
    expect(existsSync(out)).toBe(false);
    expect(await backupCommand(io().io, { home, out, container: "mandat-local-db", json: false, db: false }, fakeDocker({ up: false }).deps)).toBe(0);
    expect(BackupManifest.parse(JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8"))).db).toBeNull();
  });
  it("no database container yet → a files-only backup with a note", async () => {
    const out = path.join(tmp("bk-"), "b");
    const r = io();
    expect(await backupCommand(r.io, { home: makeHome(), out, container: "mandat-local-db", json: false, db: true }, fakeDocker({ container: false }).deps)).toBe(0);
    expect(BackupManifest.parse(JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8"))).db).toBeNull();
    expect(r.text()).toMatch(/no database container/i);
  });
  it("a stopped database container is started for the dump and stopped again", async () => {
    const d = fakeDocker({ running: false });
    expect(await backupCommand(io().io, { home: makeHome(), out: path.join(tmp("bk-"), "b"), container: "mandat-local-db", json: false, db: true }, d.deps)).toBe(0);
    const a = d.argv();
    expect(a.indexOf("start mandat-local-db")).toBeGreaterThanOrEqual(0);
    expect(a.indexOf("start mandat-local-db")).toBeLessThan(a.indexOf("exec mandat-local-db pg_dump -U postgres -d postgres -Fc"));
    expect(a.at(-1)).toBe("stop mandat-local-db");
  });
  it("--json: one line with the folder and the counts", async () => {
    const out = path.join(tmp("bk-"), "b");
    const r = io();
    expect(await backupCommand(r.io, { home: makeHome(), out, container: "mandat-local-db", json: true, db: true }, fakeDocker().deps)).toBe(0);
    const j = JSON.parse(r.out.join("")) as { ok: boolean; files: number; db: boolean; ledger_lines: number };
    expect(j).toMatchObject({ ok: true, files: 4, db: true, ledger_lines: 2 });
  });
});

async function backup(): Promise<{ out: string; home: string }> {
  const home = makeHome();
  const out = path.join(tmp("bk-"), "b");
  expect(await backupCommand(io().io, { home, out, container: "mandat-local-db", json: false, db: true }, fakeDocker().deps)).toBe(0);
  return { out, home };
}
const restoreOpts = (from: string, home: string, force = false) => ({ from, home, container: "mandat-local-db", dbPort: 54329, force, json: false });

// D-751: `mandat restore` — checks every hash first, never deletes the current profile, then verify-log.
describe("mandat restore (D-751)", () => {
  it("into an empty MANDAT_HOME: files back with their modes, the database recreated, then verify-log OK", async () => {
    const { out } = await backup();
    const home = path.join(tmp("rh-"), "mandat");
    const d = fakeDocker();
    const r = io();
    expect(await restoreCommand(r.io, restoreOpts(out, home), d.deps)).toBe(0);
    expect(readFileSync(path.join(home, "keys.sealed.json"), "utf8")).toBe('{"sealed":"AAAA"}');
    expect(readFileSync(path.join(home, "projects", "shop", "README.md"), "utf8")).toBe("# shop");
    if (process.platform !== "win32") expect(statSync(path.join(home, "keys.sealed.json")).mode & 0o777).toBe(0o600);
    const a = d.argv();
    expect(a).toContain("exec -i mandat-local-db psql -U postgres -d postgres -q -v ON_ERROR_STOP=0");
    expect(a).toContain("exec mandat-local-db dropdb -U postgres --maintenance-db=template1 --force --if-exists postgres");
    expect(a).toContain("exec mandat-local-db createdb -U postgres --maintenance-db=template1 postgres");
    expect(a).toContain("exec -i mandat-local-db pg_restore -U postgres -d postgres --exit-on-error");
    expect(d.stdins).toEqual(["CREATE ROLE anon;\n", "PGDMP-fake-dump"]);
    expect(r.text()).toMatch(/OK: chain intact \(seq 1\.\.2/);
  });
  it("a changed file in the backup → refused before anything is touched", async () => {
    const { out } = await backup();
    writeFileSync(path.join(out, "home", "keys.sealed.json"), '{"sealed":"BBBB"}');
    const home = path.join(tmp("rh-"), "mandat");
    const d = fakeDocker();
    const r = io();
    expect(await restoreCommand(r.io, restoreOpts(out, home), d.deps)).toBe(1);
    expect(r.text()).toMatch(/keys\.sealed\.json/);
    expect(existsSync(home)).toBe(false);
    expect(d.calls.filter((c) => c.args[0] === "exec")).toEqual([]);
  });
  it("a manifest that does not parse, or a path that leaves the backup → refused", async () => {
    const { out } = await backup();
    const m = JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8")) as { home: { files: { path: string }[] } };
    m.home.files[0]!.path = "../../evil";
    writeFileSync(path.join(out, "manifest.json"), JSON.stringify(m));
    const home = path.join(tmp("rh-"), "mandat");
    expect(await restoreCommand(io().io, restoreOpts(out, home), fakeDocker().deps)).toBe(2);
    expect(existsSync(home)).toBe(false);
  });
  it("a MANDAT_HOME with data → refused without --force; with --force it is moved aside (never deleted), the old DB dumped first, the machine's plain KEK kept", async () => {
    const { out } = await backup();
    const home = makeHome();
    writeFileSync(path.join(home, "only-in-old"), "old");
    expect(await restoreCommand(io().io, restoreOpts(out, home), fakeDocker().deps)).toBe(2);
    const d = fakeDocker();
    const r = io();
    expect(await restoreCommand(r.io, restoreOpts(out, home, true), d.deps)).toBe(0);
    const aside = readdirSync(path.dirname(home)).find((n) => n.startsWith(`${path.basename(home)}.before-restore-`));
    expect(aside).toBeDefined();
    const old = path.join(path.dirname(home), aside!);
    expect(readFileSync(path.join(old, "only-in-old"), "utf8")).toBe("old");
    expect(readFileSync(path.join(old, "db-before-restore.dump"), "utf8")).toBe("PGDMP-fake-dump");
    expect(existsSync(path.join(home, "only-in-old"))).toBe(false);
    // the plain KEK of this machine stays with the profile, so the restored sealed keys open again
    expect(readFileSync(path.join(home, "kek"), "utf8")).toBe("PLAIN-KEK-MUST-NOT-BE-COPIED");
    expect(r.text()).toContain(old);
  });
  it("the harness is running → refused (stop the app first)", async () => {
    const { out } = await backup();
    const r = io();
    expect(await restoreCommand(r.io, restoreOpts(out, path.join(tmp("rh-"), "mandat")), fakeDocker({ running: true }).deps)).toBe(3);
    expect(r.text()).toMatch(/running/i);
  });
  it("no container → created like `pnpm local` (127.0.0.1 only) and waited for", async () => {
    const { out } = await backup();
    const d = fakeDocker({ container: false });
    expect(await restoreCommand(io().io, restoreOpts(out, path.join(tmp("rh-"), "mandat")), d.deps)).toBe(0);
    const run = d.argv().find((a) => a.startsWith("run -d --name mandat-local-db"));
    expect(run).toContain("-p 127.0.0.1:54329:5432");
    expect(d.argv()).toContain("exec mandat-local-db pg_isready -U postgres");
  });
  it("another container name that does not exist → refused, never created under the standard name", async () => {
    const { out } = await backup();
    const d = fakeDocker({ container: false });
    const r = io();
    expect(await restoreCommand(r.io, { ...restoreOpts(out, path.join(tmp("rh-"), "mandat")), container: "other-db" }, d.deps)).toBe(1);
    expect(d.argv().some((a) => a.startsWith("run "))).toBe(false);
  });
  it("pg_restore fails → exit 1 and it says so; the files are already back", async () => {
    const { out } = await backup();
    const home = path.join(tmp("rh-"), "mandat");
    const r = io();
    expect(await restoreCommand(r.io, restoreOpts(out, home), fakeDocker({ restoreFails: true }).deps)).toBe(1);
    expect(r.text()).toMatch(/pg_restore/);
    expect(existsSync(path.join(home, "ledger.jsonl"))).toBe(true);
  });
  it("verify-log after restore: a broken chain in the database ledger → exit 1", async () => {
    const { out } = await backup();
    const d = fakeDocker();
    d.deps.onlineLedgers = async () => [{ org: "00000000-0000-4000-8000-000000000001", ok: false, count: 3, detail: "seq 2 hash_mismatch" }];
    const r = io();
    expect(await restoreCommand(r.io, restoreOpts(out, path.join(tmp("rh-"), "mandat")), d.deps)).toBe(1);
    expect(r.text()).toMatch(/TAMPERED|broken/);
  });
  it("BACKUP_SKIP is what is regenerable or must not travel", () => {
    expect([...BACKUP_SKIP].sort()).toEqual(["cache", "kek", "logs", "tmp-docker"]);
  });
});
