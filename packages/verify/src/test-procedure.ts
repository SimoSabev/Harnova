import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { LOCKFILE, installCommand, isBerryLock, lockAllowlist, parseReport, parseUiResult } from "@mandat/contract";
import type { PackageManager, ParsedReport, ReportFormat, ReportContext, UiRunResult } from "@mandat/contract";
import { packTree } from "@mandat/export";
import { dockerText, names } from "@mandat/sandbox";
import type { DockerRunner, Tree } from "@mandat/sandbox";
import { startRunGate } from "./gate.js";
import type { RunGate } from "./gate.js";
import { runSandbox, safeReadVolume } from "./sandbox-exec.js";
import type { SandboxCtx } from "./sandbox-exec.js";

export interface TestProcedureInput {
  docker: DockerRunner;
  runId: string;
  runDir: string;
  mandatHome: string;
  home: string;
  tree: "base" | "a" | "b";
  treeDir: string;
  testsCommand: string;
  testsEnv: Record<string, string>;
  images: { sandbox: string; gate: string };
  timeoutMs: number;
  /** infra settings (D-034, D-150, D-152) */
  infraUser?: string;
  extraCa?: string | undefined;
  ipv6Sysctl?: boolean;
  startGate?: typeof startRunGate;
  /** D-300: after the tests, each mutant (one changed file) runs the same tests on the same installed volume, then is undone */
  mutants?: { path: string; mutated: Buffer; original: Buffer }[];
  /** D-301: npm (default), pnpm or yarn v1 — the lockfile and the install command */
  packageManager?: PackageManager;
  /** D-686: "none" = a Python/Go/Rust project without dependencies: no lockfile, no gate, no install container */
  install?: "none";
  /** D-680: what the test command writes to $MANDAT_REPORT (default vitest-json) */
  reportFormat?: ReportFormat;
  mutantTimeoutMs?: number;
  /** v5 E9б (D8): the project's lint and typecheck on the same installed volume with no network; V2.1 (D-984): right
   *  after the tests and before any mutant, so a red check can spare the mutants */
  checks?: { name: "lint" | "typecheck"; command: string }[];
  /** V2.1 (D-984, AC-В2): the expensive step only on green — asked once the tests and checks are back; false → no mutant runs */
  mutantsWhen?: (o: { exit: number | null; timedOut: boolean; report: ParsedReport; checks: CheckResult[] | undefined }) => boolean;
  /** v5 E9б (D12, D-364): tree B's dev server and a browser on the run's own internal network; last, after everything else */
  ui?: { image: string; devCommand: string; routes: string[]; baseShots?: Record<string, Buffer> };
}
export interface UiResult extends UiRunResult { shots: Record<string, Buffer> }
/** V2.1 (D-985): `output` = the start of what the check printed (stdout then stderr), for the agent's note; bounded */
export interface CheckResult { name: "lint" | "typecheck"; exit: number | null; output?: string }
/** V2.0 (D-980): how long each stage of one tree took */
export type StageKey = "install" | "tests" | "checks" | "mutants" | "ui";
export interface MutantResult { exit: number | null; timedOut: boolean; report: ParsedReport }
export type TestProcedureResult =
  | { ok: true; exit: number | null; timedOut: boolean; raw: string | null; report: ParsedReport; mutants?: (MutantResult | null)[]; checks?: CheckResult[]; ui?: UiResult | null; mutantsSkipped?: true; stages_ms?: Partial<Record<StageKey, number>> }
  | { ok: false; code: "E_LOCKFILE_BASE" | "E_GATE_START" | "E_GATE_POLICY" | "E_INSTALL_BASE" | "E_INSTALL_TREE" };

export const REPORT_LIMIT = 20971521;
/** V2.1 (D-985): what a check's output may keep (the note takes at most 20 lines of it) */
export const CHECK_OUTPUT_LIMIT = 8192;
export const UI_PORT = 4173;
const SHOT_LIMIT = 5 * 1024 * 1024;

