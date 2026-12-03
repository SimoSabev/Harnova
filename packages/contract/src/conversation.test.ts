import { describe, expect, it } from "vitest";
import { Brief, CHAT_LIVE_MAX, CHAT_SAY_MAX, CHAT_QUESTIONS_LIMIT, CHAT_TOOLS, ChatApproveBody, ChatLive, ChatMessageBody, ChatModelReply, ChatTurn, ConversationId, ConversationStatus, SessionPhase, briefText, capQuestions, ACCOUNT_NOT_RESPONDING, limitLikely, limitResetsAt, liveTail, partialSay, specHash, specText, subscriptionLimitError } from "./index.js";
import type { Spec } from "./index.js";

// E10а ф. 1 (D-531): a conversation before work — the turns, the phase of the session and the three tools.
const spec: Spec = {
  goal: "Round discounts half up",
  product: "The cart rounds a discount that ends in .5 up.",
  criteria: [{ id: "AC-1", when: "a discount ends in .5", shall: "round it up", proof: "tests" }],
  unchanged: ["the cart total for whole numbers"],
  out_of_scope: ["currencies"],
  profile: "feature",
};
const brief = { goal: "Fix the discount rounding", touches: ["src/cart.ts"], avoid: ["the tests"], done_when: ["the cart test passes"] };

