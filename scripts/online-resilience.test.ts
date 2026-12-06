import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

// D-946, D-945: the online compose files keep running. Every long-lived service restarts by itself and has a
// healthcheck; one-shot services never restart; the worker gets a stop grace longer than its drain, so `docker stop`
// lets it finish or hand back its tasks; it names its host and its storage (D-941).
const root = path.resolve(import.meta.dirname, "..");
const { parse } = createRequire(path.join(root, "packages/contract/package.json"))("yaml") as { parse: (s: string) => unknown };
interface Svc { profiles?: string[]; entrypoint?: string[]; restart?: string; healthcheck?: { test?: string[] }; stop_grace_period?: string; environment?: Record<string, string>; depends_on?: Record<string, { condition: string }> }
const load = (f: string) => parse(readFileSync(path.join(root, "deploy", f), "utf8")) as { services: Record<string, Svc> };
const ONE_SHOT = new Set(["migrate", "proxy-init", "backup"]);
const seconds = (v: string | undefined): number => {
  const m = /^(\d+)(s|m)$/.exec(v ?? "");
  return m ? Number(m[1]) * (m[2] === "m" ? 60 : 1) : 0;
};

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
    it("the worker drains on stop: a grace longer than MANDAT_DRAIN_SECONDS, its host and storage named", () => {
      const w = c.services.worker;
      const drain = Number(/:-(\d+)\}$/.exec(w?.environment?.MANDAT_DRAIN_SECONDS ?? "")?.[1] ?? NaN);
      expect(drain).toBeGreaterThan(0);
      expect(seconds(w?.stop_grace_period)).toBeGreaterThanOrEqual(drain + 20);
      expect(w?.environment?.MANDAT_STORAGE_ID).toMatch(/^\$\{MANDAT_STORAGE_ID/);
      expect(w?.environment?.MANDAT_WORKER_HOST).toMatch(/^\$\{MANDAT_WORKER_HOST/);
      expect(w?.depends_on?.["llm-proxy"]?.condition).toBe("service_healthy");
      // a storage that never changes with the container (a second worker server must name its own)
      expect(w?.environment?.MANDAT_STORAGE_ID).toMatch(file.includes("worker") ? /^\$\{MANDAT_STORAGE_ID:\?/ : /^\$\{MANDAT_STORAGE_ID:-[a-z]+\}$/);
    });
  });
}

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
