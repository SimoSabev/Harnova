import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// D-950: deploy/worker/deploy.sh checks a new server before it changes anything — the env file is private and complete,
// the Docker daemon is rootless — and names the server from its hostname; a value from the env file is never printed.
const root = path.resolve(import.meta.dirname, "..");
const tmp = mkdtempSync(path.join(os.tmpdir(), "mandat-deploy-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const NAMES = ["MANDAT_DB_HOST", "MANDAT_DB_ADMIN_USER", "MANDAT_DB_ADMIN_PASSWORD", "MANDAT_WEB_DB_PASSWORD", "MANDAT_WORKER_DB_PASSWORD", "MANDAT_WORKER_DB_URL", "MANDAT_KEK", "MANDAT_SEARXNG_SECRET"];
const ONLINE = ["MANDAT_PG_PASSWORD", "MANDAT_WEB_DB_PASSWORD", "MANDAT_WORKER_DB_PASSWORD", "MANDAT_KEK", "BETTER_AUTH_SECRET", "MANDAT_DOMAIN", "MANDAT_RUNNER_JWT_SECRET", "MANDAT_SEARXNG_SECRET"];
const SECRET = "s3cret-value-never-printed";

/** A fake `docker` that answers `docker info` as a rootless daemon or not. */
function fakeDocker(rootless: boolean): string {
  const bin = mkdtempSync(path.join(tmp, "bin-"));
  const opts = rootless ? '["name=seccomp,profile=builtin","name=rootless","name=cgroupns"]' : '["name=seccomp,profile=builtin","name=cgroupns"]';
  writeFileSync(path.join(bin, "docker"), `#!/bin/sh\n[ "$1" = info ] && echo '${opts}' && exit 0\nexit 1\n`);
  chmodSync(path.join(bin, "docker"), 0o755);
  return bin;
}
function envFile(lines: string[], mode: number): string {
  const f = path.join(mkdtempSync(path.join(tmp, "env-")), "worker.env");
  writeFileSync(f, `${lines.join("\n")}\n`);
  chmodSync(f, mode);
  return f;
}
function check(env: string, rootless = true, extra: string[] = []): { code: number; out: string } {
  const r = spawnSync("sh", ["deploy/worker/deploy.sh", "--env", env, ...extra, "--check"], { cwd: root, encoding: "utf8", env: { PATH: `${fakeDocker(rootless)}:${process.env.PATH ?? ""}`, HOME: tmp } });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}
const full = NAMES.map((n) => `${n}=${SECRET}`);

describe("deploy/worker/deploy.sh --check (D-950)", () => {
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a complete private env file and a rootless daemon pass; the server is named by its hostname", () => {
    const r = check(envFile(full, 0o600));
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain(`storage ${os.hostname()}`);
    expect(r.out).not.toContain(SECRET);
  });
  it.skipIf(process.platform === "win32")("an env file others can read is refused", () => {
    const r = check(envFile(full, 0o644));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/mode 644; make it 600/);
  });
  it.skipIf(process.platform === "win32")("missing names are listed by name, values never shown", () => {
    const r = check(envFile(full.filter((l) => !l.startsWith("MANDAT_KEK=") && !l.startsWith("MANDAT_WORKER_DB_URL=")), 0o600));
    expect(r.code).toBe(1);
    expect(r.out).toContain("missing in");
    expect(r.out).toContain("MANDAT_WORKER_DB_URL");
    expect(r.out).toContain("MANDAT_KEK");
    expect(r.out).not.toContain(SECRET);
  });
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a Docker daemon that is not rootless is refused", () => {
    const r = check(envFile(full, 0o600), false);
    expect(r.code).toBe(1);
    expect(r.out).toContain("not rootless");
  });
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a storage id set in the env file wins over the hostname", () => {
    const r = check(envFile([...full, "MANDAT_STORAGE_ID=disk-a"], 0o600));
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain(`storage from`);
  });
});

