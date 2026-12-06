import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

// D-946, D-945: the online compose files keep running. Every long-lived service restarts by itself and has a
// healthcheck; one-shot services never restart; the worker gets a stop grace longer than its drain, so `docker stop`
// lets it finish or hand back its tasks; it names its host and its storage (D-941).
const root = path.resolve(import.meta.dirname, "..");
const { parse } = createRequire(path.join(root, "packages/contract/package.json"))("yaml") as { parse: (s: string) => unknown };
interface Svc { restart?: string; healthcheck?: { test?: string[] }; stop_grace_period?: string; environment?: Record<string, string>; depends_on?: Record<string, { condition: string }> }
const load = (f: string) => parse(readFileSync(path.join(root, "deploy", f), "utf8")) as { services: Record<string, Svc> };
const ONE_SHOT = new Set(["migrate", "proxy-init"]);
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
    });
  });
}

describe("the web answers its readiness probe (D-946)", () => {
  it("online: the web's healthcheck asks /api/readyz", () => {
    expect(load("docker-compose.online.yml").services.web?.healthcheck?.test?.join(" ")).toContain("/api/readyz");
  });
});
