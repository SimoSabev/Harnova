import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import path from "node:path";
import { BACKUP_FORMAT, BACKUP_MANIFEST_FILE, BackupManifest } from "@mandat/contract";
import type { BackupFile } from "@mandat/contract";
import { readLedgerOnline, verifyLedger, verifyOnlineRows } from "@mandat/ledger";
import type { Io } from "../output.js";
import { printJson, shortHash } from "../output.js";
import { LOCAL_DB, WEB_PORT, dbRunArgs, localDbUrl } from "./local.js";

// D-751 (v1 readiness): `mandat backup` and `mandat restore` for the local harness (`pnpm local`, the desktop app).
// A backup is a folder (0700): manifest.json, db.dump (pg_dump -Fc inside the database container: one transaction, so
// a consistent snapshot), roles.sql (pg_dumpall --roles-only --no-role-passwords: no password hashes) and home/, a
// byte copy of MANDAT_HOME. Sealed keys are copied sealed — nothing here opens, decrypts or prints a key. The plain
// KEK file (`kek`, the fallback when there is no keychain) is never copied: with it the backup would open its own
// sealed keys. Caches and logs are left out. The ledger is copied as its whole-line prefix (append-only: a prefix is a
// valid chain). Restore checks every hash before touching anything, never deletes the current profile (it is moved
// aside, with a dump of the current database), recreates the database and runs verify-log on both ledgers.

/** Top-level names in MANDAT_HOME that are not copied: regenerable, or (kek) must not travel with the sealed keys. */
export const BACKUP_SKIP: ReadonlySet<string> = new Set(["cache", "tmp-docker", "logs", "kek"]);
const LEDGER = "ledger.jsonl";
const PLAIN_KEK = "kek";
const MAX_SKIPPED = 100;

export interface DockerCall {
  args: string[];
  /** the command's stdout goes to this file (pg_dump) */
  stdoutFile?: string;
  /** this file is the command's stdin (pg_restore, psql) */
  stdinFile?: string;
}
export interface OnlineLedgerCheck {
  org: string;
  ok: boolean;
  count: number;
  detail: string;
}
export interface BackupDeps {
  docker(c: DockerCall): Promise<{ code: number; stdout: string; stderr: string }>;
  /** something answers on the harness web port (127.0.0.1) */
  harnessRunning(): Promise<boolean>;
  now(): Date;
  /** verify-log of every org in public.ledger of the local database */
  onlineLedgers(dbPort: number): Promise<OnlineLedgerCheck[]>;
  sleep(ms: number): Promise<void>;
}

const sha256File = (file: string): string => createHash("sha256").update(readFileSync(file)).digest("hex");
const stamp = (d: Date) => d.toISOString().replace(/[:.]/g, "-");
const inside = (child: string, parent: string) => {
  const r = path.relative(parent, child);
  return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
};
const tail = (s: string) => s.trim().split("\n").slice(-3).join(" / ").slice(0, 500);

/** The ledger as whole lines only (a line being appended right now is left out), with its verify result. */
function ledgerSnapshot(file: string): { text: string; lines: number; lastHash: string | null; ok: boolean } {
  if (!existsSync(file)) return { text: "", lines: 0, lastHash: null, ok: true };
  const raw = readFileSync(file, "utf8");
  const text = raw.slice(0, raw.lastIndexOf("\n") + 1);
  const lines = text.split("\n").filter((l) => l !== "");
  const r = verifyLedger(lines, { org: "o_local" });
  let lastHash: string | null;
  try {
    const h = (JSON.parse(lines.at(-1) ?? "null") as { hash?: unknown } | null)?.hash;
    lastHash = typeof h === "string" && /^sha256:[0-9a-f]{64}$/.test(h) ? h : null;
  } catch {
    lastHash = null;
  }
  return { text, lines: lines.length, lastHash, ok: r.ok };
}