// D-1040: one server (web, Postgres and the worker together) uses the same script with --stack online and its own names
describe("deploy/worker/deploy.sh --stack online --check (D-1040)", () => {
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("the one-server names pass; the Vercel names are not asked for", () => {
    const r = check(envFile(ONLINE.map((n) => `${n}=${SECRET}`), 0o600), true, ["--stack", "online"]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("stack online");
    expect(r.out).not.toContain(SECRET);
  });
  it.skipIf(process.platform === "win32")("a missing one-server name is listed; an unknown stack is refused", () => {
    expect(check(envFile(ONLINE.filter((n) => n !== "BETTER_AUTH_SECRET").map((n) => `${n}=${SECRET}`), 0o600), true, ["--stack", "online"]).out).toMatch(/missing in .*BETTER_AUTH_SECRET/);
    expect(check(envFile(full, 0o600), true, ["--stack", "mars"]).out).toContain("--stack must be vercel or online");
  });
});

// D-1042: the worker on the host gets only its own names from the operator's env file — its database login, the KEK,
// where things are on this host — never the database owner's password, the web's secrets or a provider's key
describe("deploy/worker/worker-env.sh (D-1042)", () => {
  const render = (lines: string[], env: Record<string, string> = {}): { code: number; out: string; file: string; text: string } => {
    const out = path.join(mkdtempSync(path.join(tmp, "wenv-")), "worker.env");
    const r = spawnSync("sh", ["deploy/worker/worker-env.sh", envFile(lines, 0o600), out], { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH ?? "", MANDAT_HOME: "/home/mandat/.mandat", ...env } });
    let text: string;
    try {
      text = readFileSync(out, "utf8");
    } catch {
      text = "";
    }
    return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}`, file: out, text };
  };
  it.skipIf(process.platform === "win32")("Vercel half: the worker's own URL; the owner's password, the web's and the providers' secrets stay out", () => {
    const r = render([...full, "MANDAT_WORKER_DB_URL=postgresql://mandat_worker.ref:pw@pooler:5432/postgres?sslmode=require", "ANTHROPIC_API_KEY=sk-ant-not-for-the-worker", "BETTER_AUTH_SECRET=web-only", "MANDAT_STORAGE_ID=disk-a"], { DOCKER_HOST: "unix:///run/user/1001/docker.sock" });
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toContain(SECRET);
    expect(r.text).toContain("MANDAT_DB_URL=postgresql://mandat_worker.ref:pw@pooler:5432/postgres?sslmode=require\n");
    expect(r.text).toContain("MANDAT_ORG_KEYS=1\n");
    expect(r.text).toContain("MANDAT_HOME=/home/mandat/.mandat\n");
    expect(r.text).toContain("DOCKER_HOST=unix:///run/user/1001/docker.sock\n");
    expect(r.text).toContain("MANDAT_WEBHOOK_HOST=127.0.0.1\n");
    expect(r.text).toContain("MANDAT_STORAGE_ID=disk-a\n");
    for (const n of ["MANDAT_DB_ADMIN_PASSWORD", "MANDAT_DB_ADMIN_USER", "MANDAT_WEB_DB_PASSWORD", "ANTHROPIC_API_KEY", "BETTER_AUTH_SECRET", "MANDAT_SEARXNG_SECRET", "MANDAT_RUNNER_JWT_SECRET"]) expect(r.text, n).not.toMatch(new RegExp(`^${n}=`, "m"));
    expect(r.text).not.toContain("sk-ant");
  });
  it.skipIf(process.platform === "win32")("one server: the URL to Postgres on loopback as mandat_worker; the file is mode 600", () => {
    const r = render([...ONLINE.map((n) => `${n}=${SECRET}`), "MANDAT_PG_PORT=54330", "MANDAT_RESEARCH_PORT=8781", "MANDAT_GATE_LLM_PROXY=harnova-try-llm-proxy", "MANDAT_HOSTED_SUBSCRIPTIONS=claude"]);
    expect(r.code, r.out).toBe(0);
    expect(r.text).toContain(`MANDAT_DB_URL=postgresql://mandat_worker:${SECRET}@127.0.0.1:54330/mandat\n`);
    expect(r.text).toContain("MANDAT_SEARXNG_URL=http://127.0.0.1:8781\n");
    expect(r.text).toContain("MANDAT_GATE_LLM_PROXY=harnova-try-llm-proxy\n");
    // D-1073: the hosted subscription sign-in is the operator's choice; the worker gets the same list as the web
    expect(r.text).toContain("MANDAT_HOSTED_SUBSCRIPTIONS=claude\n");
    expect(r.text).not.toMatch(/^MANDAT_PG_PASSWORD=/m);
    expect(statSync(r.file).mode & 0o777).toBe(0o600);
  });
  it.skipIf(process.platform === "win32")("no database login or no KEK: refused, nothing written", () => {
    const r = render(["MANDAT_KEK=x"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("neither MANDAT_WORKER_DB_URL nor MANDAT_WORKER_DB_PASSWORD");
    expect(r.text).toBe("");
    expect(render(["MANDAT_WORKER_DB_PASSWORD=x"]).out).toContain("no MANDAT_KEK");
  });
});

// D-1045: the local trial makes its env file with random values (never printed) and refuses to overwrite one
describe("deploy/online/try-local.sh init (D-1045)", () => {
  it.skipIf(process.platform === "win32")("random values for every name the compose files need, mode 600, printed nowhere", () => {
    const f = path.join(mkdtempSync(path.join(tmp, "try-")), "try.env");
    const r = spawnSync("sh", ["deploy/online/try-local.sh", "--env", f, "init", "--port", "3300"], { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: tmp } });
    expect(r.status, r.stderr).toBe(0);
    const text = readFileSync(f, "utf8");
    for (const n of ONLINE) expect(text, n).toMatch(new RegExp(`^${n}=.+$`, "m"));
    expect(text).toMatch(/^MANDAT_KEK=[0-9a-f]{64}$/m);
    expect(text).toContain("MANDAT_TRY_PORT=3300\n");
    for (const l of text.trim().split("\n")) expect(`${r.stdout}${r.stderr}`).not.toContain(l.split("=")[1] ?? "-");
    expect(statSync(f).mode & 0o777).toBe(0o600);
    const again = spawnSync("sh", ["deploy/online/try-local.sh", "--env", f, "init"], { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: tmp } });
    expect(again.status).toBe(1);
    expect(again.stderr).toContain("exists");
  });
});
