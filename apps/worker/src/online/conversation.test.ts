import type * as ChildProcess from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CHAT_LIVE_MAX, CHAT_SAY_MAX, CHAT_TOOLS, ChatTurn, MandatError, subscriptionLimitError } from "@mandat/contract";
import { fakeModel } from "@mandat/research";
import type { ModelClient, ModelRequest, RouterChannel } from "@mandat/research";
import { pgliteDb } from "./pglite-db.test-helper.js";
import { DEMO_OWNER_ID, DEMO_ORG_ID, DEMO_REPO_ID, seedMinimal } from "./seed.js";
import { VISUAL_FENCE } from "@mandat/contract";
import { CHAT_SYSTEM, HARNOVA_GLOSSARY, chatSystemFor, MAX_STEPS, PROJECT_SYSTEM, answerTurn, checkAxes, checkSpec, claimConversation, conversationLoop, loadTurns, parseReply, processConversation, readReply, reapStaleConversations, runConversationOnce } from "./conversation.js";
import { unavailableReader } from "./repo-tools.js";
import type { RepoReader } from "./repo-tools.js";
import type { ChatDeps, NewTurn } from "./conversation.js";
import { chatModelFor } from "./conversation-host.js";
import { recordChatWindows } from "./limit-windows.js";

// D-531 (E10а ф. 1): the conversation without a sandbox. A key, a connection and a local model go through the proxy
// with the conversation's mdt_ token; nothing starts a process or a container. The model has its listed tools and none that
// writes; a spent budget and a passed expiry stop it; a brief is only shown.
const spawned = vi.hoisted(() => [] as string[]);
vi.mock("node:child_process", async (orig) => {
  const real = await orig<typeof ChildProcess>();
  const trap = (name: string) => (...a: unknown[]) => {
    spawned.push(`${name} ${String(a[0])}`);
    throw new Error("no process in a conversation");
  };
  return { ...real, spawn: trap("spawn"), execFile: trap("execFile"), exec: trap("exec"), fork: trap("fork"), spawnSync: trap("spawnSync"), execFileSync: trap("execFileSync") };
});

const ch: RouterChannel = { id: "x", label: "x", kind: "local", model: "m-1", enabled: true, health: "ok", quality: 1, cost: 0 };
const say = (o: unknown) => JSON.stringify(o);
const brief = { goal: "Round discounts half up", touches: ["src/cart.ts"], avoid: ["the tests"], done_when: ["the cart test passes"] };
const human = (text: string): NewTurn => ({ kind: "human", text });
const base = { budgetUsd: 1, spentUsd: 0, expiresAt: Date.now() + 60_000, now: Date.now, search: async () => [] };

