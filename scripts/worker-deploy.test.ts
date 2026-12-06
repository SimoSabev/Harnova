import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// D-950: deploy/worker/deploy.sh checks a new server before it changes anything — the env file is private and complete,
// the Docker daemon is rootless — and names the server from its hostname; a value from the env file is never printed.
const root = path.resolve(import.meta.dirname, "..");
const tmp = mkdtempSync(path.join(os.tmpdir(), "mandat-deploy-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const NAMES = ["MANDAT_DB_HOST", "MANDAT_DB_ADMIN_USER", "MANDAT_DB_ADMIN_PASSWORD", "MANDAT_WEB_DB_PASSWORD", "MANDAT_WORKER_DB_PASSWORD", "MANDAT_WORKER_DB_URL", "MANDAT_KEK", "MANDAT_RUNNER_JWT_SECRET", "MANDAT_SEARXNG_SECRET", "MANDAT_ROOTLESS_DOCKER_SOCK"];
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
function check(env: string, rootless = true): { code: number; out: string } {
  const r = spawnSync("sh", ["deploy/worker/deploy.sh", "--env", env, "--check"], { cwd: root, encoding: "utf8", env: { PATH: `${fakeDocker(rootless)}:${process.env.PATH ?? ""}`, HOME: tmp } });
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
