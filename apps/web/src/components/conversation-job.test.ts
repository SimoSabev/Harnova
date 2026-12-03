import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ConversationRow, JobView } from "../lib/conversation-types";
import type { Chat } from "./conversation";
import type { T } from "../i18n/t";
import type { JobActions } from "./job-card";

// D-535: the job card in the thread — the plan with each unit's criteria, status and verdict, the current unit, a
// parked question, the seal (checked / not checked) and the approve-merge button only on a sealed job for a person
// who may approve. Never a test's name or content (the view has none).
vi.mock("../i18n/client", () => ({ useT: () => Object.assign((k: string, p?: Record<string, string>) => (p ? `${k}(${Object.values(p).join("|")})` : k), { lang: "en", usd: (n: number) => "$" + n, num: (n: number) => String(n) }) }));

const row: ConversationRow = { id: "c_x", agent: "claude", model: null, phase: "work", status: "idle", usd: 0, budget_usd: 0.5, error: null, task_id: null, repo: null, profile: "feature", unknown_axes: [], spec_hash: null, spec_ready: true, approved_spec_hash: null, purpose: "task", project_approved: false };
type UnitIn = Omit<JobView["units"][number], "wave" | "pilot" | "copy"> & Partial<Pick<JobView["units"][number], "wave" | "pilot" | "copy">>;
const strategy: JobView["strategy"] = { profile: "feature", mode: "single", waves: 1, pilot: null, roles: [{ role: "planner", agent: "claude", model: null }, { role: "writer", agent: "claude", model: null }, { role: "advisor", agent: "claude", model: null }], reasons: ["job.why.single", "job.why.fresh"] };
const job = (o: Omit<Partial<JobView>, "units"> & { units?: UnitIn[] }): JobView => {
  const units: UnitIn[] = o.units ?? [
    { id: "u1", title: "the 10% rule", criteria: ["AC-1"], status: "passed", result: "VERIFIED", failing: [], task_id: "t_a" },
    { id: "u2", title: "coupons", criteria: ["AC-2", "AC-3"], status: "failed", result: "FAILED", failing: ["AC-3"], task_id: "t_b" },
  ];
  return {
    id: "j_x", status: "running", question: null, current: "u2", final_task_id: null, seal: null, merged_sha: null, strategy, gates: [{ id: "D5.hidden", status: "pending" }], compare: null,
    ...o,
    units: units.map((u) => ({ wave: 0, pilot: false, copy: null, ...u })),
  };
};

async function render(chat: Partial<Chat>, canApprove = true): Promise<string> {
  const { ChatThread } = await import("./conversation");
  return renderToStaticMarkup(createElement(ChatThread, { chat: { row, turns: [], ...chat }, onRetry: () => undefined, onNew: () => undefined, busy: false, canApprove }));
}