/** Every regular file under MANDAT_HOME but the skipped names and the ledger; links are listed, never followed. */
function walk(home: string): { files: string[]; skipped: string[] } {
  const files: string[] = [];
  const skipped: string[] = [];
  const go = (rel: string) => {
    for (const name of readdirSync(path.join(home, rel)).sort()) {
      const r = rel === "" ? name : `${rel}/${name}`;
      if (rel === "" && (BACKUP_SKIP.has(name) || name === LEDGER)) {
        if (BACKUP_SKIP.has(name) && existsSync(path.join(home, name))) skipped.push(name);
        continue;
      }
      const st = lstatSync(path.join(home, r));
      if (st.isSymbolicLink()) skipped.push(`link: ${r}`.slice(0, 200));
      else if (st.isDirectory()) go(r);
      else if (st.isFile()) files.push(r);
      else skipped.push(`special: ${r}`.slice(0, 200));
    }
  };
  go("");
  return { files, skipped: skipped.slice(0, MAX_SKIPPED) };
}

function copyPrivate(from: string, to: string, mode: number): void {
  mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
  copyFileSync(from, to);
  if (process.platform !== "win32") chmodSync(to, mode & 0o777);
}

async function containerState(d: BackupDeps, c: string): Promise<"running" | "stopped" | "missing"> {
  const r = await d.docker({ args: ["inspect", "-f", "{{.State.Running}}", c] });
  if (r.code !== 0) return "missing";
  return r.stdout.trim() === "true" ? "running" : "stopped";
}

async function waitReady(d: BackupDeps, c: string): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    if ((await d.docker({ args: ["exec", c, "pg_isready", "-U", "postgres"] })).code === 0) return true;
    await d.sleep(1000);
  }
  return false;
}

export interface BackupOptions {
  home: string;
  out: string;
  container: string;
  json: boolean;
  /** false: files only (--no-db) */
  db: boolean;
}

export async function backupCommand(io: Io, o: BackupOptions, d: BackupDeps): Promise<number> {
  const home = path.resolve(io.cwd, o.home);
  const out = path.resolve(io.cwd, o.out);
  if (!existsSync(home) || !lstatSync(home).isDirectory()) {
    io.stderr(`MANDAT_HOME not found: ${home}\n`);
    return 3;
  }
  if (inside(out, home)) {
    io.stderr("the backup folder must be outside MANDAT_HOME\n");
    return 2;
  }
  if (existsSync(out) && readdirSync(out).length > 0) {
    io.stderr(`the backup folder is not empty: ${out}\n`);
    return 2;
  }
  if (o.db && (await d.docker({ args: ["info"] })).code !== 0) {
    io.stderr("Docker is not running, so the database cannot be copied. Start Docker Desktop, or pass --no-db to copy the files only.\n");
    return 3;
  }
  if (await d.harnessRunning()) {
    io.stderr("note: the harness is running. The database copy is consistent; files of a run written right now may be partial. Quit Harnova (or stop `pnpm local`) for a quiet copy.\n");
  }
  mkdirSync(out, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") chmodSync(out, 0o700);
  const hb = path.join(out, "home");
  mkdirSync(hb, { mode: 0o700 });

  // 1. the ledger first, as whole lines
  const led = ledgerSnapshot(path.join(home, LEDGER));
  const files: BackupFile[] = [];
  if (existsSync(path.join(home, LEDGER))) {
    writeFileSync(path.join(hb, LEDGER), led.text, { mode: 0o600 });
    files.push({ path: LEDGER, bytes: Buffer.byteLength(led.text), sha256: createHash("sha256").update(led.text).digest("hex"), mode: 0o600 });
  }
  if (!led.ok) io.stderr("warning: the ledger chain does not verify (mandat verify-log); it is copied as it is\n");

  // 2. the rest of MANDAT_HOME, byte for byte
  const w = walk(home);
  for (const rel of w.files) {
    const from = path.join(home, ...rel.split("/"));
    const mode = lstatSync(from).mode & 0o7777;
    const to = path.join(hb, ...rel.split("/"));
    copyPrivate(from, to, mode);
    files.push({ path: rel, bytes: lstatSync(to).size, sha256: sha256File(to), mode: mode & 0o777 });
  }

  // 3. the database: pg_dump inside the container (one transaction = a consistent snapshot)
  let db: BackupManifest["db"] = null;
  if (o.db) {
    const st = await containerState(d, o.container);
    if (st === "missing") io.stderr(`note: no database container (${o.container}) yet — a files-only backup\n`);
    else {
      if (st === "stopped") {
        await d.docker({ args: ["start", o.container] });
        if (!(await waitReady(d, o.container))) {
          io.stderr("the database container did not get ready\n");
          rmSync(out, { recursive: true, force: true });
          return 3;
        }
      }
      try {
        const image = (await d.docker({ args: ["inspect", "-f", "{{.Config.Image}}", o.container] })).stdout.trim() || LOCAL_DB.image;
        const dump = path.join(out, "db.dump");
        const roles = path.join(out, "roles.sql");
        const a = await d.docker({ args: ["exec", o.container, "pg_dumpall", "-U", "postgres", "--roles-only", "--no-role-passwords"], stdoutFile: roles });
        const b = a.code === 0 ? await d.docker({ args: ["exec", o.container, "pg_dump", "-U", "postgres", "-d", "postgres", "-Fc"], stdoutFile: dump }) : a;
        if (b.code !== 0) {
          io.stderr(`the database dump failed: ${tail(b.stderr)}\n`);
          rmSync(out, { recursive: true, force: true });
          return 1;
        }
        for (const f of [dump, roles]) if (process.platform !== "win32") chmodSync(f, 0o600);
        db = { file: "db.dump", roles_file: "roles.sql", sha256: sha256File(dump), roles_sha256: sha256File(roles), bytes: lstatSync(dump).size, image };
      } finally {
        if (st === "stopped") await d.docker({ args: ["stop", o.container] });
      }
    }
  }

  const manifest = BackupManifest.parse({
    format: BACKUP_FORMAT,
    created_at: d.now().toISOString(),
    db,
    home: { files, skipped: w.skipped },
    ledger: { lines: led.lines, last_hash: led.lastHash },
  });
  writeFileSync(path.join(out, BACKUP_MANIFEST_FILE), JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600 });
  const bytes = files.reduce((n, f) => n + f.bytes, 0) + (db?.bytes ?? 0);
  if (o.json) printJson(io, { ok: true, out, files: files.length, bytes, db: db !== null, ledger_lines: led.lines, skipped: w.skipped });
  else {
    io.stdout(`backup ${out}\n`);
    io.stdout(`  ${files.length} files from MANDAT_HOME (${Math.ceil(bytes / 1024)} KiB in all); not copied: ${w.skipped.join(", ") || "nothing"}\n`);
    io.stdout(`  database: ${db ? `db.dump (${db.image})` : "not included"}\n`);
    io.stdout(`  ledger: ${led.lines} lines${led.lastHash ? `, last ${shortHash(led.lastHash)}` : ""}\n`);
    io.stdout("  keys are copied sealed; the plain KEK file is never copied. Keep this folder private.\n");
  }
  return 0;
}

