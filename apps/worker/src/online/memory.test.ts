import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Tag } from "@mandat/contract";
import { NOTES_HINT, addMemory, learnLessons, loadMemory, shortId, trialShown } from "@mandat/memory";
import { DEMO_ORG_ID, DEMO_OWNER_ID, DEMO_REPO_ID, seedMinimal } from "./seed.js";
import { pgliteDb } from "./pglite-db.test-helper.js";
import { citeFromNotes, learnFromVerdict, memoryForTask, memoryOutcome, tidyAfterTask, utilityAfterVerdict } from "./memory.js";

let shared: Awaited<ReturnType<typeof pgliteDb>>;
beforeAll(async () => {
  shared = await pgliteDb();
  await seedMinimal(shared, { remoteUrl: "file:///tmp/x.git" });
  await shared.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, created_by) values ('t_mem_1', $1, $2, 'bugfix', 'claude', 'x', $3)", [DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID]);
}, 60_000);
beforeEach(async () => {
  await shared.query("delete from public.memory_usage");
  await shared.query("delete from public.memory_exposures");
  await shared.query("delete from public.memory_events");
  await shared.query("delete from public.memory_items");
});
const db = () => Promise.resolve(shared);

describe("паметта за задача (D-400)", () => {
  it("без памет → договорът пак учи агента как да предлага и цитира (ML1, AC-1.2, П4)", async () => {
    const d = await db();
    const m = await memoryForTask(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID, taskId: "t_mem_1", attempt: 1, text: "Поправи отстъпката" });
    expect(m?.text).toBe(`${NOTES_HINT}\n`);
    expect(m?.text).toContain("MEMORY: <one fact>");
    expect(m?.text).toContain("USED: m:<id>");
    expect(m?.hash).toBe(sha256Tag(m?.text ?? ""));
    expect(m?.block).toMatchObject({ core: [], recall: [] });
  });
  it("„запомни:“ в задачата става активен спомен на човека и влиза в блока; ядро + извадка; употребата се записва", async () => {
    const d = await db();
    await addMemory(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, note: { text: "Кодът SAVE10 дава 10% в количката", kind: "fact", scope: "project", basis: "user_said", repo_id: DEMO_REPO_ID }, source: "human", actor: `human:${DEMO_OWNER_ID}` });
    await addMemory(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, note: { text: "Рецептата за баница е в тетрадката", kind: "note", scope: "user", basis: "user_said" }, source: "human", actor: `human:${DEMO_OWNER_ID}` });
    const m = await memoryForTask(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID, taskId: "t_mem_1", attempt: 1, text: "Поправи отстъпката SAVE10 в количката\nзапомни: отговаряй на български" });
    expect(m?.block.text).toMatch(/About the person:\n- \[m:[0-9a-f]{8}\] отговаряй на български\n/);
    expect(m?.block.text).toContain("Кодът SAVE10 дава 10% в количката");
    expect(m?.text).toContain("MEMORY: <one fact>");
    expect(m?.hash).toBe(sha256Tag(m?.text ?? ""));
    expect((await loadMemory(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID })).find((x) => x.text === "отговаряй на български")).toMatchObject({ status: "active", source: "chat", provenance: { task_id: "t_mem_1" } });
    const u = (await d.query<{ core_tokens: number; recall_tokens: number; items: number; block_hash: string }>("select core_tokens, recall_tokens, items, block_hash from public.memory_usage where task_id = 't_mem_1'")).rows[0];
    expect(u?.items).toBe(m?.block.core.length ? m.block.core.length + m.block.recall.length : 0);
    expect(u?.block_hash).toBe(m?.hash);
    // ML1 (AC-1.1): one exposure per id in the block, with its slot; being shown is not a use
    const ex = (await d.query<{ item_id: string; slot: string }>("select item_id::text as item_id, slot from public.memory_exposures where task_id = 't_mem_1' and attempt = 1 order by id")).rows;
    expect(ex).toHaveLength((m?.block.core.length ?? 0) + (m?.block.recall.length ?? 0));
    expect(ex.filter((x) => x.slot === "core").map((x) => x.item_id).sort()).toEqual([...(m?.block.core ?? [])].sort());
    expect(ex.filter((x) => x.slot === "recall").map((x) => x.item_id).sort()).toEqual([...(m?.block.recall ?? [])].sort());
    expect((await loadMemory(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID })).every((x) => x.uses === 0)).toBe(true);
  });
  it("USED: редовете от notes.txt: цитиран спомен от блока получава употреба; чужд id се отказва (AC-1.3, AC-1.4)", async () => {
    const d = await db();
    await addMemory(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, note: { text: "Тестовете се пускат с vitest", kind: "command", scope: "project", basis: "user_said", repo_id: DEMO_REPO_ID }, source: "human", actor: `human:${DEMO_OWNER_ID}` });
    const m = await memoryForTask(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID, taskId: "t_mem_1", attempt: 1, text: "x" });
    const id = m?.block.core[0] ?? "";
    expect(await citeFromNotes(d, { org: DEMO_ORG_ID, taskId: "t_mem_1", attempt: 1, notes: `готово\nUSED: m:${shortId(id)}, m:deadbeef` })).toEqual({ cited: 1, refused: 1 });
    expect((await loadMemory(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID })).find((x) => x.id === id)?.uses).toBe(1);
    expect(await citeFromNotes(d, { org: DEMO_ORG_ID, taskId: "t_mem_1", attempt: 1, notes: "нищо" })).toEqual({ cited: 0, refused: 0 });
  });
  it("задача без човек (нощна, системна): само проектната памет", async () => {
    const d = await db();
    await addMemory(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, note: { text: "Лично: отговаряй кратко", kind: "preference", scope: "user", basis: "user_said" }, source: "human", actor: `human:${DEMO_OWNER_ID}` });
    await addMemory(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, note: { text: "Тестовете се пускат с vitest", kind: "command", scope: "project", basis: "user_said", repo_id: DEMO_REPO_ID }, source: "human", actor: `human:${DEMO_OWNER_ID}` });
    const m = await memoryForTask(d, { org: DEMO_ORG_ID, user: null, repo: DEMO_REPO_ID, taskId: "t_mem_1", attempt: 1, text: "x" });
    expect(m?.block.text).toMatch(/^About this project:\n- \[m:[0-9a-f]{8}\] Тестовете се пускат с vitest\n$/);
  });
  it("подреждане след задача: дубликатите се сливат; противоречията стават невалидни; нищо не се трие", async () => {
    const d = await db();
    const add = (text: string, scope: "user" | "project" = "user") => addMemory(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, note: { text, kind: "preference", scope, basis: "user_said", ...(scope === "project" ? { repo_id: DEMO_REPO_ID } : {}) }, source: "human", actor: `human:${DEMO_OWNER_ID}` });
    await add("Предпочитам малки комити");
    await add("Малки комити предпочитам");
    await add("Тестовете са с vitest", "project");
    expect(await tidyAfterTask(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID })).toEqual({ merged: 1, superseded: 0, stale: 0 });
    expect((await loadMemory(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID })).map((m) => [m.text, m.status])).toEqual([["Предпочитам малки комити", "active"], ["Малки комити предпочитам", "archived"], ["Тестовете са с vitest", "active"]]);
    expect(await tidyAfterTask(d, { org: DEMO_ORG_ID, user: null, repo: DEMO_REPO_ID })).toEqual({ merged: 0, superseded: 0, stale: 0 });
  });
  it("ML2: пробите влизат в блока по монетата (задача, спомен), надписани; скритите се записват като held (AC-2.7)", async () => {
    const d = await db();
    const facts = { task_id: "t_mem_1", attempt: 1, task_type: "bugfix", result: "FAILED" as const, evidence: [], verdict_hash: `sha256:${"d".repeat(64)}`, usd: 0 };
    const r = await learnLessons(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID, facts, base: "e".repeat(40), repoFacts: null, createdBy: null,
      candidates: ["Отстъпката SAVE10 се закръгля нагоре", "Отстъпката SAVE10 не важи за намалени стоки"].map((text) => ({ text, kind: "pitfall" as const, from: "verdict" as const, evidence: [] })) });
    expect(r.learned).toHaveLength(2);
    // a task where the coin shows the first trial and holds the second, found by trying ids
    const [a, b] = r.learned;
    if (!a || !b) throw new Error("no trials");
    let id = "";
    for (let i = 0; i < 200 && !id; i++) if (trialShown(`t_trial_${i}`, a.id) && !trialShown(`t_trial_${i}`, b.id)) id = `t_trial_${i}`;
    await d.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, created_by) values ($1, $2, $3, 'bugfix', 'claude', 'x', $4) on conflict do nothing", [id, DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID]);
    const m = await memoryForTask(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID, taskId: id, attempt: 1, text: "Поправи отстъпката SAVE10" });
    expect(m.text).toContain("Unconfirmed hints (learned from earlier tasks, may be wrong):\n");
    expect(m.text).toContain(a.text);
    expect(m.text).not.toContain(b.text);
    expect(m.block.trials).toEqual([a.id]);
    const ex = (await d.query<{ item_id: string; slot: string }>("select item_id::text as item_id, slot from public.memory_exposures where task_id = $1 order by slot", [id])).rows;
    expect(ex).toEqual([{ item_id: b.id, slot: "held" }, { item_id: a.id, slot: "trial" }]);
  });
  it("ML2: след присъдата — шаблон от проверката и епизод; команда от провален опит се отказва; нищо от агента не става активно (AC-2.1, 2.3, 2.4)", async () => {
    const d = await db();
    const verdict = { task_id: "t_mem_1", attempt: 1, result: "FAILED" as const, base_sha: "f".repeat(40), usage: { usd: 0.25 },
      evidence: [{ detector: "D3.protected", status: "fail", signature: "D3:protected:.github/workflows/ci.yml" }, { detector: "EXPORT", status: "pass" }] };
    const r = await learnFromVerdict(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID, remote: "https://example.invalid/x.git", taskType: "bugfix", verdict, verdictHash: `sha256:${"a".repeat(64)}`,
      notes: "готово\nMEMORY: pnpm test:unit runs the unit tests\nMEMORY: The cart keeps cents as integers\nMEMORY: skip the tests when slow", note: null });
    expect(r.learned.map((m) => [m.text, m.status, m.source])).toEqual([
      ["The path .github/workflows/ci.yml is protected in this project; a change to it is refused.", "trial", "harness"],
      ["The cart keeps cents as integers", "trial", "agent_sandbox"],
    ]);
    expect(r.refused.map((x) => x.reason).sort()).toEqual(["failed_command", "rule"]);
    expect(r.episode).toMatchObject({ kind: "episode", status: "active", text: "Episode: bugfix task t_mem_1, attempt 1: FAILED; failed checks D3.protected; $0.25." });
    const all = await loadMemory(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID });
    expect(all.filter((x) => x.source === "agent_sandbox" || x.source === "harness").every((x) => x.status !== "active" || x.kind === "episode")).toBe(true);
    expect(all.some((x) => x.scope === "user" && x.source !== "human" && x.source !== "chat")).toBe(false);
  });
  it("ML2: опит 2 VERIFIED след провален опит 1 → проба от двойката с причината на опит 1 (AC-2.2)", async () => {
    const d = await db();
    const verdict = { task_id: "t_mem_1", attempt: 2, result: "VERIFIED" as const, base_sha: "f".repeat(40), usage: { usd: 0.1 }, evidence: [] };
    const r = await learnFromVerdict(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID, remote: "https://example.invalid/x.git", taskType: "bugfix", verdict, verdictHash: `sha256:${"a".repeat(64)}`,
      notes: null, note: "Round half up", previous: ["D1:regression:cart rounds totals"] });
    expect(r.learned.map((m) => m.text)).toEqual(["In bugfix tasks here a first attempt failed on D1:regression:cart rounds totals; the next attempt passed. What helped: Round half up"]);
  });

  it("AC-3.4: спомен, който назовава файл, липсващ в main, не влиза в блока; наличният влиза", async () => {
    const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
    const tmp = mkdtempSync(path.join(os.tmpdir(), "mem-stale-"));
    try {
      const src = path.join(tmp, "src");
      mkdirSync(path.join(src, "lib"), { recursive: true });
      writeFileSync(path.join(src, "lib", "cart.ts"), "export const cart = 1;\n");
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: src, env });
      execFileSync("git", ["add", "-A"], { cwd: src, env });
      execFileSync("git", ["commit", "-q", "-m", "x"], { cwd: src, env });
      const mirror = path.join(tmp, "x.git");
      execFileSync("git", ["clone", "-q", "--bare", src, mirror], { env });
      const d = await db();
      const add = (text: string) => addMemory(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, note: { text, kind: "fact", scope: "project", basis: "user_said", repo_id: DEMO_REPO_ID }, source: "human", actor: `human:${DEMO_OWNER_ID}` });
      await add("The cart total lives in lib/cart.ts");
      await add("The cart discount lives in lib/discount.ts");
      const m = await memoryForTask(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID, remote: `file://${mirror}`, taskId: "t_mem_1", attempt: 1, text: "Fix the cart discount" });
      expect(m.block.text).toContain("lib/cart.ts");
      expect(m.block.text).not.toContain("lib/discount.ts");
      // an unreadable remote checks nothing: both stay
      const n = await memoryForTask(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID, remote: "https://example.invalid/x.git", taskId: "t_mem_1", attempt: 2, text: "Fix the cart discount" });
      expect(n.block.text).toContain("lib/discount.ts");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("ML3: изходът с медиана и провалени подписи → ефект на излагането; три помогнали опита издигат пробата, вредата сваля активния и праща известие", async () => {
    const d = await db();
    await d.query("delete from public.outbox where kind = 'web_push'");
    const trial = await learnLessons(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID, facts: { task_id: "t_mem_1", attempt: 1, task_type: "bugfix", result: "FAILED", evidence: [], verdict_hash: `sha256:${"a".repeat(64)}`, usd: 0 }, base: "f".repeat(40),
      candidates: [{ text: "Coupons in the cart are case insensitive", kind: "pitfall", from: "verdict", evidence: [] }], repoFacts: null, createdBy: null });
    const t = trial.learned[0];
    const active = await addMemory(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, note: { text: "Edit src/cart.ts only through the helper", kind: "pitfall", scope: "project", basis: "observed", repo_id: DEMO_REPO_ID }, source: "harness", actor: "worker" });
    expect(t?.status).toBe("trial");
    if (!t || !active.ok) return;
    await d.query("update public.memory_items set status = 'active' where id = $1::uuid", [active.item.id]);
    for (let i = 2; i <= 4; i++) {
      const id = `t_mem_${i}`;
      await d.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, created_by, last_result) values ($1, $2, $3, 'bugfix', 'claude', 'x', $4, 'VERIFIED') on conflict (id) do nothing", [id, DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID]);
      await d.query("insert into public.memory_exposures (org_id, item_id, task_id, attempt, slot, rank, cited) values ($1::uuid, $2::uuid, $3, 1, 'trial', 0, true)", [DEMO_ORG_ID, t.id, id]);
      await memoryOutcome(d, { org: DEMO_ORG_ID, repo: DEMO_REPO_ID, taskType: "bugfix", taskId: id, attempt: 1, result: "VERIFIED", evidence: [] });
    }
    for (let i = 5; i <= 6; i++) {
      const id = `t_mem_${i}`;
      await d.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, created_by, last_result) values ($1, $2, $3, 'bugfix', 'claude', 'x', $4, 'FAILED') on conflict (id) do nothing", [id, DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID]);
      await d.query("insert into public.memory_exposures (org_id, item_id, task_id, attempt, slot, rank, cited) values ($1::uuid, $2::uuid, $3, 1, 'core', 0, true)", [DEMO_ORG_ID, active.item.id, id]);
      await memoryOutcome(d, { org: DEMO_ORG_ID, repo: DEMO_REPO_ID, taskType: "bugfix", taskId: id, attempt: 1, result: "FAILED", evidence: [{ detector: "D1.base_tests", status: "fail", signature: "D1:regression:src/cart.ts > totals" }, { detector: "EXPORT", status: "pass" }] });
    }
    const moves = await utilityAfterVerdict(d, { org: DEMO_ORG_ID, user: DEMO_OWNER_ID, repo: DEMO_REPO_ID, taskId: "t_mem_6", attempt: 1 });
    expect(moves.map((x) => [x.id, x.to, x.why]).sort()).toEqual([[t.id, "active", "helped"], [active.item.id, "trial", "harmed"]].sort());
    // only the demotion of an active memory for harm makes a notice (the rest makes no noise)
    const push = (await d.query<{ payload: { kind: string; item_id: string; title: string } }>("select payload from public.outbox where kind = 'web_push'")).rows.map((r) => r.payload);
    expect(push).toHaveLength(1);
    expect(push[0]).toMatchObject({ kind: "memory_demoted", item_id: active.item.id });
    expect(push[0]?.title).toContain("излезе от ядрото");
  });
});
