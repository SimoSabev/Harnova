import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { repoRoot } from "../testing.js";
import { openDb } from "./db.js";
import type { Db } from "./db.js";
import { startPostgres } from "./pg-container.test-helper.js";

// D-949: two servers deploy at the same moment (the VPS with the web and a second worker VPS each run `migrate`):
// deploy/online/migrate.sh applies every migration exactly once and both runs succeed (before, the slower one failed on
// the bookkeeping key and its worker never started).
const NAME = `mandat-pgmigrate-${process.pid}`;
let pg: { url: string; stop(): void };
let admin: Db;

function migrate(): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = spawn("docker", ["run", "--rm", "--network", `container:${NAME}`, "-e", "PGHOST=127.0.0.1", "-e", "PGUSER=postgres", "-e", "PGPASSWORD=postgres", "-e", "PGDATABASE=postgres",
      "-v", `${path.join(repoRoot, "supabase")}:/mandat/supabase:ro`, "-v", `${path.join(repoRoot, "deploy/online")}:/mandat/bin:ro`, "postgres:17.6-alpine", "sh", "/mandat/bin/migrate.sh"]);
    let out = "";
    p.stdout.on("data", (d: Buffer) => (out += d.toString()));
    p.stderr.on("data", (d: Buffer) => (out += d.toString()));
    p.on("close", (code) => resolve({ code: code ?? -1, out }));
  });
}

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
}, 180_000);
afterAll(async () => {
  await admin?.end().catch(() => undefined);
  pg?.stop();
});

describe("migrate.sh from two servers at once (D-949, docker)", () => {
  it("both succeed; the shim and each migration are applied once, by one of them", async () => {
    const [a, b] = await Promise.all([migrate(), migrate()]);
    expect(a.code, a.out).toBe(0);
    expect(b.code, b.out).toBe(0);
    const files = readdirSync(path.join(repoRoot, "supabase/migrations")).filter((f) => f.endsWith(".sql"));
    const applied = [...`${a.out}\n${b.out}`.matchAll(/^applied (\S+)$/gm)].map((m) => m[1]);
    expect(applied.sort()).toEqual(["shim", ...files].sort());
    const n = (await admin.query<{ n: number }>("select count(*)::int as n from mandat_local.migrations")).rows[0]?.n;
    expect(n).toBe(files.length + 1);
    // a third run later changes nothing
    const c = await migrate();
    expect(c.code, c.out).toBe(0);
    expect(c.out).not.toMatch(/^applied /m);
  });
});