describe("the job in the thread (D-535)", () => {
  it("D-615: M4's single-agent arm on its own row — its account and model, its hidden tests and a link to its task", async () => {
    const html = await render({ job: job({ compare: { task: "t_cmp_x", agent: "claude@lichno-2", model: "opus", state: "CLOSED", wait_reason: null, verdict: "VERIFIED", passed: 12, total: 14 } }) });
    expect(html).toContain("job.strategy.compare");
    expect(html).toContain("lichno-2");
    expect(html).toContain("opus");
    expect(html).toContain("job.compare.verdict.VERIFIED(12|14)");
    expect(html).toContain("/?task=t_cmp_x");
    expect(await render({ job: job({}) })).not.toContain("job.strategy.compare");
    expect(await render({ job: job({ compare: { task: "t_cmp_x", agent: "claude", model: null, state: "RUNNING", wait_reason: null, verdict: null, passed: 0, total: 0 } }) })).toContain("job.compare.running");
    // D-784: a single-agent arm its limit holds is not "running"
    const held = await render({ job: job({ compare: { task: "t_cmp_x", agent: "claude", model: null, state: "HELD", wait_reason: "agent_failed:rate_limited", verdict: null, passed: 0, total: 0 } }) });
    expect(held).not.toContain("job.compare.running");
    expect(held).toContain("status.agent.label");
  });
  it("the plan: units with criteria, status and verdict; the current unit with its task; failing criteria; no approve button", async () => {
    const html = await render({ job: job({}) });
    expect(html).toContain("chat.job.status.running");
    expect(html).toContain("the 10% rule");
    // D-710: every unit links to its own task, not only the current one
    expect(html).toContain("/?task=t_a");
    expect(html).toContain("chat.job.unit.passed");
    expect(html).toContain("chat.job.failing(AC-3)");
    expect(html).toContain('aria-current="step"');
    expect(html).toContain("/?task=t_b");
    expect(html).not.toContain("chat.job.approve<");
    expect(await render({})).not.toContain("chat.job");
  });
  it("D-710: the thread's scroller is a positioned box, so screen-reader-only text inside it cannot stretch the page", async () => {
    const html = await render({ job: job({}) });
    expect(html).toContain('class="relative min-h-0 flex-1 space-y-4 overflow-y-auto');
    // D-712: the auto-scroll stops above the sticky box on a phone
    expect(html).toContain("scroll-mb-[calc(var(--composer-h,7.5rem)+1rem)]");
  });
  it("D-710: the model's own invalid call is a quiet line, never the validator's message; a refused tool keeps its reason", async () => {
    const turns = [
      { seq: 1, at: "2026-11-27T00:00:00.000Z", kind: "tool", tool: "propose_spec", target: "call", ok: false, note: "the call was not valid: hint: Too big: expected string to have <=40 characters" },
      { seq: 2, at: "2026-11-27T00:00:01.000Z", kind: "tool", tool: "read_file", target: "src/x.ts", ok: false, note: "outside the project" },
    ] as unknown as Chat["turns"];
    const html = await render({ turns });
    expect(html).toContain("chat.tool.selfFixed");
    // D-846: a room does not see the model's own retries
    expect(html).toContain('<p class="text-xs text-faint presenting:hidden">chat.tool.selfFixed</p>');
    expect(html).not.toContain("Too big");
    expect(html).toContain("chat.tool.refused(outside the project)");
  });
  it("D-846: a room sees what the agent read, not the tool's own English note (\"9 entries\")", async () => {
    const turns = [{ seq: 1, at: "2026-11-27T00:00:00.000Z", kind: "tool", tool: "list_dir", target: "src", ok: true, note: "9 entries" }] as unknown as Chat["turns"];
    expect(await render({ turns })).toContain('<span class="ml-2 font-mono presenting:hidden">9 entries</span>');
  });
  it("a unit that waits for a person shows as waiting for you (D-542)", async () => {
    const html = await render({ job: job({ units: [{ id: "u1", title: "the 10% rule", criteria: ["AC-1"], status: "parked", result: "FAILED", failing: ["AC-1"], task_id: "t_a" }] }) });
    expect(html).toContain("chat.job.unit.parked");
  });
  it("parked: the question", async () => {
    const html = await render({ job: job({ status: "parked", question: "Unit u2 stopped after 3 attempt(s). Criteria still failing: AC-3." }) });
    expect(html).toContain("chat.job.question");
    expect(html).toContain("Criteria still failing: AC-3.");
  });
  it("sealed (D-710): the verdict first, how many criteria pass, what is left to the person, the change, one button", async () => {
    const sealed = job({ status: "sealed", current: null, seal: { hash: `sha256:${"a".repeat(64)}`, verdict: "VERIFIED", result_ref: "b".repeat(40), checked: ["AC-1", "AC-2"], unchecked: ["AC-3: proof by a person", "D10.lockfile: not run"] } });
    const html = await render({ job: sealed });
    expect(html).toContain("job.head.verified");
    expect(html).toContain("job.criteria(2|3)");
    expect(html).toContain("job.decide.title<");
    expect(html).toContain("AC-3 is proved by you, not by tests");
    expect(html).toContain("job.notRun(whether the lockfile matches the code)");
    expect(html).toContain("job.change.loading");
    expect(html).toContain("chat.job.approve<");
    // the units, gates and result are under Details once the job is decided; never a detector code in the main view
    expect(html.indexOf("job.details")).toBeLessThan(html.indexOf("the 10% rule"));
    expect(html).not.toMatch(/D10\.lockfile|proof by a person/);
    const viewer = await render({ job: sealed }, false);
    expect(viewer).not.toContain("chat.job.approve<");
    expect(viewer).toContain("job.decide.titleViewer");
    expect(viewer).not.toContain("job.change.loading");
    expect(await render({ job: { ...sealed, status: "delivered", merged_sha: "c".repeat(40) } })).toContain("chat.job.merged(cccccccccccc)");
  });
  it("D-715: the sealed job is gate 2 of 2 — tiles for the criteria and the checks, and the decision in a bar that stays in view", async () => {
    const sealed = job({ status: "sealed", current: null, gates: [{ id: "D5.hidden", status: "pass" }, { id: "D8.types", status: "pass" }, { id: "D10.deps", status: "n/a" }, { id: "D11.mutation", status: "unknown" }], seal: { hash: `sha256:${"a".repeat(64)}`, verdict: "UNKNOWN", result_ref: "b".repeat(40), checked: ["AC-1", "AC-2"], unchecked: [] } });
    const html = await render({ job: sealed });
    expect(html).toContain("gate.two");
    // D-848: "Gate 2 of 2" is the person's word, not the room's
    expect(html).toMatch(/<span class="[^"]*presenting:hidden[^"]*">gate\.two<\/span>/);
    expect(html).toContain("job.tile.criteria");
    expect(html).toContain("2/2");
    expect(html).toContain("job.tile.checks");
    expect(html).toContain("2/3");
    expect(html).toMatch(/class="[^"]*sticky[^"]*"[^>]*><p[^>]*>chat\.job\.approveHint/);
    const viewer = await render({ job: sealed }, false);
    expect(viewer).not.toContain("gate.two");
    expect(viewer).toContain("job.tile.criteria");
    // on a phone the page scrolls, not the thread: the thread is no scroll box there, so the bar sticks to the screen;
    // the path above stays in place there (it sticks only where the thread scrolls, from lg)
    expect(html).toContain("max-lg:overflow-y-visible");
    expect(html).toContain("relative z-10 -mt-5 border-b border-line bg-canvas pb-3 pt-5 lg:sticky lg:-top-5");
    expect(await render({ job: { ...sealed, status: "delivered", merged_sha: "c".repeat(40) } })).not.toContain("gate.two");
  });
  it("D-598/D-710: an UNKNOWN seal says what is left in the task page's words, and asks for the code only after the click", async () => {
    const unknown = job({ status: "sealed", current: null, seal: { hash: `sha256:${"a".repeat(64)}`, verdict: "UNKNOWN", result_ref: "b".repeat(40), checked: ["AC-1"], unchecked: ["D11.mutation: a mutant survived at src/a.ts:3 (0 → 1); a person decides"] } });
    const html = await render({ job: unknown });
    expect(html).toContain("job.head.unknown");
    expect(html).toContain("src/a.ts:3 (0 → 1)");
    expect(html).toContain("broke nothing the tests check");
    expect(html).not.toContain("Mandat");
    expect(html).not.toContain("a person decides");
    expect(html).toContain("chat.job.approve<");
    expect(html).not.toContain("chat.job.code");
    const verified = await render({ job: job({ status: "sealed", current: null, seal: { hash: `sha256:${"a".repeat(64)}`, verdict: "VERIFIED", result_ref: "b".repeat(40), checked: ["AC-1"], unchecked: [] } }) });
    expect(verified).not.toContain("job.decide.title");
    expect(verified).not.toContain("chat.job.code");
  });
  it("D-740: a clean seal (only surviving mutants) says passed with a note, lists the lines no test checks, and merges on one tap", async () => {
    const clean = job({ status: "sealed", current: null, seal: { hash: `sha256:${"a".repeat(64)}`, verdict: "UNKNOWN", result_ref: "b".repeat(40), checked: ["AC-1"], unchecked: [], policy: "clean", untested: [{ path: "src/giftcards/cards.ts", line: 3, from: "0", to: "1" }], factor: false } });
    const html = await render({ job: clean });
    // one changed line in the singular (critic, night before NETIT)
    expect(html).toContain("job.head.notedOne(1)");
    expect(html).toContain("job.untested.title");
    expect(html).toContain("src/giftcards/cards.ts:3");
    expect(html).toContain("0 → 1");
    expect(html).not.toContain("job.decide.title");
    expect(html).toContain("seal.noted");
    expect(html).toContain("chat.job.approve<");
    const { approveStep } = await import("./job-card");
    expect(approveStep({ unknown: clean.seal?.factor ?? true, asking: false, local: false, code: "", change: "ok" })).toMatchObject({ send: "approve", code: undefined });
  });
  it("D-710: the approve step — VERIFIED approves at once; UNKNOWN asks once more: presence here, six digits elsewhere", async () => {
    const { approveStep } = await import("./job-card");
    expect(approveStep({ unknown: false, asking: false, local: false, code: "", change: "ok" })).toMatchObject({ send: "approve", input: false, code: undefined });
    // D-715: on this computer the one button merges and brings the change into the person's folder
    expect(approveStep({ unknown: false, asking: false, local: true, code: "", change: "ok" })).toMatchObject({ send: "approve", label: "job.bring.approve", hint: "job.bring.hint" });
    expect(approveStep({ unknown: true, asking: false, local: true, code: "", change: "ok" })).toMatchObject({ send: "ask", label: "job.bring.approve" });
    expect(approveStep({ unknown: true, asking: true, local: true, code: "", change: "ok" })).toEqual({ hint: "job.code.local", label: "job.code.bring", input: false, ready: true, send: "approve", code: undefined });
    expect(approveStep({ unknown: false, asking: false, local: false, code: "", change: "ok" })).toMatchObject({ label: "chat.job.approve", hint: "chat.job.approveHint" });
    expect(approveStep({ unknown: true, asking: true, local: false, code: "123", change: "ok" })).toMatchObject({ input: true, ready: false, code: undefined });
    expect(approveStep({ unknown: true, asking: true, local: false, code: "123456", change: "ok" })).toMatchObject({ ready: true, code: "123456" });
  });
  it("D-710: once the job is decided, the oracle is one quiet line, not red chips above the verdict", async () => {
    const oracle = { id: "o_x", status: "approved" as const, spec_hash: "s", oracle_hash: "h", problems: [], red_on_base: [{ criterion_id: "AC-1", red: true }, { criterion_id: "AC-2", red: true }], tests: 2, titles: [], unreadable: [], review: "none" as const, advice: [] };
    const r = { ...row, approved_spec_hash: "s" };
    const sealed = job({ status: "sealed", current: null, seal: { hash: `sha256:${"a".repeat(64)}`, verdict: "VERIFIED", result_ref: "b".repeat(40), checked: ["AC-1", "AC-2"], unchecked: [] } });
    const { ChatThread } = await import("./conversation");
    const html = (j: JobView) => renderToStaticMarkup(createElement(ChatThread, { chat: { row: r, turns: [], oracleRequired: true, oracle, job: j }, onRetry: () => undefined, onNew: () => undefined, busy: false, canApprove: true }));
    expect(html(sealed)).toContain("chat.oracle.decided(2)");
    expect(html(job({}))).not.toContain("chat.oracle.decided");
  });
});