export interface RestoreOptions {
  from: string;
  home: string;
  container: string;
  dbPort: number;
  force: boolean;
  json: boolean;
}

export async function restoreCommand(io: Io, o: RestoreOptions, d: BackupDeps): Promise<number> {
  const from = path.resolve(io.cwd, o.from);
  const home = path.resolve(io.cwd, o.home);
  // 1. the manifest parses and every hash matches — before anything is touched
  let m: BackupManifest;
  try {
    const p = BackupManifest.safeParse(JSON.parse(readFileSync(path.join(from, BACKUP_MANIFEST_FILE), "utf8")));
    if (!p.success) {
      io.stderr(`not a Harnova backup (manifest.json does not parse): ${p.error.issues[0]?.message ?? ""}\n`);
      return 2;
    }
    m = p.data;
  } catch {
    io.stderr(`not a Harnova backup (no readable manifest.json): ${from}\n`);
    return 2;
  }
  const hb = path.join(from, "home");
  const bad: string[] = [];
  for (const f of m.home.files) {
    const file = path.join(hb, ...f.path.split("/"));
    if (!inside(file, hb) || !existsSync(file) || sha256File(file) !== f.sha256) bad.push(f.path);
  }
  if (m.db) {
    if (!existsSync(path.join(from, m.db.file)) || sha256File(path.join(from, m.db.file)) !== m.db.sha256) bad.push(m.db.file);
    if (!existsSync(path.join(from, m.db.roles_file)) || sha256File(path.join(from, m.db.roles_file)) !== m.db.roles_sha256) bad.push(m.db.roles_file);
  }
  if (bad.length > 0) {
    io.stderr(`the backup does not match its manifest (changed or missing): ${bad.slice(0, 10).join(", ")}${bad.length > 10 ? ` and ${bad.length - 10} more` : ""}. Nothing was restored.\n`);
    return 1;
  }
  if (await d.harnessRunning()) {
    io.stderr(`the harness is running (something answers on 127.0.0.1:${WEB_PORT}). Quit Harnova (or stop \`pnpm local\`) and run restore again.\n`);
    return 3;
  }
  const homeBusy = existsSync(home) && readdirSync(home).length > 0;
  if (homeBusy && !o.force) {
    io.stderr(`MANDAT_HOME is not empty: ${home}. Pass --force to move it aside (it is kept, never deleted) and restore.\n`);
    return 2;
  }
  if (m.db && (await d.docker({ args: ["info"] })).code !== 0) {
    io.stderr("Docker is not running, so the database cannot be restored. Start Docker Desktop and run restore again.\n");
    return 3;
  }

  // 2. the current profile is moved aside, with a dump of the current database
  let aside: string | null = null;
  const st = m.db ? await containerState(d, o.container) : "missing";
  if (homeBusy) {
    aside = `${home}.before-restore-${stamp(d.now())}`;
    renameSync(home, aside);
    if (st !== "missing") {
      if (st === "stopped") await d.docker({ args: ["start", o.container] });
      if (await waitReady(d, o.container)) await d.docker({ args: ["exec", o.container, "pg_dump", "-U", "postgres", "-d", "postgres", "-Fc"], stdoutFile: path.join(aside, "db-before-restore.dump") });
    }
  }

  // 3. the files, with their modes
  mkdirSync(home, { recursive: true, mode: 0o700 });
  for (const f of m.home.files) copyPrivate(path.join(hb, ...f.path.split("/")), path.join(home, ...f.path.split("/")), f.mode);
  // the plain KEK is never in a backup; on the same machine the one moved aside opens the restored sealed keys
  if (aside && existsSync(path.join(aside, PLAIN_KEK)) && !existsSync(path.join(home, PLAIN_KEK))) copyPrivate(path.join(aside, PLAIN_KEK), path.join(home, PLAIN_KEK), 0o600);

  // 4. the database: roles (existing ones stay), a fresh postgres database, pg_restore
  let dbOk = true;
  if (m.db) {
    if (st === "missing" && o.container !== LOCAL_DB.container) {
      io.stderr(`the database container ${o.container} does not exist; only ${LOCAL_DB.container} is created here\n`);
      return 1;
    }
    if (st === "missing") {
      const r = await d.docker({ args: dbRunArgs(o.dbPort) });
      if (r.code !== 0) {
        io.stderr(`the database container could not be created: ${tail(r.stderr)}\n`);
        return 1;
      }
    } else if (st === "stopped" && !aside) await d.docker({ args: ["start", o.container] });
    if (!(await waitReady(d, o.container))) {
      io.stderr("the database container did not get ready\n");
      return 1;
    }
    const c = o.container;
    await d.docker({ args: ["exec", "-i", c, "psql", "-U", "postgres", "-d", "postgres", "-q", "-v", "ON_ERROR_STOP=0"], stdinFile: path.join(from, m.db.roles_file) });
    const steps: DockerCall[] = [
      { args: ["exec", c, "dropdb", "-U", "postgres", "--maintenance-db=template1", "--force", "--if-exists", "postgres"] },
      { args: ["exec", c, "createdb", "-U", "postgres", "--maintenance-db=template1", "postgres"] },
      { args: ["exec", "-i", c, "pg_restore", "-U", "postgres", "-d", "postgres", "--exit-on-error"], stdinFile: path.join(from, m.db.file) },
    ];
    for (const s of steps) {
      const r = await d.docker(s);
      if (r.code !== 0) {
        io.stderr(`${s.args[s.args.indexOf(c) + 1] ?? "database"} failed: ${tail(r.stderr)}\n`);
        dbOk = false;
        break;
      }
    }
  }

  // 5. verify-log: the file ledger and every org's ledger in the database
  const led = ledgerSnapshot(path.join(home, LEDGER));
  const lines = existsSync(path.join(home, LEDGER)) ? readFileSync(path.join(home, LEDGER), "utf8").split("\n") : [];
  const fileCheck = verifyLedger(lines, { org: "o_local" });
  const online = m.db && dbOk ? await d.onlineLedgers(o.dbPort).catch((): OnlineLedgerCheck[] => [{ org: "?", ok: false, count: 0, detail: "the database ledger could not be read" }]) : [];
  const allOk = dbOk && fileCheck.ok && online.every((x) => x.ok);
  if (o.json) printJson(io, { ok: allOk, home, aside, files: m.home.files.length, db: m.db !== null && dbOk, ledger: { ok: fileCheck.ok, lines: led.lines }, online });
  else {
    io.stdout(`restored ${m.home.files.length} files into ${home}${m.db ? (dbOk ? " and the database" : " (the database FAILED)") : ""}\n`);
    if (aside) io.stdout(`the previous MANDAT_HOME is kept at ${aside}${st !== "missing" ? " (with db-before-restore.dump)" : ""}\n`);
    io.stdout(fileCheck.ok ? (fileCheck.count === 0 ? "ledger: OK: empty ledger\n" : `ledger: OK: chain intact (seq 1..${fileCheck.count}, last ${shortHash(fileCheck.lastHash)})\n`) : `ledger: TAMPERED at seq ${fileCheck.firstBadSeq ?? "?"} (${fileCheck.code})\n`);
    for (const x of online) io.stdout(x.ok ? `ledger db · org ${x.org}: OK (${x.count} rows)\n` : `ledger db · org ${x.org}: TAMPERED or broken — ${x.detail}\n`);
  }
  return allOk ? 0 : 1;
}