describe("one answer (D-531)", () => {
  it("the system prompt names exactly the listed tools; a call to any other tool (approving included) does nothing", async () => {
    for (const t of CHAT_TOOLS) expect(CHAT_SYSTEM).toContain(`"tool": "${t}"`);
    expect(CHAT_SYSTEM.match(/\{"tool": "/g)).toHaveLength(CHAT_TOOLS.length);
    for (const bad of ["write_file", "run_shell", "fetch_url", "start_task", "approve_spec", "approve"]) expect(readReply(say({ say: "done", call: { tool: bad, path: "x" } }))).toEqual({ say: "done", call: null });
    expect(readReply("just words")).toEqual({ say: "just words", call: null });
  });
  it("the system prompts carry a short glossary of Harnova's own words, so the chat can explain them (live test 28.11)", () => {
    expect(HARNOVA_GLOSSARY.length).toBeLessThan(1400);
    for (const system of [CHAT_SYSTEM, PROJECT_SYSTEM]) {
      expect(system).toContain(HARNOVA_GLOSSARY);
      expect(system).toMatch(/sandbox/);
      expect(system).toMatch(/ledger/);
      expect(system).toMatch(/VERIFIED: every check passed/);
      expect(system).toMatch(/UNKNOWN \(shown as "Could not be checked"\): no check failed, but something could not be confirmed/);
      expect(system).toMatch(/a changed line that no test checks/);
      expect(system).toMatch(/FAILED: a check failed; nothing goes in/);
      expect(system).toMatch(/"Passed, with a note": an UNKNOWN whose only reason is changed lines no test checks/);
      expect(system).toMatch(/approves with one tap/);
    }
  });
  it("ask_user: the interview has no cap — 12 questions stay 12 (D-533 supersedes the cut at 3)", async () => {
    const twelve = Array.from({ length: 12 }, (_, i) => `${i + 1}?`);
    const client = fakeModel(ch, () => say({ say: "A few questions", call: { tool: "ask_user", questions: twelve } }));
    const r = await answerTurn({ ...base, client, turns: [human("make it better")] });
    expect(r.turns).toEqual([{ kind: "assistant", text: "A few questions", questions: twelve, brief: null, model: "m-1", usd: 0 }]);
    expect(CHAT_SYSTEM).not.toMatch(/at most 3/);
  });
  it("search_memory: the hits go back to the model, which answers once more", async () => {
    const asked: ModelRequest[] = [];
    let n = 0;
    const client = fakeModel(ch, (q) => (asked.push(q), n++ === 0 ? say({ say: "", call: { tool: "search_memory", query: "rounding" } }) : say({ say: "Got it", call: { tool: "propose_brief", brief } })));
    const r = await answerTurn({ ...base, client, turns: [human("fix rounding")], search: async (q) => [{ id: "m1", text: `we round half up (${q})` }] });
    expect(r.turns.map((t) => t.kind)).toEqual(["memory", "assistant"]);
    expect(asked[1]?.user).toContain("we round half up (rounding)");
    expect(r.turns[1]).toMatchObject({ brief });
  });
  // live test 29.11.2026: with a local model an answer took minutes and the screen said only "answering" — every turn was
  // written after the last model call. Each turn goes out (onTurn) as soon as it is made, before the next call.
  it("each turn is handed out as it is made, before the next model call", async () => {
    const seen: string[] = [];
    let n = 0;
    const client = fakeModel(ch, () => (seen.push(`call ${n}`), n++ === 0 ? say({ say: "", call: { tool: "search_memory", query: "rounding" } }) : say({ say: "Got it", call: { tool: "propose_brief", brief } })));
    const r = await answerTurn({ ...base, client, turns: [human("fix rounding")], onTurn: async (t) => void seen.push(`turn ${t.kind}`) });
    expect(seen).toEqual(["call 0", "turn memory", "call 1", "turn assistant"]);
    expect(r.turns.map((t) => t.kind)).toEqual(["memory", "assistant"]);
  });
  // D-808 (live test 29.11.2026): a local model thought for minutes behind "Harnova is answering"
  it("D-808: the model's thinking and the words it writes go out live; each call starts from nothing", async () => {
    const live: unknown[] = [];
    let n = 0;
    const client: ModelClient = {
      channel: ch,
      complete: async (r: ModelRequest) => {
        const text = n === 0 ? say({ say: "", call: { tool: "search_memory", query: "x" } }) : say({ say: "Готово", call: null });
        r.onLive?.({ kind: "thinking", text: `step ${n++}` });
        r.onLive?.({ kind: "writing", text: text.slice(0, 11) });
        r.onLive?.({ kind: "writing", text });
        return { text, inputTokens: 1, outputTokens: 1, usd: 0 };
      },
    };
    await answerTurn({ ...base, client, turns: [human("hi")], onLive: (l) => void live.push(l) });
    expect(live).toEqual([null, { kind: "thinking", text: "step 0" }, { kind: "writing", text: "" }, { kind: "writing", text: "" }, null, { kind: "thinking", text: "step 1" }, { kind: "writing", text: "Гот" }, { kind: "writing", text: "Готово" }]);
    // a long thought keeps its end
    const long: ModelClient = { channel: ch, complete: async (r: ModelRequest) => (r.onLive?.({ kind: "thinking", text: `${"word ".repeat(1000)}last` }), { text: say({ say: "ok", call: null }), inputTokens: 1, outputTokens: 1, usd: 0 }) };
    const seen: { text: string }[] = [];
    await answerTurn({ ...base, client: long, turns: [human("hi")], onLive: (l) => void (l && seen.push(l)) });
    expect(seen[0]!.text.length).toBeLessThanOrEqual(CHAT_LIVE_MAX);
    expect(seen[0]!.text.endsWith("last")).toBe(true);
  });
  it("a spent budget stops before the next call; a passed expiry stops before any call", async () => {
    const calls: string[] = [];
    const client = fakeModel(ch, () => (calls.push("call"), say({ say: "", call: { tool: "search_memory", query: "x" } })), 0.3);
    expect(await answerTurn({ ...base, client, budgetUsd: 0.5, turns: [human("hi")] })).toMatchObject({ stop: "budget", usd: 0.6 });
    expect(calls).toHaveLength(2);
    expect(await answerTurn({ ...base, client, budgetUsd: 0.5, spentUsd: 0.5, turns: [human("hi")] })).toMatchObject({ stop: "budget", turns: [], usd: 0 });
    expect(await answerTurn({ ...base, client, expiresAt: Date.now() - 1, turns: [human("hi")] })).toMatchObject({ stop: "expired", turns: [] });
    expect(calls).toHaveLength(2);
  });
  it("an overloaded provider is its own stop (the person can pick another model)", async () => {
    const client: ModelClient = { channel: ch, complete: async () => Promise.reject(new Error("model endpoint answered 529")) };
    expect(await answerTurn({ ...base, client, turns: [human("hi")] })).toMatchObject({ stop: "overloaded", error: "model endpoint answered 529" });
    const down: ModelClient = { channel: ch, complete: async () => Promise.reject(new Error("model endpoint unreachable")) };
    expect(await answerTurn({ ...base, client: down, turns: [human("hi")] })).toMatchObject({ stop: "failed" });
  });
  it("D-780: an account that is not answering is a failure with that cause, so the screen can offer another account", async () => {
    const client: ModelClient = { channel: ch, complete: async () => Promise.reject(new MandatError("E_ACCOUNT_NOT_RESPONDING", "account_not_responding")) };
    expect(await answerTurn({ ...base, client, turns: [human("hi")] })).toMatchObject({ stop: "failed", error: "account_not_responding" });
  });
  it("live test 24.11: a spent subscription is the limit stop with its reset, not a failure", async () => {
    const client: ModelClient = { channel: ch, complete: async () => Promise.reject(new MandatError("E_SUBSCRIPTION_LIMIT", subscriptionLimitError("2026-11-26T09:00:00.000Z"))) };
    expect(await answerTurn({ ...base, client, turns: [human("hi")] })).toMatchObject({ stop: "limit", error: "subscription_limit resets 2026-11-26T09:00:00.000Z" });
  });
});

// D-533 (М1 Х1–Х2): the interview — read-only repo tools, the six axes and the spec, ready only when nothing is open.
const known = { code: "existing", reference: "none", divisible: "no", proof: ["tests"], risk: { level: "low", outward: false }, size: "m" };
const spec = {
  goal: "Round discounts half up",
  product: "The cart rounds a discount that ends in .5 up.",
  criteria: [{ id: "AC-1", when: "a discount ends in .5", shall: "round it up", proof: "tests" }],
  unchanged: ["whole-number totals"],
  out_of_scope: ["currencies"],
  profile: "other",
};
const script = (...answers: unknown[]) => {
  const asked: ModelRequest[] = [];
  const client = fakeModel(ch, (q) => {
    asked.push(q);
    const a = answers[Math.min(asked.length - 1, answers.length - 1)];
    return typeof a === "string" ? a : say(a);
  });
  return { client, asked };
};
const reader = (over: Partial<RepoReader> = {}): RepoReader => ({ ...unavailableReader, ...over });

describe("the interview (D-533)", () => {
  it("D-770 (live test 27.11): a brief or spec that names a new test file puts it where the runner collects it", () => {
    expect(CHAT_SYSTEM).toMatch(/new test file, first read the project's test config/);
    expect(CHAT_SYSTEM).toMatch(/a test file outside those patterns never runs/);
  });
  it("live test 18.11: criteria are only new behavior; what must keep working goes in unchanged (an oracle needs every criterion red on the current code)", () => {
    expect(CHAT_SYSTEM).toMatch(/criteria are only for NEW behavior/);
    expect(CHAT_SYSTEM).toMatch(/goes in "unchanged", never in the criteria/);
    // live test 18.11 (2): "the other files of the project" is a scope limit, not a behavior a test can pin
    expect(CHAT_SYSTEM).toMatch(/every "unchanged" item is a behavior a test can pin/i);
    expect(CHAT_SYSTEM).toMatch(/limits on which files may change go in "out_of_scope"/);
  });
  it("unknown axes keep the interview going: the model sees them, and a spec is not ready while any is unknown", async () => {
    const m = script(
      { say: "", call: { tool: "propose_axes", axes: { ...known, size: "unknown" } } },
      { say: "", call: { tool: "propose_spec", spec } },
      { say: "How big is it?", call: { tool: "ask_user", questions: ["How many screens does it touch?"] } },
    );
    const r = await answerTurn({ ...base, client: m.client, turns: [human("round discounts half up")] });
    expect(r.turns.map((t) => t.kind)).toEqual(["axes", "spec", "assistant"]);
    expect(r.turns[0]).toMatchObject({ kind: "axes", profile: "feature", unknown: ["size"] });
    expect(r.turns[1]).toMatchObject({ kind: "spec", ready: false, unknown: ["size"], untestable: [], spec: { profile: "feature" } });
    expect(m.asked[0]?.user).toContain("Axes: not proposed yet");
    expect(m.asked[1]?.user).toContain("Unknown axes: size.");
    expect(m.asked[2]?.user).toContain("Spec: not ready (unknown axes: size; untestable criteria: none)");
    expect(r.turns[2]).toMatchObject({ kind: "assistant", questions: ["How many screens does it touch?"] });
  });
  it("a spec with an untestable criterion is not ready; the fixed one is, and ends the answer", async () => {
    const vague = { ...spec, criteria: [...spec.criteria, { id: "AC-2", when: "a person looks at the cart", shall: "it feels right", proof: "human" }, { id: "AC-3", when: " ", shall: "x", proof: "tests" }] };
    const m = script({ say: "", call: { tool: "propose_axes", axes: known } }, { say: "", call: { tool: "propose_spec", spec: vague } }, { say: "Ready for you", call: { tool: "propose_spec", spec } }, { say: "never asked", call: null });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("round discounts half up")] });
    expect(r.turns.map((t) => t.kind)).toEqual(["axes", "spec", "spec", "assistant"]);
    expect(r.turns[1]).toMatchObject({ ready: false, unknown: [], untestable: ["AC-2", "AC-3"] });
    expect(m.asked[2]?.user).toContain("untestable criteria: AC-2, AC-3");
    expect(r.turns[2]).toMatchObject({ ready: true, unknown: [], untestable: [] });
    expect(r.turns[3]).toMatchObject({ kind: "assistant", text: "Ready for you" });
    expect(m.asked).toHaveLength(3);
  });
  it("a malformed spec or axes come back to the model as problems, not as a lost call; without axes no spec is ready", async () => {
    expect(checkSpec({ ...spec, criteria: [] }, [])).toMatchObject({ kind: "tool", tool: "propose_spec", ok: false });
    expect(checkAxes({ ...known, size: "huge" })).toMatchObject({ kind: "tool", tool: "propose_axes", ok: false });
    expect(checkSpec(spec, [])).toMatchObject({ kind: "spec", ready: false, unknown: ["code", "reference", "divisible", "proof", "risk", "size"] });
    expect(checkAxes(known, "tests")).toMatchObject({ kind: "axes", hint: "tests", profile: "tests" });
    expect(checkAxes(known, "nonsense")).toMatchObject({ kind: "axes", hint: null, profile: "feature" });
    const m = script({ say: "", call: { tool: "propose_spec", spec: { goal: "" } } }, { say: "Let me ask", call: null });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("x")] });
    expect(r.turns[0]).toMatchObject({ kind: "tool", ok: false });
    expect(m.asked[1]?.user).toMatch(/\[propose_spec "spec"\] refused or failed: .*goal/);
  });
  it("the repo tools: the contents reach the model inside the answer, a refusal reaches it as a note", async () => {
    const calls: string[] = [];
    const repo = reader({
      readFile: async (p, from, to) => (calls.push(`read ${p} ${from ?? ""}-${to ?? ""}`), { ok: true, text: "1| export const CONTENTS_SEEN = 1;", note: "lines 1-1 of 1" }),
      grep: async (q, p) => (calls.push(`grep ${q} ${p ?? ""}`), { ok: false, note: "refused: the path is outside the project" }),
      listDir: async (p) => (calls.push(`ls ${p}`), { ok: true, text: "src/", note: "1 entries" }),
    });
    const m = script({ say: "", call: { tool: "list_dir", path: "" } }, { say: "", call: { tool: "read_file", path: "src/a.ts", from_line: 1, to_line: 9 } }, { say: "", call: { tool: "grep", pattern: "round", path: "../" } }, { say: "Read it", call: null });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("look at the cart")], repo });
    expect(calls).toEqual(["ls ", "read src/a.ts 1-9", "grep round ../"]);
    expect(m.asked[2]?.user).toContain("CONTENTS_SEEN");
    expect(m.asked[3]?.user).toContain('[grep "round in ../"] refused or failed: refused: the path is outside the project');
    expect(r.turns.map((t) => t.kind)).toEqual(["tool", "tool", "tool", "assistant"]);
    // without a mirror every repo tool says the project is not on this computer
    const n = script({ say: "", call: { tool: "read_file", path: "package.json" } }, { say: "ok", call: null });
    await answerTurn({ ...base, client: n.client, turns: [human("x")] });
    expect(n.asked[1]?.user).toContain("the project is not on this computer");
  });
});