// D-540: "Bring into my folder" on a delivered job — only for a person who may approve; the result says what happened
// or exactly why not, with the command the person can run themselves
describe("bring into my folder (D-540)", () => {
  const t = Object.assign((k: string, p?: Record<string, string | number>) => (p ? `${k}(${Object.values(p).join("|")})` : k), { lang: "en", usd: (n: number) => "$" + n, num: (n: number) => String(n) }) as unknown as T;
  const delivered = job({ status: "delivered", current: null, merged_sha: "c".repeat(40) });
  const card = async (a: Partial<JobActions>) => {
    const { JobCard } = await import("./job-card");
    return renderToStaticMarkup(createElement(JobCard, { job: delivered, t, conversation: "c_x", a: { canApprove: true, busy: false, onApprove: () => undefined, onBring: () => undefined, brought: null, ...a } }));
  };
  it("the button only on a delivered job and for a person who may approve", async () => {
    expect(await card({})).toContain("chat.job.bring<");
    expect(await card({ canApprove: false })).not.toContain("chat.job.bring<");
    const { JobCard } = await import("./job-card");
    expect(renderToStaticMarkup(createElement(JobCard, { job: job({}), t, conversation: "c_x", a: { canApprove: true, busy: false, onApprove: () => undefined, onBring: () => undefined, brought: null } }))).not.toContain("chat.job.bring<");
  });
  it("D-715: once the folder has the change, the button is gone; a refusal keeps it to try again", async () => {
    expect(await card({ brought: { ok: true, folder: "/home/s/shop", from: "a".repeat(40), to: "c".repeat(40), files: 3 } })).not.toContain("chat.job.bring<");
    expect(await card({ brought: { ok: false, reason: "dirty", folder: "/home/s/shop", detail: "2", command: "git pull" } })).toContain("chat.job.bring<");
  });
  it("done: from → to; refused: the reason and the command, nothing else", async () => {
    expect(await card({ brought: { ok: true, folder: "/home/s/shop", from: "a".repeat(40), to: "c".repeat(40), files: 3 } })).toContain("chat.job.bring.done(/home/s/shop|3)");
    expect(await card({ brought: { ok: true, folder: "/home/s/shop", from: "c".repeat(40), to: "c".repeat(40), files: 0 } })).toContain("chat.job.bring.upToDate(/home/s/shop)");
    const html = await card({ brought: { ok: false, reason: "dirty", folder: "/home/s/shop", detail: "2", command: 'git -C "/home/s/shop" pull --ff-only "/m/shop.git" main' } });
    expect(html).toContain("chat.job.bring.no.dirty(/home/s/shop|2)");
    expect(html).toContain("chat.job.bring.yourself");
    expect(html).toContain("pull --ff-only");
  });
  it("the strategy, the roles and why; each unit's attempt; the gates of the final check (D-558)", async () => {
    const html = await render({ job: job({ strategy: { ...strategy, mode: "waves", waves: 2, pilot: { units: 1, state: "running" } }, units: [{ id: "u1", title: "a", criteria: ["AC-1"], status: "running", result: null, failing: [], task_id: "t_a", wave: 1, pilot: true, copy: { task: "t_a", attempt: 2, state: "RUNNING" } }] }) });
    for (const k of ["job.strategy.waves(2)", "job.strategy.pilotRunning(1)", "job.role.planner", "job.why.single", "job.unit.attempt(2)", "job.gates.title", "job.gate.D5.hidden", "job.gateStatus.pending"]) expect(html).toContain(k);
  });
  it("while the planner works the card says so, not a default team (live test 20.11)", async () => {
    const html = await render({ job: job({ status: "planning", units: [] }) });
    expect(html).toContain("job.strategy.planning");
    expect(html).not.toContain("job.strategy.single");
  });
});