/** docker with stdout to a file and stdin from a file, without a shell; resolves once the file is flushed. */
function runDocker(c: DockerCall): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const p = spawn("docker", c.args, { stdio: [c.stdinFile ? "pipe" : "ignore", "pipe", "pipe"], shell: false });
    let stdout = "";
    let stderr = "";
    const file = c.stdoutFile ? createWriteStream(c.stdoutFile, { mode: 0o600 }) : null;
    const flushed = file ? new Promise<void>((r) => file.on("close", () => r())) : Promise.resolve();
    if (file) p.stdout?.pipe(file);
    else p.stdout?.setEncoding("utf8").on("data", (s: string) => void (stdout = (stdout + s).slice(-100_000)));
    p.stderr?.setEncoding("utf8").on("data", (s: string) => void (stderr = (stderr + s).slice(-20_000)));
    if (c.stdinFile && p.stdin) {
      p.stdin.on("error", () => undefined); // the command may exit before reading all of it; its exit code says why
      createReadStream(c.stdinFile).pipe(p.stdin);
    }
    p.on("error", () => (file?.destroy(), resolve({ code: 127, stdout, stderr: "docker not found" })));
    p.on("close", (code) => void flushed.then(() => resolve({ code: code ?? 1, stdout, stderr })));
  });
}