// D-533, the live test of 17.11.2026 (Claude subscription, local/luxproof): a reply began with an XML-style
// `<invoke name="list_dir">` block, then JSON, then a "Correction:" line and JSON again. The call never ran and the raw
// text reached the thread. Only the JSON protocol counts; stray tags are ignored and never run; nothing raw is shown.
const LIVE = [
  '<invoke name="list_dir">',
  "</invoke>",
  say({ say: "Let me look at the tests.", call: { tool: "list_dir", path: "packages/engine/tests" } }),
  "Correction: the folder is test, not tests.",
  say({ say: "Let me look at the tests.", call: { tool: "list_dir", path: "packages/engine/test" } }),
].join("\n");
const visible = (turns: readonly NewTurn[]) => JSON.stringify(turns.map((t) => (t.kind === "assistant" ? t.text : t.kind === "tool" ? `${t.target} ${t.note}` : "")));

describe("a reply that is not one clean JSON object (D-533, live test)", () => {
  it("parseReply takes the one valid object around extra text, the last one after a correction, and never a tag", () => {
    expect(parseReply(`Sure.\n${say({ say: "ok", call: { tool: "list_dir", path: "src" } })}\nDone.`)).toEqual({ kind: "reply", reply: { say: "ok", call: { tool: "list_dir", path: "src" } } });
    expect(parseReply(LIVE)).toEqual({ kind: "reply", reply: { say: "Let me look at the tests.", call: { tool: "list_dir", path: "packages/engine/test" } } });
    expect(parseReply('<invoke name="list_dir">\n<parameter name="path">src</parameter>\n</invoke>')).toEqual({ kind: "garbled" });
    expect(parseReply('{"say": "a } in a string", "call": null}')).toEqual({ kind: "reply", reply: { say: "a } in a string", call: null } });
    expect(parseReply("Hi! How can I help?")).toEqual({ kind: "prose", say: "Hi! How can I help?" });
    expect(parseReply('{"oops": ')).toEqual({ kind: "garbled" });
    expect(parseReply(say({ say: "<invoke name=\"x\"></invoke>Looking.", call: null }))).toEqual({ kind: "reply", reply: { say: "Looking.", call: null } });
  });
  // D-804 (live test 28.11, Qwen3.6-35B-A3B on llama.cpp): a local model answered the bare call, without the envelope
  it("a bare call ({tool, …}) or one with its words beside it is the call, not an unreadable answer", () => {
    expect(parseReply('{"tool": "read_file", "path": "src/format.ts"}')).toEqual({ kind: "reply", reply: { say: "", call: { tool: "read_file", path: "src/format.ts" } } });
    expect(parseReply('{"say": "Let me look.", "tool": "list_dir", "path": "src"}')).toEqual({ kind: "reply", reply: { say: "Let me look.", call: { tool: "list_dir", path: "src" } } });
    expect(parseReply('{"tool": "read_file"}')).toMatchObject({ kind: "badcall", tool: "read_file" });
    expect(parseReply('{"tool": "rm_rf", "path": "/"}')).toEqual({ kind: "garbled" });
  });
  // D-902, live test 3.12.2026 (Sonnet 5.5 through the subscription): the model drew the diagram as a fenced block
  // BESIDE the JSON reply, then said "I showed the diagram above" — the drawing was lost
  it("a harnova-visual block beside the JSON reply is kept: it goes before the words, once, within the say limit", () => {
    const block = `\`\`\`${VISUAL_FENCE}\n{"kind":"diagram","title":"Cart","nodes":[{"id":"a","label":"A"}],"edges":[]}\n\`\`\``;
    const r = parseReply(`${block}\n${say({ say: "I showed the diagram above.", call: { tool: "ask_user", questions: ["Which rate?"] } })}`);
    expect(r).toMatchObject({ kind: "reply", reply: { say: `${block}\n\nI showed the diagram above.`, call: { tool: "ask_user" } } });
    // already inside say: not twice
    const inside = parseReply(say({ say: `${block}\nHere.`, call: null }));
    expect(inside).toMatchObject({ kind: "reply", reply: { say: `${block}\nHere.` } });
    // a block that does not fit next to the words is dropped, the words stay whole
    const big = `\`\`\`${VISUAL_FENCE}\n{"kind":"doc","title":"x","markdown":"${"y".repeat(CHAT_SAY_MAX - 10)}"}\n\`\`\``;
    expect(parseReply(`${big}\n${say({ say: "Words.", call: null })}`)).toMatchObject({ kind: "reply", reply: { say: "Words." } });
    // D-903: a widget of 10 000 characters (over the old 8 000) still fits
    const widget = `\`\`\`${VISUAL_FENCE}\n{"kind":"html","title":"Calc","html":"${"<b>1</b>".repeat(1250)}"}\n\`\`\``;
    expect(widget.length).toBeGreaterThan(10000);
    expect(parseReply(`${widget}\n${say({ say: "Try it.", call: null })}`)).toMatchObject({ kind: "reply", reply: { say: `${widget}\n\nTry it.` } });
  });
  it("the live reply: the list_dir call runs, the loop goes on, and the thread shows only say and the tool line", async () => {
    const calls: string[] = [];
    const repo = { ...unavailableReader, listDir: async (p: string) => (calls.push(p), { ok: true as const, text: "vec3.test.ts (120 B)", note: "1 entries" }), readFile: async () => ({ ok: true as const, text: "1| export {}", note: "lines 1-1 of 1" }) };
    const m = script({ say: "", call: { tool: "read_file", path: "packages/engine/src/geometry/vec3.ts" } }, LIVE, { say: "I see the test file.", call: null });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("add add/scale to vec3.ts and propose a spec")], repo });
    expect(calls).toEqual(["packages/engine/test"]);
    expect(r.turns.map((t) => t.kind)).toEqual(["tool", "tool", "assistant"]);
    expect(r.turns.at(-1)).toMatchObject({ kind: "assistant", text: "I see the test file." });
    expect(visible(r.turns)).not.toMatch(/invoke|Correction|"tool"|\{/);
  });
  it("an unreadable reply gets one correction round; a valid call from it runs and the loop continues", async () => {
    const calls: string[] = [];
    const repo = { ...unavailableReader, listDir: async (p: string) => (calls.push(p), { ok: true as const, text: "a.ts (1 B)", note: "1 entries" }) };
    const m = script('<invoke name="list_dir">\n</invoke>', { say: "", call: { tool: "list_dir", path: "src" } }, { say: "Done looking.", call: null });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("look")], repo });
    expect(m.asked[1]?.user).toContain("could not be read");
    expect(calls).toEqual(["src"]);
    expect(r.turns.map((t) => t.kind)).toEqual(["tool", "assistant"]);
    expect(visible(r.turns)).not.toMatch(/invoke/);
  });
  it("a correction round does not use up a step: a call that arrives from it on the last step still runs", async () => {
    const calls: string[] = [];
    const repo = { ...unavailableReader, listDir: async (p: string) => (calls.push(p), { ok: true as const, text: "", note: "0 entries" }) };
    let n = 0;
    const client = fakeModel(ch, () => (n++ === 0 ? "<invoke>" : say({ say: "still looking", call: { tool: "list_dir", path: `d${n}` } })));
    const r = await answerTurn({ ...base, client, turns: [human("look")], repo });
    expect(n).toBe(MAX_STEPS + 1);
    expect(calls).toHaveLength(MAX_STEPS);
    expect(r.turns.at(-1)).toMatchObject({ kind: "assistant", text: "still looking" });
  });
  it("live test 18.11: an extra key around the reply does not drop the call (propose_axes runs)", async () => {
    const m = script({ say: "Recording the axes.", thought: "small and clear", call: { tool: "propose_axes", axes: known } }, { say: "Next the spec.", call: null });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("add vector ops")] });
    expect(r.turns.map((t) => t.kind)).toEqual(["axes", "assistant"]);
  });
  it("live test 18.11: a call to a listed tool in the wrong shape goes back to the model with the problems, and its next call runs", async () => {
    const m = script({ say: "Recording the axes.", call: { tool: "propose_axes", axes: known, reason: "small" } }, { say: "", call: { tool: "propose_axes", axes: known } }, { say: "Now the spec.", call: null });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("add vector ops")] });
    expect(r.turns.map((t) => t.kind)).toEqual(["tool", "axes", "assistant"]);
    expect(r.turns[0]).toMatchObject({ kind: "tool", tool: "propose_axes", ok: false });
    expect((r.turns[0] as { note: string }).note).toMatch(/reason/);
    expect(m.asked[1]?.user).toMatch(/propose_axes/);
  });
  it("live test 24.11: an ask_user with a question over the limit goes back to the model, never a silent answer without its questions", async () => {
    const long = `Да пипаме ли src/payments/payment.ts? ${"x".repeat(300)}`;
    const m = script({ say: "Трябва да изясня няколко неща.", call: { tool: "ask_user", questions: ["Кой одобрява?", long] } }, { say: "Трябва да изясня няколко неща.", call: { tool: "ask_user", questions: ["Кой одобрява?", "Да пипаме ли src/payments/payment.ts?"] } });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("лоялност и подаръчни карти")] });
    expect(r.turns.map((t) => t.kind)).toEqual(["tool", "assistant"]);
    expect(r.turns[0]).toMatchObject({ kind: "tool", tool: "ask_user", ok: false });
    expect((r.turns[0] as { note: string }).note).toMatch(/questions\.1/);
    expect(r.turns[1]).toMatchObject({ kind: "assistant", questions: ["Кой одобрява?", "Да пипаме ли src/payments/payment.ts?"] });
    expect(ChatTurn.safeParse({ ...r.turns[0], seq: 1, at: "2026-11-24T08:00:00Z" }).success).toBe(true);
  });
  it("a propose_brief in the wrong shape goes back to the model too", async () => {
    const m = script({ say: "Here is the brief.", call: { tool: "propose_brief", brief: { goal: "x" } } }, { say: "Here is the brief.", call: { tool: "propose_brief", brief } });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("fix rounding")] });
    expect(r.turns.map((t) => t.kind)).toEqual(["tool", "assistant"]);
    expect(r.turns[0]).toMatchObject({ kind: "tool", tool: "propose_brief", ok: false });
    expect(r.turns[1]).toMatchObject({ brief });
  });
  it("nothing readable even after the correction: a marked answer without the raw text", async () => {
    const m = script('<invoke name="list_dir">\n</invoke>\n{"say": broken', "</invoke> still not JSON {");
    const r = await answerTurn({ ...base, client: m.client, turns: [human("look")] });
    expect(m.asked).toHaveLength(2);
    expect(r.turns).toEqual([{ kind: "assistant", text: "", questions: [], brief: null, model: "m-1", usd: 0, unreadable: true }]);
  });
});