// live test 28.11: a sealed job's card said no change is stored for the seal, yet offered "Bring into my folder" as the one
// button — approving merges the seal's commit into main, a change the person never saw. A seal whose change the card
// cannot show is not merged on a tap; the one thing offered is to check it again, so the change is stored and shown.
describe("a seal whose change the card cannot show", () => {
  const t = Object.assign((k: string, p?: Record<string, string | number>) => (p ? `${k}(${Object.values(p).join("|")})` : k), { lang: "en", usd: (n: number) => "$" + n, num: (n: number) => String(n) }) as unknown as T;
  const hash = `sha256:${"a".repeat(64)}`;
  it("the step: no change stored, or not the one judged → Check it again, with the reason, whatever the seal or the computer", async () => {
    const { approveStep } = await import("./job-card");
    for (const change of ["none", "changed"] as const) {
      for (const local of [true, false]) {
        for (const unknown of [true, false]) {
          for (const asking of [true, false]) expect(approveStep({ unknown, asking, local, code: "123456", change })).toEqual({ hint: "job.recheck.hint", label: "job.recheck", input: false, ready: true, send: "recheck", code: undefined });
        }
      }
    }
    // while the change loads, or when it could not be loaded, the button waits: nothing is merged unseen
    expect(approveStep({ unknown: false, asking: false, local: true, code: "", change: "loading" })).toMatchObject({ label: "job.bring.approve", send: "approve", ready: false });
    expect(approveStep({ unknown: false, asking: false, local: true, code: "", change: "failed" })).toMatchObject({ label: "job.bring.approve", ready: false });
    expect(approveStep({ unknown: true, asking: true, local: false, code: "123456", change: "loading" })).toMatchObject({ ready: false });
    // a change too big to show keeps its size on the card (D-708) and is approved as before
    expect(approveStep({ unknown: false, asking: false, local: true, code: "", change: "omitted" })).toMatchObject({ send: "approve", ready: true });
  });
  it("the bar: Check it again in place of Bring into my folder; without the action it cannot be pressed", async () => {
    const { ApproveSeal } = await import("./job-card");
    const bar = (change: "none" | "changed" | "loading" | "ok", onRecheck?: (h: string) => void) =>
      renderToStaticMarkup(createElement(ApproveSeal, { hash, unknown: false, change, t, a: { canApprove: true, busy: false, onApprove: () => undefined, localApproval: true, ...(onRecheck ? { onRecheck } : {}) } }));
    const html = bar("none", () => undefined);
    expect(html).toContain("job.recheck.hint");
    expect(html).toContain(">job.recheck</button>");
    expect(html).not.toContain("job.bring.approve");
    expect(html).not.toContain('disabled=""');
    expect(bar("changed", () => undefined)).toContain(">job.recheck</button>");
    expect(bar("none")).toMatch(/disabled=""[^>]*>job\.recheck<\/button>/);
    expect(bar("loading", () => undefined)).toMatch(/disabled=""[^>]*>job\.bring\.approve<\/button>/);
    expect(bar("ok", () => undefined)).toMatch(/<button[^>]*>job\.bring\.approve<\/button>/);
    expect(bar("ok", () => undefined)).not.toContain('disabled=""');
  });
});