describe("conversation contract (D-531)", () => {
  it("the phase is conversation or work; the status names every stop", () => {
    expect(SessionPhase.options).toEqual(["conversation", "work"]);
    for (const s of ["idle", "queued", "running", "budget", "expired", "overloaded", "failed", "limit"]) expect(ConversationStatus.parse(s)).toBe(s);
    expect(() => SessionPhase.parse("sandbox")).toThrow();
  });
  it("live test 24.11: a subscription limit is its own stop and keeps when it resets (never the body of an answer)", () => {
    const e = subscriptionLimitError("2026-11-26T09:00:00.000Z");
    expect(e).toBe("subscription_limit resets 2026-11-26T09:00:00.000Z");
    expect(e.length).toBeLessThanOrEqual(300);
    expect(limitResetsAt(e)).toBe("2026-11-26T09:00:00.000Z");
    expect(subscriptionLimitError(null)).toBe("subscription_limit");
    expect(limitResetsAt("subscription_limit")).toBeNull();
    expect(limitResetsAt("the subscription CLI exited 1")).toBeNull();
    expect(limitResetsAt(null)).toBeNull();
  });
  it("live test 27.11: a silent account whose known limit is spent is the limit 'likely' with its reset; otherwise not responding", () => {
    const e = subscriptionLimitError("2026-11-27T18:00:00.000Z", { likely: true });
    expect(e).toBe("subscription_limit likely resets 2026-11-27T18:00:00.000Z");
    expect(limitResetsAt(e)).toBe("2026-11-27T18:00:00.000Z");
    expect(limitLikely(e)).toBe(true);
    expect(limitLikely(subscriptionLimitError("2026-11-27T18:00:00.000Z"))).toBe(false);
    expect(limitLikely(null)).toBe(false);
    expect(ACCOUNT_NOT_RESPONDING).toBe("account_not_responding");
    expect(limitResetsAt(ACCOUNT_NOT_RESPONDING)).toBeNull();
  });
  it("the tools read, ask and propose; none of them writes, runs, reaches the network or approves (D-533)", () => {
    expect([...CHAT_TOOLS]).toEqual(["ask_user", "search_memory", "list_dir", "read_file", "grep", "propose_axes", "propose_spec", "propose_brief"]);
    for (const tool of ["write_file", "run_shell", "fetch", "start_task", "approve_spec", "exec"]) expect(ChatModelReply.safeParse({ say: "ok", call: { tool } }).success).toBe(false);
    expect(ChatModelReply.parse({ say: "", call: { tool: "read_file", path: "src/a.ts", from_line: 3 } }).call).toEqual({ tool: "read_file", path: "src/a.ts", from_line: 3 });
    expect(ChatModelReply.parse({ say: "", call: { tool: "grep", pattern: "round" } }).call).toEqual({ tool: "grep", pattern: "round" });
    expect(ChatModelReply.safeParse({ say: "", call: { tool: "read_file", path: "a", from_line: 0 } }).success).toBe(false);
  });
  it("ask_user takes as many questions as the work needs (D-533 supersedes the cut at 3); only a safety limit stays", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => `q${i + 1}?`);
    expect(ChatModelReply.parse({ say: "", call: { tool: "ask_user", questions: twelve } }).call).toEqual({ tool: "ask_user", questions: twelve });
    expect(CHAT_QUESTIONS_LIMIT).toBeGreaterThanOrEqual(50);
    const many = Array.from({ length: CHAT_QUESTIONS_LIMIT + 5 }, (_, i) => `q${i}?`);
    expect(capQuestions({ say: "", call: { tool: "ask_user", questions: [...many, 5] } })).toEqual({ say: "", call: { tool: "ask_user", questions: many.slice(0, CHAT_QUESTIONS_LIMIT) } });
    expect(capQuestions("text")).toBe("text");
    expect(ChatTurn.safeParse({ seq: 1, at: "2026-11-17T10:00:00.000Z", kind: "assistant", text: "?", questions: twelve, brief: null, model: "m", usd: 0 }).success).toBe(true);
  });
  it("an answer the server could not read is marked unreadable, with no text (the live test of 17.11.2026)", () => {
    const at = "2026-11-17T10:00:00.000Z";
    expect(ChatTurn.parse({ seq: 1, at, kind: "assistant", text: "", questions: [], brief: null, model: "m", usd: 0, unreadable: true })).toMatchObject({ unreadable: true });
    expect(ChatTurn.safeParse({ seq: 1, at, kind: "assistant", text: "", questions: [], brief: null, model: "m", usd: 0, unreadable: false }).success).toBe(false);
  });
  it("the turns of a tool, the axes and the spec carry no file contents", () => {
    const at = "2026-11-17T10:00:00.000Z";
    expect(ChatTurn.parse({ seq: 3, at, kind: "tool", tool: "read_file", target: "src/a.ts", ok: true, note: "12 lines" }).kind).toBe("tool");
    expect(ChatTurn.safeParse({ seq: 3, at, kind: "tool", tool: "read_file", target: "src/a.ts", ok: true, note: "x", content: "secret" }).success).toBe(false);
    const axes = { code: "existing", reference: "none", divisible: "no", proof: ["tests"], risk: { level: "low", outward: false }, size: "unknown" };
    expect(ChatTurn.parse({ seq: 4, at, kind: "axes", axes, hint: null, profile: "feature", unknown: ["size"] }).kind).toBe("axes");
    expect(ChatTurn.parse({ seq: 5, at, kind: "spec", spec, hash: specHash(spec), ready: false, unknown: [], untestable: ["AC-1"] }).kind).toBe("spec");
  });
  it("the spec as the text of a task: goal, criteria as WHEN … SHALL, unchanged, out of scope; within the task's 4000 chars", () => {
    const t = specText(spec);
    expect(t).toContain("Goal: Round discounts half up");
    expect(t).toContain("AC-1: WHEN a discount ends in .5 THE SYSTEM SHALL round it up (proof: tests)");
    expect(t).toContain("Unchanged: the cart total for whole numbers");
    expect(t).toContain("Out of scope: currencies");
    expect(specText({ ...spec, product: "x".repeat(40_000) }).length).toBeLessThanOrEqual(4000);
    expect(ChatApproveBody.parse({ spec_hash: specHash(spec) })).toEqual({ spec_hash: specHash(spec) });
    expect(ChatApproveBody.safeParse({ spec_hash: "abc" }).success).toBe(false);
  });
  it("a brief has a goal, the touched parts, what not to touch and how we know it is done", () => {
    expect(Brief.parse(brief)).toEqual(brief);
    expect(() => Brief.parse({ ...brief, done_when: [] })).toThrow();
    expect(() => Brief.parse({ ...brief, allow_paths: ["**"] })).toThrow();
    expect(briefText(brief)).toBe("Goal: Fix the discount rounding\nTouches: src/cart.ts\nDo not touch: the tests\nDone when: the cart test passes");
  });
  it("a turn is human, assistant, memory, tool, axes or spec; a reply without a call is plain text", () => {
    expect(ChatTurn.parse({ seq: 0, at: "2026-11-17T10:00:00.000Z", kind: "human", text: "hi" }).kind).toBe("human");
    expect(ChatTurn.parse({ seq: 2, at: "2026-11-17T10:00:00.000Z", kind: "memory", query: "rounding", hits: [{ id: "00000000-0000-4000-8000-000000000001", text: "we round half up" }] }).kind).toBe("memory");
    expect(ChatModelReply.parse({ say: "Hello" })).toEqual({ say: "Hello", call: null });
    expect(ChatModelReply.parse({ say: "", call: { tool: "propose_brief", brief } }).call).toMatchObject({ tool: "propose_brief" });
  });
  // D-903: a reply may carry the model's own widget (a calculator, a chart): room for it, still far under the 64 KB row
  it("the words of a reply and of an assistant turn go up to CHAT_SAY_MAX (16 000), not further", () => {
    expect(CHAT_SAY_MAX).toBe(16000);
    expect(ChatModelReply.safeParse({ say: "x".repeat(CHAT_SAY_MAX) }).success).toBe(true);
    expect(ChatModelReply.safeParse({ say: "x".repeat(CHAT_SAY_MAX + 1) }).success).toBe(false);
    const turn = { seq: 1, at: "2026-11-17T10:00:00.000Z", kind: "assistant", questions: [], brief: null, model: "m", usd: 0 };
    expect(ChatTurn.safeParse({ ...turn, text: "ж".repeat(CHAT_SAY_MAX) }).success).toBe(true);
    expect(ChatTurn.safeParse({ ...turn, text: "ж".repeat(CHAT_SAY_MAX + 1) }).success).toBe(false);
  });
  it("a message from the web: a known agent, a short text, an optional conversation", () => {
    expect(ConversationId.parse("c_abc123")).toBe("c_abc123");
    expect(() => ConversationId.parse("../x")).toThrow();
    expect(ChatMessageBody.parse({ text: "hi", agent: "claude@personal", model: "claude-sonnet-5-5" }).agent).toBe("claude@personal");
    expect(ChatMessageBody.safeParse({ text: "", agent: "claude" }).success).toBe(false);
    expect(ChatMessageBody.safeParse({ text: "hi", agent: "rm -rf" }).success).toBe(false);
    expect(ChatMessageBody.safeParse({ text: "hi", agent: "claude", extra: true }).success).toBe(false);
  });
});

