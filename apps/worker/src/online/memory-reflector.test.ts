import { beforeAll, describe, expect, it, vi } from "vitest";
import type { MemoryAblation, ReflectorInput } from "@mandat/contract";
import { REFLECTOR_SCENARIO, loadMemory, saveAblation } from "@mandat/memory";
import { DEMO_ORG_ID, DEMO_OWNER_ID, DEMO_REPO_ID, seedMinimal } from "./seed.js";
import { pgliteDb } from "./pglite-db.test-helper.js";
import { reflectAfterVerdict } from "./memory.js";

// ML5 (docs/prd/memory-loop.md 3.2 Д, AC-5.1…5.4): after the verdict a model reflector may add lessons — only when the
// project's bench report shows it better than the templates, only from the harness's data, only as deltas code checks.
let db: Awaited<ReturnType<typeof pgliteDb>>;
beforeAll(async () => {
  db = await pgliteDb();
  await seedMinimal(db, { remoteUrl: "https://example.invalid/shop.git" });
}, 60_000);

const verdict = { task_id: "t_refl_w", attempt: 1, result: "FAILED" as const, base_sha: "0".repeat(40), usage: { usd: 0.1 },
  evidence: [{ detector: "D3.protected", status: "fail", signature: "D3:protected:.github/workflows/ci.yml" }] };
const base = { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID, remote: "https://example.invalid/shop.git", taskType: "bugfix", verdict, verdictHash: `sha256:${"c".repeat(64)}`, notes: "MEMORY: the CI file is off limits", diff: { files: 1, added: 4, removed: 0 } };
const arm = { rounds: 1, usd: 0.2, verified: true, false_verified: false, ms: 10 };
const report = (better: boolean): MemoryAblation => ({ scenario: REFLECTOR_SCENARIO, with: arm, without: { ...arm, rounds: better ? 2 : 1 }, better, why: [] });
const lesson = { deltas: [{ op: "ADD", kind: "pitfall", text: "Changes to the CI workflow are refused here; leave the workflow files alone.", evidence: ["e0"] }] };

describe("рефлекторът след присъдата (ML5)", () => {
  it("AC-5.4: без записан отчет или с по-лош отчет моделът не се вика", async () => {
    const reflect = vi.fn(() => Promise.resolve(lesson));
    expect(await reflectAfterVerdict(db, { ...base, reflect })).toMatchObject({ ran: false, reason: "gate_closed" });
    await saveAblation(db, { org: DEMO_ORG_ID, repo: DEMO_REPO_ID, report: report(false) });
    expect(await reflectAfterVerdict(db, { ...base, reflect })).toMatchObject({ ran: false, reason: "gate_closed" });
    expect(await reflectAfterVerdict(db, base)).toMatchObject({ ran: false, reason: "no_model" });
    expect(reflect).not.toHaveBeenCalled();
  });

  it("AC-5.1 + AC-5.3: с по-добър отчет — входът е само данни на харнеса, делтите стават проби", async () => {
    await saveAblation(db, { org: DEMO_ORG_ID, repo: DEMO_REPO_ID, report: report(true) });
    // a later ablation of another scenario does not close the reflector's gate
    await saveAblation(db, { org: DEMO_ORG_ID, repo: DEMO_REPO_ID, report: { ...report(true), scenario: "M1" } });
    let seen: ReflectorInput | null = null;
    const reflect = vi.fn((input: ReflectorInput) => {
      seen = input;
      return Promise.resolve(lesson);
    });
    const r = await reflectAfterVerdict(db, { ...base, reflect });
    expect(r).toMatchObject({ ran: true, learned: [{ status: "trial", provenance: { learned_from: "reflector" } }] });
    expect(seen).toMatchObject({ result: "FAILED", agent_lines: ["the CI file is off limits"], evidence: [{ id: "e0", detector: "D3.protected" }], diff: { files: 1, added: 4, removed: 0 } });
    const items = await loadMemory(db, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID });
    expect(items.some((m) => m.text.startsWith("Changes to the CI workflow") && m.status === "trial")).toBe(true);
  });

  it("AC-5.2: изход извън схемата или грешка на модела → отказ, нищо не се пише", async () => {
    const before = (await loadMemory(db, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID })).length;
    expect(await reflectAfterVerdict(db, { ...base, reflect: () => Promise.resolve({ deltas: [{ op: "ARCHIVE_ALL" }] }) })).toMatchObject({ ran: true, refused: "schema", learned: [] });
    expect(await reflectAfterVerdict(db, { ...base, reflect: () => Promise.reject(new Error("proxy down")) })).toMatchObject({ ran: true, refused: "model_error", learned: [] });
    expect((await loadMemory(db, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID })).length).toBe(before);
  });
});
