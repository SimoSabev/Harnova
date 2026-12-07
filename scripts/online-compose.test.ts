import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

// D-925: on the online server every profile pays with its own key. The proxy runs in org mode (the operator's key only
// with an explicit setting); the gates the worker starts meet it on mandat-upstream under the name they expect
// (mandat-llm-proxy); the worker reaches its admin port by that name. Only the proxy and the gates are on that network.
const root = path.resolve(import.meta.dirname, "..");
const { parse } = createRequire(path.join(root, "packages/contract/package.json"))("yaml") as { parse: (s: string) => unknown };
type Net = string[] | Record<string, { aliases?: string[] } | null>;
interface Svc { environment?: Record<string, string>; networks?: Net }
const c = parse(readFileSync(path.join(root, "deploy/docker-compose.online.yml"), "utf8")) as { services: Record<string, Svc>; networks: Record<string, { name?: string; internal?: boolean }> };
const nets = (s: Svc | undefined): string[] => (Array.isArray(s?.networks) ? s.networks : Object.keys(s?.networks ?? {}));
const aliases = (s: Svc | undefined, n: string): string[] => (Array.isArray(s?.networks) ? [] : (s?.networks?.[n]?.aliases ?? []));

interface Full extends Svc { ports?: string[]; user?: string; volumes?: string[]; image?: string; build?: unknown }
const svc = (n: string) => c.services[n] as Full | undefined;
const loopbackOnly = (ports: string[] | undefined) => (ports ?? []).every((p) => p.startsWith("127.0.0.1:"));