describe("the model of a conversation on this computer (D-531)", () => {
  let server: ReturnType<typeof createServer>;
  let url = "";
  const seen: { path: string; key: string; body: { model?: string; tools?: unknown; stream?: boolean } }[] = [];
  const secretPath = path.join(mkdtempSync(path.join(tmpdir(), "chat-")), "secret");
  beforeAll(async () => {
    writeFileSync(secretPath, Buffer.alloc(32, 7));
    server = createServer((req, res) => {
      let b = "";
      req.on("data", (c: Buffer) => (b += c.toString()));
      req.on("end", () => {
        seen.push({ path: req.url ?? "", key: String(req.headers["x-api-key"] ?? req.headers.authorization ?? "").replace(/^Bearer /, ""), body: JSON.parse(b) as { model?: string; stream?: boolean } });
        // D-808: the conversation's model streams (server-sent events), so a slow model is never cut at the headers' timeout
        const ev = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${say({ type, ...data })}\n\n`;
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(ev("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } }));
        res.write(ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }));
        res.write(ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: say({ say: "Hi! What should change?", call: null }) } }));
        res.write(ev("content_block_stop", { index: 0 }));
        res.write(ev("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } }));
        res.end(ev("message_stop", {}));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const route = (agent: string) => ({ id: "c_test1", agent, model: "claude-sonnet-5-5", budgetUsd: 0.5, expiresAt: Math.floor(Date.now() / 1000) + 3600 });
  it("a key and a local connection answer through the proxy with an mdt_ token — no process, no container, no tools", async () => {
    const profileExec = vi.fn(async () => "");
    for (const agent of ["claude", "claude+ollama"]) {
      const m = chatModelFor({ proxy: { url, secretPath }, profileExec }, route(agent));
      if (!m.ok) throw new Error(m.why);
      const r = await answerTurn({ ...base, client: m.client, turns: [human("hi")] });
      expect(r.turns[0]).toMatchObject({ kind: "assistant", text: "Hi! What should change?" });
    }
    expect(profileExec).not.toHaveBeenCalled();
    expect(spawned).toEqual([]);
    expect(seen.map((s) => s.path)).toEqual(["/v1/messages", "/v1/messages"]);
    for (const s of seen) {
      expect(s.key).toMatch(/^mdt_/);
      expect(s.body.tools).toBeUndefined();
      expect(s.body.stream).toBe(true);
    }
    const claims = (k: string) => JSON.parse(Buffer.from(k.slice(4).split(".")[0] as string, "base64url").toString()) as { t: string; r: string; b: number; e: number; u?: string };
    expect(claims(seen[0]!.key)).toMatchObject({ t: "c_test1", r: "c_test1_0", b: 0.5 });
    expect(claims(seen[1]!.key).u).toBe("ollama");
  });
  it("a Claude subscription uses the profile's CLI (D-295); a demo agent answers from a script; unknown ones are refused", async () => {
    const profileExec = vi.fn(async (_profile: string, _argv: string[], _stdin: string) => say({ type: "result", is_error: false, result: say({ say: "hello", call: null }), usage: {} }));
    const m = chatModelFor({ proxy: null, profileExec }, route("claude@personal"));
    if (!m.ok) throw new Error(m.why);
    expect((await m.client.complete({ system: "s", user: "u", maxTokens: 10, json: true })).text).toContain("hello");
    expect(profileExec.mock.calls[0]?.[0]).toBe("personal");
    const demo = chatModelFor({ proxy: null, profileExec: null }, route("fake:honest-fix"));
    expect(demo.ok).toBe(true);
    expect(chatModelFor({ proxy: null, profileExec: null }, route("claude")).ok).toBe(false);
    expect(chatModelFor({ proxy: { url, secretPath }, profileExec: null }, route("gemini+g1")).ok).toBe(false);
    expect(chatModelFor({ proxy: { url, secretPath }, profileExec: null }, { ...route("claude"), model: null }).ok).toBe(false);
  });
});

describe("the conversation queue (D-531)", () => {
  let db: Awaited<ReturnType<typeof pgliteDb>>;
  beforeAll(async () => {
    db = await pgliteDb();
    await seedMinimal(db, { remoteUrl: "file:///tmp/x.git" });
  });
  afterAll(() => db.end());
  const open = async (id: string, text: string, o: { budget?: number; expires?: string; agent?: string } = {}) => {
    await db.query("insert into public.conversations (id, org_id, repo_id, created_by, agent, model, budget_usd, expires_at) values ($1, $2::uuid, $3::uuid, $4::uuid, $7, 'm-1', $5, now() + $6::interval)", [id, DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID, o.budget ?? 0.5, o.expires ?? "2 hours", o.agent ?? "claude"]);
    await db.query("insert into public.conversation_turns (org_id, conversation_id, seq, kind, data) values ($1::uuid, $2, 0, 'human', $3::jsonb)", [DEMO_ORG_ID, id, JSON.stringify({ text })]);
  };
  const status = async (id: string) => (await db.query<{ status: string; usd: number; error: string | null }>("select status, usd::float8 as usd, error from public.conversations where id = $1", [id])).rows[0];
  const memories = async () => Number((await db.query<{ n: number }>("select count(*)::int as n from public.memory_items")).rows[0]?.n);
  const deps = (client: ModelClient): ChatDeps => ({ db, modelFor: () => ({ ok: true, client }) });

  it("hi: the answer is written as a turn and the conversation waits for the person; no task, no memory", async () => {
    const before = await memories();
    await open("c_hi", "hi");
    expect(await runConversationOnce(deps(fakeModel(ch, () => say({ say: "Hi there", call: null }), 0.01)))).toBe("c_hi");
    expect((await loadTurns(db, "c_hi")).map((t) => t.kind)).toEqual(["human", "assistant"]);
    expect(await status("c_hi")).toMatchObject({ status: "idle", usd: 0.01 });
    expect(await memories()).toBe(before);
    expect((await db.query("select 1 from public.tasks")).rows).toEqual([]);
  });
  it("propose_brief only shows the brief: no task is made", async () => {
    await open("c_brief", "round discounts half up");
    await runConversationOnce(deps(fakeModel(ch, () => say({ say: "Here it is", call: { tool: "propose_brief", brief } }))));
    expect((await loadTurns(db, "c_brief")).at(-1)).toMatchObject({ kind: "assistant", brief });
    expect((await db.query("select 1 from public.tasks")).rows).toEqual([]);
    expect((await db.query<{ phase: string; task_id: string | null }>("select phase, task_id from public.conversations where id = 'c_brief'")).rows[0]).toEqual({ phase: "conversation", task_id: null });
  });
  it("memory is read; it is written only when the person said remember", async () => {
    const before = await memories();
    await open("c_mem", "remember: answer in short sentences");
    await runConversationOnce(deps(fakeModel(ch, () => say({ say: "Noted", call: null }))));
    expect(await memories()).toBe(before + 1);
    let user = "";
    await open("c_mem2", "how should you answer?");
    let n = 0;
    await runConversationOnce(deps(fakeModel(ch, (q) => (n++ === 0 ? say({ say: "", call: { tool: "search_memory", query: "answer short sentences" } }) : ((user = q.user), say({ say: "Short", call: null }))))));
    expect(user).toContain("answer in short sentences");
    expect((await loadTurns(db, "c_mem2")).map((t) => t.kind)).toEqual(["human", "memory", "assistant"]);
    expect(await memories()).toBe(before + 1);
  });
  it("ML1 (AC-1.5): what search_memory showed in the interview is an exposure with slot interview; not a use", async () => {
    const ex = (await db.query<{ slot: string; conversation_id: string; task_id: string | null; uses: number }>(
      "select e.slot, e.conversation_id, e.task_id, m.uses from public.memory_exposures e join public.memory_items m on m.id = e.item_id where e.conversation_id = 'c_mem2'",
    )).rows;
    expect(ex).toEqual([{ slot: "interview", conversation_id: "c_mem2", task_id: null, uses: 0 }]);
  });
  it("a spent budget and a passed expiry stop the conversation with that status and no model call", async () => {
    const never = fakeModel(ch, () => {
      throw new Error("no call");
    });
    await open("c_broke", "hi", { budget: 0 });
    await runConversationOnce(deps(never));
    expect((await status("c_broke"))?.status).toBe("budget");
    await open("c_old", "hi", { expires: "-1 minute" });
    await runConversationOnce(deps(never));
    expect((await status("c_old"))?.status).toBe("expired");
    await open("c_spend", "hi", { budget: 0.05 });
    await runConversationOnce(deps(fakeModel(ch, () => say({ say: "ok", call: null }), 0.06)));
    expect(await status("c_spend")).toMatchObject({ status: "budget", usd: 0.06 });
  });
  // live test 27.11.2026 (D-780): an account that went silent, and the same while its last known window was spent
  const silent = (code: "E_ACCOUNT_NOT_RESPONDING" | "E_SUBSCRIPTION_LIMIT", msg: string): ModelClient => ({ channel: ch, complete: async () => Promise.reject(new MandatError(code, msg)) });
  it("D-780: a silent account with no known limit fails as account_not_responding (never a bare timeout)", async () => {
    await open("c_silent", "hi", { agent: "claude@quiet" });
    await runConversationOnce(deps(silent("E_ACCOUNT_NOT_RESPONDING", "account_not_responding")));
    expect(await status("c_silent")).toMatchObject({ status: "failed", error: "account_not_responding" });
  });
  it("D-780: a silent account whose last known window is used up stops as the limit 'likely', with that window's reset", async () => {
    const resets = new Date(Date.now() + 3 * 3600_000).toISOString();
    await open("c_seen", "hi", { agent: "claude@spent" });
    await recordChatWindows(db, { conversation: "c_seen", agent: "claude@spent", at: new Date().toISOString(), windows: [{ id: "five_hour", minutes: 300, used: 1, resets_at: resets, status: "allowed" }, { id: "seven_day", minutes: 10080, used: 0.34, resets_at: new Date(Date.now() + 86400_000).toISOString(), status: "allowed" }] });
    await open("c_hang", "hi", { agent: "claude@spent" });
    await db.query("update public.conversations set status = 'idle' where id = 'c_seen'");
    const c = await claimConversation(db);
    expect(c?.id).toBe("c_hang");
    expect(await processConversation(deps(silent("E_ACCOUNT_NOT_RESPONDING", "account_not_responding")), c!)).toBe("limit");
    expect(await status("c_hang")).toMatchObject({ status: "limit", error: `subscription_limit likely resets ${resets}` });
    // the CLI retried a 429 (the limit, said by the provider) but gave no reset: the known window's reset fills it in
    await open("c_429", "hi", { agent: "claude@spent" });
    await runConversationOnce(deps(silent("E_SUBSCRIPTION_LIMIT", "subscription_limit")));
    expect(await status("c_429")).toMatchObject({ status: "limit", error: `subscription_limit resets ${resets}` });
    // another account's spent window says nothing about this one
    await open("c_other", "hi", { agent: "claude@quiet2" });
    await runConversationOnce(deps(silent("E_ACCOUNT_NOT_RESPONDING", "account_not_responding")));
    expect(await status("c_other")).toMatchObject({ status: "failed", error: "account_not_responding" });
  });
  it("D-808: the conversation carries the model's thinking while it answers, and nothing once the answer ended", async () => {
    await open("c_live", "hi");
    const liveOf = async () => (await db.query<{ live: unknown }>("select live from public.conversations where id = 'c_live'")).rows[0]?.live ?? null;
    let during: unknown = null;
    const client: ModelClient = {
      channel: ch,
      complete: async (r: ModelRequest) => {
        r.onLive?.({ kind: "thinking", text: "Reading the cart" });
        for (let i = 0; i < 100 && during === null; i++) {
          during = await liveOf();
          if (during === null) await new Promise((res) => setTimeout(res, 10));
        }
        return { text: say({ say: "Hi", call: null }), inputTokens: 1, outputTokens: 1, usd: 0 };
      },
    };
    expect(await runConversationOnce({ ...deps(client), liveMs: 5 })).toBe("c_live");
    expect(during).toEqual({ kind: "thinking", text: "Reading the cart" });
    expect(await liveOf()).toBeNull();
    expect((await status("c_live"))?.status).toBe("idle");
  });
  it("an unusable model fails with the reason; a dead worker's conversation is reaped", async () => {
    await open("c_nomodel", "hi");
    const c = await claimConversation(db);
    expect(await processConversation({ db, modelFor: () => ({ ok: false, why: "no model chosen" }) }, c!)).toBe("failed");
    expect(await status("c_nomodel")).toMatchObject({ status: "failed", error: "no model chosen" });
    await open("c_dead", "hi");
    await db.query("update public.conversations set status = 'running', heartbeat_at = now() - interval '5 minutes' where id = 'c_dead'");
    expect(await reapStaleConversations(db)).toEqual(["c_dead"]);
    expect(spawned).toEqual([]);
  });
  it("D-533: the axes and a ready spec are stored on the conversation; file contents are never stored or logged; nothing is approved", async () => {
    await open("c_spec", "round discounts half up");
    const logs: string[] = [];
    const repo = reader({ readFile: async () => ({ ok: true, text: "1| const CONTENTS_SEEN = 1;", note: "lines 1-1 of 1" }) });
    let n = 0;
    const answers = [{ say: "", call: { tool: "read_file", path: "src/cart.ts" } }, { say: "", call: { tool: "propose_axes", axes: known } }, { say: "Approve it if it looks right", call: { tool: "propose_spec", spec } }];
    await runConversationOnce({ db, modelFor: () => ({ ok: true, client: fakeModel(ch, () => say(answers[n++])) }), readerFor: () => repo, log: (l) => logs.push(l) });
    const turns = await loadTurns(db, "c_spec");
    expect(turns.map((t) => t.kind)).toEqual(["human", "tool", "axes", "spec", "assistant"]);
    expect(turns[1]).toEqual({ seq: 1, at: expect.any(String), kind: "tool", tool: "read_file", target: "src/cart.ts", ok: true, note: "lines 1-1 of 1" });
    const raw = (await db.query<{ data: unknown }>("select data from public.conversation_turns where conversation_id = 'c_spec'")).rows;
    expect(JSON.stringify(raw)).not.toContain("CONTENTS_SEEN");
    expect(logs.join("\n")).not.toContain("CONTENTS_SEEN");
    const row = async () => (await db.query<{ profile: string; unknown_axes: string[]; spec_ready: boolean; spec_hash: string; approved_spec_hash: string | null; axes: unknown }>("select profile, unknown_axes, spec_ready, spec_hash, approved_spec_hash, axes from public.conversations where id = 'c_spec'")).rows[0];
    const c = await row();
    expect(c).toMatchObject({ profile: "feature", unknown_axes: [], spec_ready: true, approved_spec_hash: null, axes: known });
    expect(c?.spec_hash).toBe(turns[3]?.kind === "spec" ? turns[3].hash : "");
    // an approval of this hash survives only while the spec is the same; another spec drops it
    await db.query("update public.conversations set approved_spec = spec, approved_spec_hash = spec_hash, approved_at = now() where id = 'c_spec'");
    await db.query("insert into public.conversation_turns (org_id, conversation_id, seq, kind, data) values ($1::uuid, 'c_spec', 5, 'human', $2::jsonb)", [DEMO_ORG_ID, JSON.stringify({ text: "change the goal" })]);
    await db.query("update public.conversations set status = 'queued' where id = 'c_spec'");
    await runConversationOnce({ db, modelFor: () => ({ ok: true, client: fakeModel(ch, () => say({ say: "New one", call: { tool: "propose_spec", spec: { ...spec, goal: "Round half even" } } })) }), readerFor: () => repo });
    expect(await row()).toMatchObject({ spec_ready: true, approved_spec_hash: null });
    expect((await db.query("select 1 from public.tasks")).rows).toEqual([]);
  });
  it("D-533: a project that is not on this computer — the repo tools report it unavailable", async () => {
    await db.query("update public.repos set remote_url = 'https://github.com/o/r.git' where id = $1::uuid", [DEMO_REPO_ID]);
    await open("c_far", "look at the cart");
    const asked: string[] = [];
    let n = 0;
    await runConversationOnce(deps(fakeModel(ch, (q) => (asked.push(q.user), n++ === 0 ? say({ say: "", call: { tool: "list_dir", path: "" } }) : say({ say: "I cannot see it", call: null })))));
    expect(asked[1]).toContain("the project is not on this computer");
    expect((await loadTurns(db, "c_far"))[1]).toMatchObject({ kind: "tool", ok: false, note: "the project is not on this computer" });
    expect(spawned).toEqual([]);
  });
});

describe("a saved Other profile is offered again (D-552)", () => {
  // axes no named profile fits: existing code, nothing to compare with, proof by numbers → "other"
  const other = { ...known, proof: ["numbers"] };
  it("an Other profile with a saved one for the same axes names it to the model; a named profile never looks", async () => {
    const keys: string[] = [];
    const saved = (k: string) => (keys.push(k), Promise.resolve(k.startsWith("v1|existing|none|") ? "Speed up the reports" : null));
    const m = script({ say: "", call: { tool: "propose_axes", axes: other } }, { say: "ok", call: null });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("make the reports faster")], saved });
    expect(r.turns[0]).toMatchObject({ kind: "axes", profile: "other", saved: "Speed up the reports" });
    expect(m.asked[1]?.user).toContain('A saved profile fits: "Speed up the reports"');
    const m2 = script({ say: "", call: { tool: "propose_axes", axes: known } }, { say: "ok", call: null });
    const before = keys.length;
    const r2 = await answerTurn({ ...base, client: m2.client, turns: [human("x")], saved });
    expect(r2.turns[0]).not.toHaveProperty("saved");
    expect(keys).toHaveLength(before);
  });
});

describe("the interview of a whole project (D-557)", () => {
  const project = { product: "An online shop", users: ["customers"], works_today: ["checkout"], must_not_break: ["no discount at 50"], commands: { test: "pnpm test" }, stack: ["TypeScript"], approver: "Simo", budget_usd: 5, notes: [] };
  it("a project conversation has its own instructions; a brief the server reads ends the answer; a bad one goes back", async () => {
    expect(PROJECT_SYSTEM).toContain('"tool": "propose_project"');
    expect(PROJECT_SYSTEM).not.toContain('"tool": "propose_spec"');
    const m = script({ say: "", call: { tool: "propose_project", brief: { product: "" } } }, { say: "Here is what I understood", call: { tool: "propose_project", brief: project } }, { say: "never", call: null });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("get to know the project")], purpose: "project" });
    expect(m.asked[0]?.system).toBe(PROJECT_SYSTEM);
    expect(r.turns.map((t) => t.kind)).toEqual(["tool", "project", "assistant"]);
    expect(r.turns[0]).toMatchObject({ kind: "tool", tool: "propose_project", ok: false });
    expect(r.turns[1]).toMatchObject({ kind: "project", ready: true, missing: [], brief: { product: "An online shop" } });
    expect(m.asked[1]?.user).toContain("Project brief: not proposed yet");
    expect(m.asked).toHaveLength(2);
  });
  it("a brief that lacks a test command is not ready; the model is told what is missing", async () => {
    const m = script({ say: "", call: { tool: "propose_project", brief: { ...project, commands: {} } } }, { say: "What runs the tests?", call: { tool: "ask_user", questions: ["Which command runs the tests?"] } });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("x")], purpose: "project" });
    expect(r.turns[0]).toMatchObject({ kind: "project", ready: false, missing: ["commands.test"] });
    expect(m.asked[1]?.user).toContain("Project brief: not ready (missing: commands.test)");
  });
  // D-599: the brief is written live — with any answer the model notes the parts it just learned and where from
  it("a note next to a call becomes a project_note turn before the call's result; the model is told what is noted", async () => {
    expect(PROJECT_SYSTEM).toContain('"note"');
    const m = script(
      { say: "", call: { tool: "read_file", path: "package.json" }, note: { from: "code", parts: { stack: ["TypeScript", "Next.js"], commands: { test: "pnpm test" } } } },
      { say: "Who uses the shop?", call: { tool: "ask_user", questions: ["Who uses the shop?"] }, note: { from: "code", parts: { product: "An online shop for a bakery" } } },
    );
    const r = await answerTurn({ ...base, client: m.client, turns: [human("get to know the project")], purpose: "project" });
    expect(r.turns.map((t) => t.kind)).toEqual(["project_note", "tool", "project_note", "assistant"]);
    expect(r.turns[0]).toEqual({ kind: "project_note", from: "code", parts: { stack: ["TypeScript", "Next.js"], commands: { test: "pnpm test" } } });
    expect(m.asked[1]?.user).toContain("[noted from the code]");
  });
  it("a note the server cannot read goes back to the model; a task conversation keeps no notes", async () => {
    const m = script({ say: "", call: { tool: "list_dir", path: "" }, note: { from: "guess", parts: { users: ["x"] } } }, { say: "ok", call: null });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("x")], purpose: "project" });
    expect(r.turns[0]).toMatchObject({ kind: "tool", tool: "propose_project", target: "note", ok: false });
    const t = script({ say: "ok", call: null, note: { from: "code", parts: { users: ["x"] } } });
    const rt = await answerTurn({ ...base, client: t.client, turns: [human("x")] });
    expect(rt.turns.map((x) => x.kind)).toEqual(["assistant"]);
  });
  it("the interview asks one question at a time with answers to pick; the assistant turn keeps them (D-600)", async () => {
    expect(PROJECT_SYSTEM).toContain('"choices"');
    expect(PROJECT_SYSTEM).toContain("one question at a time");
    const m = script({ say: "", call: { tool: "ask_user", questions: ["Who uses the shop?"], choices: [{ options: ["Customers", "Staff"], multi: true }] } });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("x")], purpose: "project" });
    expect(r.turns.at(-1)).toMatchObject({ kind: "assistant", questions: ["Who uses the shop?"], choices: [{ options: ["Customers", "Staff"], multi: true }] });
  });
  it("a task conversation also offers answers to pick for its questions (D-611)", async () => {
    expect(CHAT_SYSTEM).toContain('"choices"');
    expect(CHAT_SYSTEM).toContain("one at a time");
    const m = script({ say: "", call: { tool: "ask_user", questions: ["Which page?", "Anything else?"], choices: [{ options: ["Cart", "Checkout"], multi: false }, null] } });
    const r = await answerTurn({ ...base, client: m.client, turns: [human("x")] });
    expect(r.turns.at(-1)).toMatchObject({ kind: "assistant", choices: [{ options: ["Cart", "Checkout"], multi: false }, null] });
  });
  it("the queue keeps a note as its own turn (D-599)", async () => {
    const db = await pgliteDb();
    await seedMinimal(db, { remoteUrl: "file:///tmp/x.git" });
    await db.query("insert into public.conversations (id, org_id, repo_id, created_by, agent, model, budget_usd, expires_at, purpose) values ('c_note', $1::uuid, $2::uuid, $3::uuid, 'claude', 'm-1', 0.5, now() + interval '2 hours', 'project')", [DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID]);
    await db.query("insert into public.conversation_turns (org_id, conversation_id, seq, kind, data) values ($1::uuid, 'c_note', 0, 'human', $2::jsonb)", [DEMO_ORG_ID, JSON.stringify({ text: "get to know it" })]);
    await runConversationOnce({ db, modelFor: () => ({ ok: true, client: fakeModel(ch, () => say({ say: "Who uses it?", call: { tool: "ask_user", questions: ["Who uses it?"] }, note: { from: "code", parts: { stack: ["TypeScript"] } } })) }) });
    const turns = await loadTurns(db, "c_note");
    expect(turns.map((t) => t.kind)).toEqual(["human", "project_note", "assistant"]);
    expect(turns[1]).toMatchObject({ kind: "project_note", from: "code", parts: { stack: ["TypeScript"] } });
  });
  it("a task conversation of a project with an approved brief starts from it, as data", async () => {
    const m = script({ say: "ok", call: null });
    await answerTurn({ ...base, client: m.client, turns: [human("add coupons")], project: "Product: An online shop" });
    expect(m.asked[0]?.system).toBe(CHAT_SYSTEM);
    expect(m.asked[0]?.user).toContain("<project>\nProduct: An online shop\n</project>");
  });
  it("the queue: a project conversation keeps the proposed brief on the conversation; a task one reads the repo's approved brief", async () => {
    const db = await pgliteDb();
    await seedMinimal(db, { remoteUrl: "file:///tmp/x.git" });
    const deps = (client: ModelClient): ChatDeps => ({ db, modelFor: () => ({ ok: true, client }) });
    await db.query("insert into public.conversations (id, org_id, repo_id, created_by, agent, model, budget_usd, expires_at, purpose) values ('c_proj', $1::uuid, $2::uuid, $3::uuid, 'claude', 'm-1', 0.5, now() + interval '2 hours', 'project')", [DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID]);
    await db.query("insert into public.conversation_turns (org_id, conversation_id, seq, kind, data) values ($1::uuid, 'c_proj', 0, 'human', $2::jsonb)", [DEMO_ORG_ID, JSON.stringify({ text: "get to know it" })]);
    await runConversationOnce(deps(fakeModel(ch, () => say({ say: "Here", call: { tool: "propose_project", brief: project } }))));
    expect((await loadTurns(db, "c_proj")).map((t) => t.kind)).toEqual(["human", "project", "assistant"]);
    const c = (await db.query<{ project_brief: unknown; project_brief_hash: string; project_ready: boolean }>("select project_brief, project_brief_hash, project_ready from public.conversations where id = 'c_proj'")).rows[0];
    expect(c).toMatchObject({ project_brief: project, project_ready: true });
    expect(c?.project_brief_hash).toMatch(/^sha256:/);
    // a person approved it: the repo keeps it; a new task conversation of the repo sees it
    await db.query("update public.repos set brief = $2::jsonb, brief_hash = $3, brief_approved_at = now() where id = $1::uuid", [DEMO_REPO_ID, JSON.stringify(project), c?.project_brief_hash]);
    await db.query("insert into public.conversations (id, org_id, repo_id, created_by, agent, model, budget_usd, expires_at) values ('c_task', $1::uuid, $2::uuid, $3::uuid, 'claude', 'm-1', 0.5, now() + interval '2 hours')", [DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID]);
    await db.query("insert into public.conversation_turns (org_id, conversation_id, seq, kind, data) values ($1::uuid, 'c_task', 0, 'human', $2::jsonb)", [DEMO_ORG_ID, JSON.stringify({ text: "add coupons" })]);
    const users: string[] = [];
    await runConversationOnce(deps(fakeModel(ch, (q) => (users.push(q.user), say({ say: "ok", call: null })))));
    expect(users[0]).toContain("Product: An online shop");
    await db.end();
  });
});

describe("the last step of an answer (live test 20.11, demo 4.12)", () => {
  it("there is room to read a project and still ask; the last step tells the model to stop reading and ask or propose", async () => {
    expect(MAX_STEPS).toBeGreaterThanOrEqual(12);
    const asked: string[] = [];
    const repo = { ...unavailableReader, readFile: async () => ({ ok: true as const, text: "x", note: "1 lines" }) };
    const client = fakeModel(ch, (q) => (asked.push(q.user), say({ say: "reading", call: { tool: "read_file", path: "a.ts" } })));
    await answerTurn({ ...base, client, turns: [human("look")], repo });
    expect(asked).toHaveLength(MAX_STEPS);
    expect(asked.at(-1)).toContain("This is the last step of this answer");
    expect(asked.slice(0, -1).some((u) => u.includes("This is the last step"))).toBe(false);
  });
});

describe("D-811: several conversations at once, one at a time per agent", () => {
  let db: Awaited<ReturnType<typeof pgliteDb>>;
  beforeAll(async () => {
    db = await pgliteDb();
    await seedMinimal(db, { remoteUrl: "file:///tmp/x.git" });
  });
  afterAll(() => db.end());
  const open = async (id: string, agent: string) => {
    await db.query("insert into public.conversations (id, org_id, repo_id, created_by, agent, model, budget_usd, expires_at) values ($1, $2::uuid, $3::uuid, $4::uuid, $5, 'm-1', 0.5, now() + interval '2 hours')", [id, DEMO_ORG_ID, DEMO_REPO_ID, DEMO_OWNER_ID, agent]);
    await db.query("insert into public.conversation_turns (org_id, conversation_id, seq, kind, data) values ($1::uuid, $2, 0, 'human', $3::jsonb)", [DEMO_ORG_ID, id, JSON.stringify({ text: "hi" })]);
  };
  const status = async (id: string) => (await db.query<{ status: string }>("select status from public.conversations where id = $1", [id])).rows[0]?.status;

  it("a slow answer on one agent does not hold the answer on another; the same agent is never answered twice at once", async () => {
    await open("c_slow", "claude+local-qwen");
    await open("c_slow2", "claude+local-qwen");
    await open("c_fast", "claude");
    let release: () => void = () => undefined;
    const slowGate = new Promise<void>((r) => (release = r));
    const order: string[] = [];
    let slowAtOnce = 0;
    let slowMax = 0;
    const slow: ModelClient = {
      channel: ch,
      complete: async () => {
        slowMax = Math.max(slowMax, ++slowAtOnce);
        order.push("slow:start");
        await slowGate;
        slowAtOnce--;
        return { text: say({ say: "slow", call: null }), inputTokens: 1, outputTokens: 1, usd: 0 };
      },
    };
    // the fast answer releases the slow one: answered one after the other, this would wait forever
    const fast = fakeModel(ch, () => (order.push("fast"), release(), say({ say: "fast", call: null })));
    const deps: ChatDeps = { db, modelFor: (r) => ({ ok: true, client: r.agent === "claude" ? fast : slow }) };
    await conversationLoop(deps, { once: true, pollMs: 10, parallel: 3 });
    expect([...order].sort()).toEqual(["fast", "slow:start"]);
    expect(await status("c_fast")).toBe("idle");
    expect(await status("c_slow")).toBe("idle");
    // the second conversation of the busy agent waited for the next round, never beside the first
    expect(slowMax).toBe(1);
    expect(await status("c_slow2")).toBe("queued");
    await conversationLoop(deps, { once: true, pollMs: 10, parallel: 3 });
    expect(await status("c_slow2")).toBe("idle");
  });
  it("a claim skips the agents that are busy", async () => {
    await open("c_a", "codex");
    expect(await claimConversation(db, ["codex"])).toBeNull();
    expect((await claimConversation(db, []))?.id).toBe("c_a");
  });
  it("D-941: a conversation on a project whose mirror is on another storage is left to a worker there", async () => {
    await open("c_far", "gemini");
    await db.query("update public.repos set storage = 'vps-2' where id = (select repo_id from public.conversations where id = 'c_far')");
    expect(await claimConversation(db, [], "vps-1")).toBeNull();
    expect((await claimConversation(db, [], "vps-2"))?.id).toBe("c_far");
    await db.query("update public.repos set storage = null");
  });
});

// D-901: with MANDAT_VISUALS=1 the interviewer is told it may draw (a fenced visual block inside "say"); off by default
describe("chatSystemFor (D-901)", () => {
  it("is today's prompt unless visuals are on", () => {
    expect(chatSystemFor("task", false)).toBe(CHAT_SYSTEM);
    expect(chatSystemFor("project", false)).toBe(PROJECT_SYSTEM);
  });
  it("with visuals: the same prompt plus the hint, and how to put the block inside the JSON string", () => {
    const s = chatSystemFor("task", true);
    expect(s.startsWith(CHAT_SYSTEM)).toBe(true);
    expect(s).toContain(VISUAL_FENCE);
    expect(s).toMatch(/inside "say"/);
    expect(chatSystemFor("project", true).startsWith(PROJECT_SYSTEM)).toBe(true);
  });
});
