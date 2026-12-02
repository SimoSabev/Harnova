import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

// D-829: .github/workflows/desktop-build.yml failed in 0 s on every run ("workflow file issue") — the job's env used
// `runner.temp`, a context GitHub does not give to jobs.<id>.env; and the artifacts were looked for as Harness-*, while
// electron-builder names them Harnova-* since the rename. The workflow must parse and its paths must match the builder.
const root = path.resolve(import.meta.dirname, "..");
const { parse } = createRequire(path.join(root, "packages/contract/package.json"))("yaml") as { parse: (s: string) => unknown };

interface Step { uses?: string; run?: string; shell?: string; if?: string; with?: Record<string, string> }
interface Job { env?: Record<string, string>; steps: Step[] }
const wf = parse(readFileSync(path.join(root, ".github/workflows/desktop-build.yml"), "utf8")) as { jobs: Record<string, Job> };
const job = wf.jobs.build!;
const builder = readFileSync(path.join(root, "apps/desktop/electron-builder.config.mjs"), "utf8");

// https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#context-availability (3.12.2026):
// jobs.<job_id>.env may use github, needs, strategy, matrix, vars, secrets, inputs — not runner, env, steps, job
const JOB_ENV_CONTEXTS = new Set(["github", "needs", "strategy", "matrix", "vars", "secrets", "inputs"]);

describe("desktop-build.yml (D-829)", () => {
  it("the job's env uses only contexts GitHub allows there", () => {
    for (const [k, v] of Object.entries(job.env ?? {}))
      for (const m of String(v).matchAll(/\$\{\{\s*([a-z_]+)\./g)) expect(JOB_ENV_CONTEXTS.has(m[1]!), `${k}: ${m[1]}`).toBe(true);
  });
  it("the output folder is set (from the runner's temp) before the installers are built", () => {
    const set = job.steps.findIndex((s) => /MANDAT_DESKTOP_OUT=.*RUNNER_TEMP.*>>\s*"?\$GITHUB_ENV"?/.test(s.run ?? ""));
    const dist = job.steps.findIndex((s) => /run dist:/.test(s.run ?? ""));
    expect(set).toBeGreaterThanOrEqual(0);
    expect(job.steps[set]!.shell).toBe("bash");
    expect(set).toBeLessThan(dist);
  });
  it("D-829: the harness packages are built before the desktop app (its tsc needs @mandat/contract's types)", () => {
    const build = job.steps.findIndex((s) => (s.run ?? "").trim() === "pnpm build");
    const dist = job.steps.findIndex((s) => /run dist:/.test(s.run ?? ""));
    expect(build).toBeGreaterThanOrEqual(0);
    expect(build).toBeLessThan(dist);
  });
  it("the uploaded files are the names electron-builder writes", () => {
    const name = /artifactName:\s*"([A-Za-z]+)-\$\{version\}/.exec(builder)?.[1];
    expect(name).toBe("Harnova");
    const upload = job.steps.find((s) => s.uses?.startsWith("actions/upload-artifact@"));
    const paths = String(upload?.with?.path ?? "").split("\n").map((p) => p.trim()).filter(Boolean);
    expect(paths.length).toBe(4);
    for (const p of paths) expect(p.startsWith(`\${{ env.MANDAT_DESKTOP_OUT }}/release/${name}-`), p).toBe(true);
  });
});