/**
 * D12 (D-364): an internal network of this run only (no egress, nothing published); the app container runs the profile's
 * dev command on tree B's installed volume; the browser container gets its own out volume (the app cannot write the
 * result it is judged by), visits the routes and writes result.json + screenshots. Any failure → null (D12: not run).
 */
async function runUiCheck(ctx: SandboxCtx, i: TestProcedureInput & { ui: NonNullable<TestProcedureInput["ui"]> }, vol: string): Promise<UiResult | null> {
  const net = names.uiNet(i.runId);
  const app = names.uiApp(i.runId);
  const out = `mandat-uiout-${i.runId}`;
  try {
    if ((await dockerText(i.docker, ["network", "create", "--internal", "--label", `mandat.run=${i.runId}`, net])).exitCode !== 0) return null;
    await dockerText(i.docker, ["volume", "create", "--label", `mandat.run=${i.runId}`, out]);
    const started = await runSandbox(ctx, {
      role: "ui-app", volume: vol, network: net, detach: true, name: app, env: { phase: "none", extraPublic: { PORT: String(UI_PORT), HOST: "0.0.0.0", ...i.testsEnv } },
      cmd: ["/bin/sh", "-c", i.ui.devCommand], timeoutMs: 60_000,
    });
    if (started.exitCode !== 0) return null;
    // the base screenshots (route-N.png) for the visual diff, in the browser's own volume
    const base = Object.entries(i.ui.baseShots ?? {}).filter(([n]) => /^route-[0-4]\.png$/.test(n));
    if (base.length > 0) {
      const dir = mkdtempSync(path.join(path.dirname(i.treeDir), "uibase-"));
      try {
        for (const [n, b] of base) writeFileSync(path.join(dir, n), b);
        const chunks: Buffer[] = [];
        for await (const c of packTree(dir)) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as string));
        await runSandbox(ctx, { role: "seed", user: "0:0", volume: out, network: "none", env: { phase: "none" }, cmd: ["sh", "-c", "mkdir -p /m/in/base && tar -x -C /m/in/base && chmod -R a+rX /m/in/base"], stdin: Readable.from([Buffer.concat(chunks)]), timeoutMs: 60_000 });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    const browse = await runSandbox({ ...ctx, image: i.ui.image }, {
      role: "ui", volume: out, network: net, env: { phase: "none", extraPublic: { MANDAT_UI_URL: `http://${app}:${UI_PORT}`, MANDAT_UI_ROUTES: JSON.stringify(i.ui.routes) } },
      cmd: ["node", "/opt/mandat/ui/ui-run.mjs"], timeoutMs: 180_000,
    });
    if (browse.timedOut) return null;
    const result = parseUiResult((await safeReadVolume(ctx, { volume: out, file: "/m/out/ui/result.json", limit: 1024 * 1024, role: "test" }))?.toString("utf8") ?? null);
    if (result === null) return null;
    const shots: Record<string, Buffer> = {};
    for (const r of result.routes) {
      if (r.screenshot === null) continue;
      const b = await safeReadVolume(ctx, { volume: out, file: `/m/out/ui/${r.screenshot}`, limit: SHOT_LIMIT, role: "test" });
      if (b !== null && b.length > 0) shots[r.screenshot] = b;
    }
    return { ...result, shots };
  } finally {
    await dockerText(i.docker, ["rm", "-f", app], 60_000);
    await dockerText(i.docker, ["network", "rm", net], 60_000);
    await dockerText(i.docker, ["volume", "rm", "-f", out], 60_000);
  }
}

/** D-680: the module path of the tree's go.mod (read on the host, never executed); none → full import paths */
export function goModuleOf(treeDir: string): { goModule?: string } {
  const f = path.join(treeDir, "go.mod");
  if (!existsSync(f) || !lstatSync(f).isFile()) return {}; // a symlink is never followed on the host
  const m = /^module\s+("?)([^\s"]+)\1\s*$/m.exec(readFileSync(f, "utf8").slice(0, 64 * 1024));
  return m?.[2] ? { goModule: m[2] } : {};
}