// D-600: a question of the interview may come with answers to pick (one or several); the person can always write their own
describe("questions with choices (D-600)", () => {
  it("ask_user may carry, per question, 2–8 short options and whether several may be picked", async () => {
    const { ChatToolCall: Call } = await import("./index.js");
    const ok = Call.safeParse({ tool: "ask_user", questions: ["Кой ползва магазина?", "Кое е най-опасно да се счупи?"], choices: [{ options: ["Клиенти", "Персонал"], multi: true }, { options: ["Плащането", "Поръчките", "Акаунтите"] }] });
    expect(ok.success).toBe(true);
    if (ok.success && ok.data.tool === "ask_user") expect(ok.data.choices?.[1]?.multi).toBe(false);
    expect(Call.safeParse({ tool: "ask_user", questions: ["x"], choices: [{ options: ["only one"] }] }).success).toBe(false);
    expect(Call.safeParse({ tool: "ask_user", questions: ["x"], choices: [null] }).success).toBe(true);
  });
  it("the assistant turn keeps the choices", () => {
    const t = { seq: 1, at: "2026-11-24T10:00:00.000Z", kind: "assistant", text: "", questions: ["Кой ползва магазина?"], choices: [{ options: ["Клиенти", "Персонал"], multi: true }], brief: null, model: "m", usd: 0 };
    expect(ChatTurn.safeParse(t).success).toBe(true);
  });
});

// D-808: while the worker answers, the screen shows what the model is doing — its thinking, or its words as written
describe("the live answer (D-808)", () => {
  it("is thinking or writing, with a bounded text", () => {
    expect(ChatLive.safeParse({ kind: "thinking", text: "Reading the cart first." }).success).toBe(true);
    expect(ChatLive.safeParse({ kind: "writing", text: "" }).success).toBe(true);
    expect(ChatLive.safeParse({ kind: "tool", text: "x" }).success).toBe(false);
    expect(ChatLive.safeParse({ kind: "thinking", text: "x".repeat(CHAT_LIVE_MAX + 1) }).success).toBe(false);
  });
  it("keeps the tail of a long text, starting at a word", () => {
    const long = `${"alpha ".repeat(400)}the end`;
    const tail = liveTail(long, 100);
    expect(tail.length).toBeLessThanOrEqual(100);
    expect(tail.endsWith("the end")).toBe(true);
    expect(tail.startsWith("…")).toBe(true);
    expect(liveTail("short", 100)).toBe("short");
  });
  it("reads the words of a half-written JSON answer", () => {
    expect(partialSay('{"say": "Здравей! Ще прочета')).toBe("Здравей! Ще прочета");
    expect(partialSay('{"say":"a \\"quoted\\" word\\nnext')).toBe('a "quoted" word\nnext');
    // an escape cut in the middle waits for its end
    expect(partialSay('{"say": "line\\')).toBe("line");
    expect(partialSay('{"say": "caf\\u00e')).toBe("caf");
    expect(partialSay('{"say": "caf\\u00e9 done", "call": null}')).toBe("café done");
    // the call before the words: nothing to show yet
    expect(partialSay('{"call": {"tool": "read_file", "path": "src/a.ts"}')).toBeNull();
    expect(partialSay("")).toBeNull();
    // plain words with no protocol are the words
    expect(partialSay("Hello there")).toBe("Hello there");
  });
});