function portAnswers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createConnection({ host: "127.0.0.1", port });
    const done = (v: boolean) => (s.destroy(), resolve(v));
    s.setTimeout(500, () => done(false));
    s.on("connect", () => done(true));
    s.on("error", () => done(false));
  });
}

export function realBackupDeps(openDb: (url: string) => { query: <R>(sql: string, args?: unknown[]) => Promise<{ rows: R[] }>; end: () => Promise<void> }): BackupDeps {
  return {
    docker: runDocker,
    harnessRunning: () => portAnswers(WEB_PORT),
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    onlineLedgers: async (port) => {
      const db = openDb(localDbUrl(port));
      try {
        const has = (await db.query<{ t: string | null }>("select to_regclass('public.ledger')::text as t")).rows[0]?.t;
        if (!has) return [];
        const orgs = (await db.query<{ org: string }>("select distinct org_id::text as org from public.ledger order by 1")).rows;
        const out: OnlineLedgerCheck[] = [];
        for (const { org } of orgs) {
          const rows = await readLedgerOnline(db, org);
          const r = verifyOnlineRows(rows, org);
          out.push({ org, ok: r.ok, count: rows.length, detail: r.ok ? "" : `seq ${r.firstBadSeq ?? "?"} ${r.code}` });
        }
        return out;
      } finally {
        await db.end();
      }
    },
  };
}