/** 7.8(4): own volume, own gate (install phase, lockfile allowlist), install, then tests with --network none. */
export async function runTestProcedure(i: TestProcedureInput): Promise<TestProcedureResult> {
  const tree = i.tree as Tree;
  const vol = names.vol(i.runId, tree);
  const ctx = { docker: i.docker, runId: i.runId, runDir: i.runDir, mandatHome: i.mandatHome, home: i.home, image: i.images.sandbox, ipv6Sysctl: i.ipv6Sysctl ?? true };
  const installCode = i.tree === "base" ? "E_INSTALL_BASE" : "E_INSTALL_TREE";
  const pm = i.packageManager ?? "npm";
  const noInstall = i.install === "none";
  const lockFile = path.join(i.treeDir, LOCKFILE[pm]);
  const lockText = !noInstall && existsSync(lockFile) ? readFileSync(lockFile, "utf8") : null;
  const allow = noInstall ? { ok: true as const, routes: [] } : lockAllowlist(pm, lockText);
  if (!allow.ok) return { ok: false, code: i.tree === "base" ? "E_LOCKFILE_BASE" : "E_INSTALL_TREE" };
  // D-680: the report is parsed on the host by the runner's adapter; go test ids are package paths relative to the module
  const format = i.reportFormat ?? "vitest-json";
  const rctx: ReportContext = { workRoot: "/m/work", ...(format === "go-test-json" ? goModuleOf(i.treeDir) : {}) };
  const parse = (raw: string | null): ParsedReport => parseReport(format, raw, rctx);
  let gate: RunGate | undefined;
  const stages: Partial<Record<StageKey, number>> = {};
  const timed = async <T>(k: StageKey, f: () => Promise<T>): Promise<T> => {
    const t0 = Date.now();
    try {
      return await f();
    } finally {
      stages[k] = (stages[k] ?? 0) + (Date.now() - t0);
    }
  };
  try {
    await dockerText(i.docker, ["volume", "create", "--label", `mandat.run=${i.runId}`, vol]);
    const seed = await runSandbox(ctx, { role: "seed", volume: vol, network: "none", env: { phase: "none" }, cmd: ["tar", "-x", "-C", "/m/work"], stdin: packTree(i.treeDir), timeoutMs: 120_000 });
    if (seed.exitCode !== 0) return { ok: false, code: installCode };
    // D-686: a language project without dependencies has nothing to fetch: no gate, no install container
    if (!noInstall) {
      try {
        gate = await (i.startGate ?? startRunGate)(
          { docker: i.docker, runId: i.runId, runDir: i.runDir, mandatHome: i.mandatHome, home: i.home, tree, gateImage: i.images.gate, user: i.infraUser ?? "1000:1000", extraCa: i.extraCa },
          { phase: "install", routes: allow.routes },
        );
      } catch (e) {
        return { ok: false, code: (e as { code?: string }).code === "E_GATE_POLICY" ? "E_GATE_POLICY" : "E_GATE_START" };
      }
      const g = gate;
      const inst = await timed("install", () => runSandbox(ctx, { role: "install", volume: vol, network: g.net, tree, env: { phase: "install" }, cmd: installCommand(pm, isBerryLock(lockText)), timeoutMs: 300_000 }));
      await gate.stop();
      gate = undefined;
      if (inst.exitCode !== 0 || inst.timedOut) return { ok: false, code: installCode };
    }
    const t = await timed("tests", () => runSandbox(ctx, { role: "test", volume: vol, network: "none", env: { phase: "test", testsEnv: i.testsEnv }, cmd: ["/bin/sh", "-c", i.testsCommand], timeoutMs: i.timeoutMs }));
    const raw = (await safeReadVolume(ctx, { volume: vol, file: "/m/out/report.json", limit: REPORT_LIMIT, role: "test" }))?.toString("utf8") ?? null;
    const report = parse(raw);
    // D8 / V2.1 (D-984): right after the tests, before any mutant (a red check spares them); exit null = timed out.
    // The tests ran first, so a check that writes files cannot change their result; a mutant run sees only its own file.
    const runChecks = async (): Promise<CheckResult[] | undefined> => {
      if (!i.checks || i.checks.length === 0) return undefined;
      const out: CheckResult[] = [];
      for (const c of i.checks) {
        const chunks: Buffer[] = [];
        let size = 0;
        const keep = (b: Buffer) => {
          if (size >= CHECK_OUTPUT_LIMIT) return;
          chunks.push(b.subarray(0, CHECK_OUTPUT_LIMIT - size));
          size += Math.min(b.length, CHECK_OUTPUT_LIMIT - size);
        };
        const r = await runSandbox(ctx, { role: "test", volume: vol, network: "none", env: { phase: "test", testsEnv: i.testsEnv }, cmd: ["/bin/sh", "-c", c.command], timeoutMs: i.timeoutMs, onStdout: keep, onStderr: keep });
        const output = Buffer.concat(chunks).toString("utf8");
        out.push({ name: c.name, exit: r.timedOut ? null : r.exitCode, ...(output.length > 0 ? { output } : {}) });
      }
      return out;
    };
    const checks = await timed("checks", runChecks);
    const runUi = async (): Promise<{ ui?: UiResult | null }> => (i.ui ? { ui: await timed("ui", () => runUiCheck(ctx, { ...i, ui: i.ui as NonNullable<TestProcedureInput["ui"]> }, vol)) } : {});
    const exit = t.timedOut ? null : t.exitCode;
    const head = { ok: true as const, exit, timedOut: t.timedOut, raw, report, ...(checks ? { checks } : {}) };
    if (!i.mutants || i.mutants.length === 0) {
      const ui = await runUi();
      return { ...head, ...ui, stages_ms: stages };
    }
    if (i.mutantsWhen && !i.mutantsWhen({ exit, timedOut: t.timedOut, report, checks })) {
      const ui = await runUi();
      return { ...head, mutantsSkipped: true, ...ui, stages_ms: stages };
    }
    const mutants: (MutantResult | null)[] = [];
    const scratch = mkdtempSync(path.join(path.dirname(i.treeDir), "mutant-"));
    const put = async (rel: string, content: Buffer): Promise<boolean> => {
      const dir = mkdtempSync(path.join(scratch, "f-"));
      try {
        mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        writeFileSync(path.join(dir, rel), content);
        // the whole (one-file) tar is read before the scratch dir goes away, whatever the container does with stdin
        const chunks: Buffer[] = [];
        for await (const c of packTree(dir)) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as string));
        const r = await runSandbox(ctx, { role: "seed", volume: vol, network: "none", env: { phase: "none" }, cmd: ["tar", "-x", "-C", "/m/work"], stdin: Readable.from([Buffer.concat(chunks)]), timeoutMs: 60_000 });
        return r.exitCode === 0;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };
    const mutantStart = Date.now();
    try {
      for (const m of i.mutants) {
        if (!(await put(m.path, m.mutated))) {
          mutants.push(null);
          continue;
        }
        // the old report must not stand in for a mutant run that never wrote one
        const mt = await runSandbox(ctx, { role: "test", volume: vol, network: "none", env: { phase: "test", testsEnv: i.testsEnv }, cmd: ["/bin/sh", "-c", `rm -f /m/out/report.json; ${i.testsCommand}`], timeoutMs: i.mutantTimeoutMs ?? i.timeoutMs });
        const mraw = (await safeReadVolume(ctx, { volume: vol, file: "/m/out/report.json", limit: REPORT_LIMIT, role: "test" }))?.toString("utf8") ?? null;
        mutants.push({ exit: mt.timedOut ? null : mt.exitCode, timedOut: mt.timedOut, report: parse(mraw) });
        if (!(await put(m.path, m.original))) break;
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
      stages.mutants = Date.now() - mutantStart;
    }
    while (mutants.length < i.mutants.length) mutants.push(null);
    const ui = await runUi();
    return { ...head, mutants, ...ui, stages_ms: stages };
  } finally {
    await gate?.stop();
    await dockerText(i.docker, ["volume", "rm", "-f", vol], 60_000);
  }
}