describe("deploy/docker-compose.online.yml (D-925, D-1040)", () => {
  const proxy = svc("llm-proxy");
  it("the proxy runs in org mode; the operator fallback is off unless the operator sets it", () => {
    expect(proxy?.environment?.MANDAT_PROXY_ORG_KEYS).toBe("1");
    expect(proxy?.environment?.MANDAT_PROXY_OPERATOR_FALLBACK).toBe("${MANDAT_PROXY_OPERATOR_FALLBACK:-0}");
  });
  it("D-1040: no worker container; the worker on the host reaches the proxy, research and Postgres on loopback only", () => {
    expect(c.services.worker).toBeUndefined();
    expect(c.services["proxy-init"]).toBeUndefined();
    expect(proxy?.ports).toEqual(["127.0.0.1:${MANDAT_PROXY_ADMIN_PORT:-8788}:8788", "127.0.0.1:${MANDAT_PROXY_INFERENCE_PORT:-8787}:8787"]);
    expect(svc("research")?.ports).toEqual(["127.0.0.1:${MANDAT_RESEARCH_PORT:-8780}:8080"]);
    expect(svc("postgres")?.ports).toEqual(["127.0.0.1:${MANDAT_PG_PORT:-5432}:5432"]);
    // Docker publishes nothing for a container that is only on internal networks
    expect(nets(svc("postgres")).some((n) => c.networks[n]?.internal !== true)).toBe(true);
    for (const [name, s] of Object.entries(c.services)) if (name !== "caddy") expect(loopbackOnly((s as Full).ports), name).toBe(true);
  });
  it("D-1040: the proxy's secret is the file in the worker's MANDAT_HOME, read as its owner (as `mandat proxy start`)", () => {
    expect(proxy?.volumes).toEqual(["${MANDAT_HOME:?set MANDAT_HOME (the worker's folder on the host)}/proxy:/var/lib/mandat-proxy"]);
    expect(proxy?.user).toMatch(/^\$\{MANDAT_INFRA_USER:\?/);
  });
  it("the gates meet the proxy on mandat-upstream under the name they ask for (another only by choice, D-1043); no other service is there", () => {
    const up = Object.entries(c.networks).find(([, n]) => n.name === "mandat-upstream")?.[0];
    expect(up).toBeDefined();
    expect(c.networks[up as string]?.internal).not.toBe(true); // the proxy's way to the providers
    expect(aliases(proxy, up as string)).toEqual(["${MANDAT_GATE_LLM_PROXY:-mandat-llm-proxy}"]);
    for (const [name, s] of Object.entries(c.services)) if (name !== "llm-proxy") expect(nets(s)).not.toContain(up);
  });
  it("D-1041: runner-api is the hosted port without tasks: role api, no Docker socket, no KEK, no proxy", () => {
    const r = svc("runner-api");
    expect(r?.environment?.MANDAT_WORKER_ROLE).toBe("api");
    expect(r?.environment?.MANDAT_HOSTED).toBe("1");
    expect(r?.volumes).toBeUndefined();
    expect(JSON.stringify(r)).not.toMatch(/docker\.sock|MANDAT_KEK|MANDAT_ORG_KEYS|DOCKER_HOST/);
    expect(nets(r).sort()).toEqual(["db", "edge"]);
    const caddy = readFileSync(path.join(root, "deploy/online/Caddyfile"), "utf8");
    expect(caddy.match(/reverse_proxy [^\n]+/g)).toEqual(["reverse_proxy runner-api:8790", "reverse_proxy runner-api:8790", "reverse_proxy web:3000"]);
  });
  it("D-926: the web signs in to Postgres as mandat_web, never as the superuser; migrate gives it its password", () => {
    expect(c.services.web?.environment?.MANDAT_DB_URL).toMatch(/^postgresql:\/\/mandat_web:\$\{MANDAT_WEB_DB_PASSWORD\}@postgres:5432\/mandat$/);
    expect(c.services.migrate?.environment?.MANDAT_WEB_DB_PASSWORD).toMatch(/^\$\{MANDAT_WEB_DB_PASSWORD:\?/);
    const sh = readFileSync(path.join(root, "deploy/online/migrate.sh"), "utf8");
    expect(sh).toContain("\\getenv pw MANDAT_WEB_DB_PASSWORD");
    expect(sh).toContain("alter role mandat_web login password :'pw'");
    expect(sh).not.toMatch(/-v\s+pw=/); // never on the command line
  });
  it("D-931: the worker signs in as mandat_worker, never as the superuser; no service but migrate (and the one-shot backup, D-948) holds the superuser's password", () => {
    expect(c.services["runner-api"]?.environment?.MANDAT_DB_URL).toMatch(/^postgresql:\/\/mandat_worker:\$\{MANDAT_WORKER_DB_PASSWORD\}@postgres:5432\/mandat$/);
    expect(c.services.migrate?.environment?.MANDAT_WORKER_DB_PASSWORD).toMatch(/^\$\{MANDAT_WORKER_DB_PASSWORD:\?/);
    const sh = readFileSync(path.join(root, "deploy/online/migrate.sh"), "utf8");
    expect(sh).toContain("\\getenv pw MANDAT_WORKER_DB_PASSWORD");
    expect(sh).toContain("alter role mandat_worker login password :'pw'");
    for (const [name, s] of Object.entries(c.services)) if (!["postgres", "migrate", "backup"].includes(name)) expect(JSON.stringify(s.environment ?? {}), name).not.toContain("MANDAT_PG_PASSWORD");
  });
  it("D-928: Caddy and the web trust the same proxies; by default none", () => {
    expect(c.services.caddy?.environment?.MANDAT_TRUSTED_PROXIES).toBe("${MANDAT_TRUSTED_PROXIES:-}");
    expect(c.services.web?.environment?.MANDAT_TRUSTED_PROXIES).toBe("${MANDAT_TRUSTED_PROXIES:-}");
    const caddy = readFileSync(path.join(root, "deploy/online/Caddyfile"), "utf8");
    expect(caddy).toMatch(/trusted_proxies static \{\$MANDAT_TRUSTED_PROXIES:127\.0\.0\.1\/32\}/);
    expect(caddy).toContain("trusted_proxies_strict");
    expect(caddy).not.toContain("private_ranges"); // the Docker networks are private too: trusting them would trust everyone
    expect(c.services.web?.networks).not.toContain("upstream");
  });
});


// D-932, D-935: the web keeps nothing on a disk of its own (a project is cloned by the worker), so it can run on Vercel.
// The other half — worker, proxy, search — runs on a VPS with Docker (deploy/docker-compose.worker.yml) against the
// hosted database (Supabase): no web, no Postgres, no Caddy, nothing published, and the migrations without the shim.
describe("the web without a disk; the VPS half for Vercel (D-932, D-935)", () => {
  it("the web mounts no shared folder any more", () => {
    expect(JSON.stringify(c.services.web ?? {})).not.toContain("mandat-home");
    expect(c.services.web?.environment?.MANDAT_HOME).toBeUndefined();
  });
  const w = parse(readFileSync(path.join(root, "deploy/docker-compose.worker.yml"), "utf8")) as { services: Record<string, Full> };
  it("proxy, search and migrate only (D-1040: the worker runs on the host); only loopback ports", () => {
    expect(Object.keys(w.services).sort()).toEqual(["backup", "llm-proxy", "migrate", "research"]);
    for (const [name, s] of Object.entries(w.services)) expect(loopbackOnly(s.ports), name).toBe(true);
  });
  it("migrate signs in as the hosted database's owner, without the shim; nothing else holds that password", () => {
    expect(w.services.migrate?.environment?.MANDAT_DB_SUPABASE).toBe("1");
    for (const n of ["llm-proxy", "research"]) expect(JSON.stringify(w.services[n] ?? {}), n).not.toContain("MANDAT_DB_ADMIN");
    const sh = readFileSync(path.join(root, "deploy/online/migrate.sh"), "utf8");
    expect(sh).toMatch(/MANDAT_DB_SUPABASE/);
  });
  it("the proxy and the gates as on the one-server stack: org mode, the operator's key only by choice, its secret in MANDAT_HOME", () => {
    const p = w.services["llm-proxy"];
    expect(p?.environment?.MANDAT_PROXY_ORG_KEYS).toBe("1");
    expect(p?.environment?.MANDAT_PROXY_OPERATOR_FALLBACK).toBe("${MANDAT_PROXY_OPERATOR_FALLBACK:-0}");
    expect(aliases(p, "upstream")).toEqual(["${MANDAT_GATE_LLM_PROXY:-mandat-llm-proxy}"]);
    expect(p?.volumes).toEqual(svc("llm-proxy")?.volumes);
    expect(p?.ports).toEqual(svc("llm-proxy")?.ports);
  });
  it("Vercel builds the web from the monorepo: its packages first, Node 24", () => {
    const v = JSON.parse(readFileSync(path.join(root, "apps/web/vercel.json"), "utf8")) as { framework?: string; installCommand?: string; buildCommand?: string };
    expect(v.framework).toBe("nextjs");
    expect(v.installCommand).toContain("--frozen-lockfile");
    expect(v.buildCommand).toContain("--filter @mandat/web... build"); // as docker/web/Dockerfile builds it
  });
});
