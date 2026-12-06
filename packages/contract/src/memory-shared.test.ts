import { describe, expect, it } from "vitest";
import { MEMORY_BUDGET, MemoryAblation, MemoryItem, MemoryReach, MemoryShare, REACH_ORDER } from "./index.js";

// D-961, D-963…D-965 (docs/prd/memory-shared.md): one budget for the whole block, the reach ladder, a share with a digest.

const DIGEST = `sha256:${"a".repeat(64)}`;
const share = {
  id: "44444444-4444-4444-8444-444444444444", item_id: "11111111-1111-4111-8111-111111111111", from: "project", to: "org",
  repo_id: null, digest: DIGEST, requested_by: "human:55555555-5555-4555-8555-555555555555", approved_by: null, status: "proposed",
  created_at: "2026-12-06T10:00:00.000Z", decided_at: null, revoked_at: null,
};

describe("сбита и споделена памет (D-961, D-963, D-964)", () => {
  it("D-961: един бюджет за целия блок, по-голям от ядрото и по-малък от тавана", () => {
    expect(MEMORY_BUDGET.block).toBe(2400);
    expect(MEMORY_BUDGET.block).toBeGreaterThan(MEMORY_BUDGET.user + MEMORY_BUDGET.project);
  });
  it("D-963: стълбата лично → проект → екип → пакет, в този ред", () => {
    expect(REACH_ORDER).toEqual(["personal", "project", "org", "pack"]);
    expect(MemoryReach.options).toEqual([...REACH_ORDER]);
  });
  it("D-964: споделяне — валидно; само нагоре; чуждо поле, крив отпечатък или пакет с проект се отказват", () => {
    expect(MemoryShare.parse(share).status).toBe("proposed");
    expect(MemoryShare.safeParse({ ...share, extra: 1 }).success).toBe(false);
    expect(MemoryShare.safeParse({ ...share, digest: "sha256:xyz" }).success).toBe(false);
    expect(MemoryShare.safeParse({ ...share, from: "org", to: "project" }).success).toBe(false);
    expect(MemoryShare.safeParse({ ...share, from: "project", to: "project" }).success).toBe(false);
    // personal → project names the project it goes to; nothing else names one
    expect(MemoryShare.safeParse({ ...share, from: "personal", to: "project", repo_id: null }).success).toBe(false);
    expect(MemoryShare.safeParse({ ...share, from: "personal", to: "project", repo_id: "22222222-2222-4222-8222-222222222222" }).success).toBe(true);
    expect(MemoryShare.safeParse({ ...share, repo_id: "22222222-2222-4222-8222-222222222222" }).success).toBe(false);
    // approved carries who and when; revoked carries when
    expect(MemoryShare.safeParse({ ...share, status: "approved" }).success).toBe(false);
    expect(MemoryShare.safeParse({ ...share, status: "approved", approved_by: "human:x", decided_at: "2026-12-06T11:00:00.000Z" }).success).toBe(true);
    expect(MemoryShare.safeParse({ ...share, status: "revoked", approved_by: "human:x", decided_at: "2026-12-06T11:00:00.000Z" }).success).toBe(false);
  });
  it("D-964: полученото копие е източник shared с произход {share_id, digest, from}", () => {
    const copy = {
      id: "66666666-6666-4666-8666-666666666666", scope: "project", kind: "pitfall", text: "Не пипай .github: защитен път", status: "trial", source: "shared", basis: "observed",
      repo_id: "22222222-2222-4222-8222-222222222222", entities: [".github"], pinned: false, uses: 0, last_used_at: null, created_at: "2026-12-06T10:00:00.000Z",
      invalid_at: null, superseded_by: null, provenance: { shared: { share_id: share.id, digest: DIGEST, from: "project" } },
    };
    expect(MemoryItem.parse(copy).provenance.shared?.digest).toBe(DIGEST);
    expect(MemoryItem.safeParse({ ...copy, provenance: { shared: { share_id: share.id, digest: DIGEST, from: "galaxy" } } }).success).toBe(false);
  });
  it("D-965: отчетът на аблацията може да носи токените на блока (преди, след, стабилна част)", () => {
    const arm = { rounds: 1, usd: 0, verified: true, false_verified: false, ms: 10 };
    const base = { scenario: "M1", with: arm, without: { ...arm, rounds: 2 }, better: true, why: [] };
    expect(MemoryAblation.parse({ ...base, tokens: { raw: 300, condensed: 200, stable: 120 } }).tokens?.condensed).toBe(200);
    expect(MemoryAblation.parse(base).tokens).toBeUndefined();
    expect(MemoryAblation.safeParse({ ...base, tokens: { raw: 100, condensed: 200, stable: 50 } }).success).toBe(false);
  });
});
