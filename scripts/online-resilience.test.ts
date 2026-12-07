import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

// D-946, D-945: the online compose files keep running. Every long-lived service restarts by itself and has a
// healthcheck; one-shot services never restart. The worker runs on the host (D-1040): its systemd unit stops it with
// SIGTERM and waits longer than its drain, so a stop lets it finish or hand back its tasks; it comes back by itself.
const root = path.resolve(import.meta.dirname, "..");
const { parse } = createRequire(path.join(root, "packages/contract/package.json"))("yaml") as { parse: (s: string) => unknown };
interface Svc { profiles?: string[]; entrypoint?: string[]; restart?: string; healthcheck?: { test?: string[] }; stop_grace_period?: string; environment?: Record<string, string>; depends_on?: Record<string, { condition: string }> }
const load = (f: string) => parse(readFileSync(path.join(root, "deploy", f), "utf8")) as { services: Record<string, Svc> };
const ONE_SHOT = new Set(["migrate", "backup"]);

for (const file of ["docker-compose.online.yml", "docker-compose.worker.yml"]) {
  describe(`deploy/${file} keeps running (D-945, D-946)`, () => {
    const c = load(file);
    it("long-lived services restart unless stopped and have a healthcheck; one-shot ones never restart", () => {
      for (const [name, s] of Object.entries(c.services)) {
        if (ONE_SHOT.has(name)) expect(s.restart, name).toBe("no");
        else {
          expect(s.restart, name).toBe("unless-stopped");
          expect(s.healthcheck?.test?.length, `${name} healthcheck`).toBeGreaterThan(0);
        }
      }
    });
  });
}

describe("the worker on the host drains on stop (D-945, D-1040)", () => {
  const unit = readFileSync(path.join(root, "deploy/worker/harnova-worker.service"), "utf8");
  const env = readFileSync(path.join(root, "deploy/worker/worker-env.sh"), "utf8");
  it("SIGTERM, and a stop timeout longer than the default MANDAT_DRAIN_SECONDS; it always comes back", () => {
    const drain = Number(/MANDAT_DRAIN_SECONDS \| grep \. \|\| echo (\d+)/.exec(env)?.[1] ?? NaN);
    expect(drain).toBe(300);
    expect(unit).toMatch(/^KillSignal=SIGTERM$/m);
    expect(Number(/^TimeoutStopSec=(\d+)$/m.exec(unit)?.[1] ?? 0)).toBeGreaterThanOrEqual(drain + 20);
    expect(unit).toMatch(/^Restart=always$/m);
    expect(unit).toMatch(/^EnvironmentFile=%h\/\.config\/harnova\/worker\.env$/m);
    expect(unit).toMatch(/^ExecStart=@NODE@ @REPO@\/packages\/cli\/dist\/main\.js worker$/m);
  });
});

describe("the web answers its readiness probe (D-946)", () => {
  it("online: the web's healthcheck asks /api/readyz", () => {
    expect(load("docker-compose.online.yml").services.web?.healthcheck?.test?.join(" ")).toContain("/api/readyz");
  });
});

describe("the database backup (D-948)", () => {
  it("both files have a backup service that `up` never starts, running deploy/online/backup.sh", () => {
    for (const f of ["docker-compose.online.yml", "docker-compose.worker.yml"]) {
      const b = load(f).services.backup;
      expect(b?.profiles, f).toEqual(["backup"]);
      expect(b?.entrypoint, f).toEqual(["sh", "/mandat/bin/backup.sh"]);
    }
  });
  it("restore.sh gives the roles the same memberships and settings as the migrations (a schema dump has none)", () => {
    const restore = readFileSync(path.join(root, "deploy/online/restore.sh"), "utf8");
    const dir = path.join(root, "supabase/migrations");
    const migrations = readdirSync(dir).map((f) => readFileSync(path.join(dir, f), "utf8")).join("\n");
    const lines = [...restore.matchAll(/-c "((?:grant|alter role) [^"]+;)"/g)].map((m) => m[1] ?? "");
    expect(lines.length).toBe(4);
    for (const l of lines) expect(migrations, l).toContain(l);
    // and the migrations make no other role membership or setting that restore.sh would miss (a grant ON an object is in the dump)
    const made = [...migrations.matchAll(/^(grant (?![^;]* on )[a-z_, ]+ to mandat_[a-z]+;|alter role mandat_[a-z]+ set [^;]+;)$/gm)].map((m) => m[1]);
    expect(new Set(made)).toEqual(new Set(lines));
  });
  it("the scripts never put a password on a command line and stop at the first error", () => {
    for (const f of ["backup.sh", "restore.sh"]) {
      const s = readFileSync(path.join(root, "deploy/online", f), "utf8");
      expect(s, f).toMatch(/^set -eu$/m);
      expect(s, f).not.toMatch(/PGPASSWORD=|--password|-W\b/);
    }
  });
});
