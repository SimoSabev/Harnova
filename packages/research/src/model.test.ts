import Anthropic from "@anthropic-ai/sdk";
import { MandatError } from "@mandat/contract";
import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { MODEL_LOOPED, RoleModels, STALLED, cliArgv, failCause, cliModel, cliStreamRow, fakeModel, localModel, loopWatch, parseJsonLoose, proxyModel } from "./model.js";
import type { CallRecord, ModelClient } from "./model.js";
import type { RouterChannel } from "./router.js";

const ch = (id: string, kind: RouterChannel["kind"], model = "m"): RouterChannel => ({ id, label: id, kind, model, enabled: true, health: "ok", quality: 0.8, cost: 0.5 });

let base = "";
const ev = (type: string, data: Record<string, unknown>): string => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
function sse(res: ServerResponse, url: string): void {
  // a server that sends nothing, headers included, until its first token (a model still loading, a queue ahead)
  if (url.startsWith("/late")) return void setTimeout(() => sse(res, url.slice("/late".length)), 300);
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write(ev("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 2000, cache_creation_input_tokens: 0 } } }));
  // a server that goes silent after the start (a local model out of memory, a stuck queue)
  if (url.startsWith("/stall")) return;
  // a model that thinks until its token limit and writes no answer (Qwen thinks by default)
  if (url.startsWith("/thinker")) {
    res.write(ev("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } }));
    res.write(ev("content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: "hmm" } }));
    res.write(ev("content_block_stop", { index: 0 }));
    res.write(ev("message_delta", { delta: { stop_reason: "max_tokens", stop_sequence: null }, usage: { output_tokens: 10 } }));
    return void res.end(ev("message_stop", {}));
  }
  res.write(ev("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } }));
  res.write(ev("content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: "Read the cart " } }));
  res.write(ev("content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: "first." } }));
  res.write(ev("content_block_stop", { index: 0 }));
  res.write(ev("content_block_start", { index: 1, content_block: { type: "text", text: "" } }));
  res.write(ev("content_block_delta", { index: 1, delta: { type: "text_delta", text: "h" } }));
  res.write(ev("content_block_delta", { index: 1, delta: { type: "text_delta", text: "i" } }));
  res.write(ev("content_block_stop", { index: 1 }));
  res.write(ev("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 100 } }));
  res.end(ev("message_stop", {}));
}
// D-811: an OpenAI-compatible chat stream (llama.cpp, Ollama, LM Studio): reasoning, then words, then usage, then [DONE]
const chunk = (d: Record<string, unknown>): string => `data: ${JSON.stringify(d)}\n\n`;
function chatSse(res: ServerResponse, url: string): void {
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write(chunk({ choices: [{ index: 0, delta: { role: "assistant", content: "" } }] }));
  if (url.startsWith("/stall")) return;
  if (url.startsWith("/thinker")) {
    res.write(chunk({ choices: [{ index: 0, delta: { reasoning_content: "hmm" } }] }));
    res.write(chunk({ choices: [{ index: 0, delta: {}, finish_reason: "length" }] }));
    return void res.end("data: [DONE]\n\n");
  }
  res.write(chunk({ choices: [{ index: 0, delta: { reasoning_content: "Look at " } }] }));
  res.write(chunk({ choices: [{ index: 0, delta: { reasoning: "it." } }] }));
  res.write(chunk({ choices: [{ index: 0, delta: { content: "lo" } }] }));
  res.write(chunk({ choices: [{ index: 0, delta: { content: "cal" }, finish_reason: "stop" }] }));
  res.write(chunk({ choices: [], usage: { prompt_tokens: 7, completion_tokens: 2 } }));
  res.end("data: [DONE]\n\n");
}
// D-811: the Responses API stream (through the proxy, like Codex): a reasoning summary, the words, then the whole response
function responsesSse(res: ServerResponse, url: string): void {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const e = (type: string, d: Record<string, unknown>) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
  e("response.created", { response: { id: "resp_1", status: "in_progress" } });
  if (url.startsWith("/stall")) return;
  if (url.startsWith("/thinker")) {
    e("response.reasoning_summary_text.delta", { delta: "hmm" });
    e("response.incomplete", { response: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [], usage: { input_tokens: 50, output_tokens: 5 } } });
    return void res.end();
  }
  e("response.reasoning_summary_text.delta", { delta: "Plan " });
  e("response.reasoning_summary_text.delta", { delta: "it." });
  e("response.output_text.delta", { delta: "{\"a\"" });
  e("response.output_text.delta", { delta: ":1}" });
  e("response.completed", { response: { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "{\"a\":1}" }] }], usage: { input_tokens: 50, output_tokens: 5, input_tokens_details: { cached_tokens: 0 } } } });
  res.end();
}
const seen: { path: string; headers: Record<string, unknown>; body: Record<string, unknown> }[] = [];
const server = createServer((req, res) => {
  let b = "";
  req.on("data", (c: Buffer) => (b += c.toString()));
  req.on("end", () => {
    const body = JSON.parse(b) as Record<string, unknown>;
    seen.push({ path: req.url ?? "", headers: req.headers, body });
    // D-808: the SDK's stream asks with stream: true and reads server-sent events
    if (body.stream === true && req.url?.endsWith("/v1/messages")) return sse(res, req.url);
    // D-811: a server that ignores stream: true and answers with one JSON body (still read)
    if (body.stream === true && req.url?.endsWith("/v1/chat/completions") && !req.url.startsWith("/plain")) return chatSse(res, req.url);
    if (body.stream === true && req.url?.endsWith("/v1/responses")) return responsesSse(res, req.url);
    res.setHeader("content-type", "application/json");
    if (req.url === "/v1/messages") res.end(JSON.stringify({ content: [{ type: "text", text: "hi" }], usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 2000 } }));
    else if (req.url === "/v1/responses") res.end(JSON.stringify({ output: [{ type: "message", content: [{ type: "output_text", text: "{\"a\":1}" }] }], usage: { input_tokens: 50, output_tokens: 5, input_tokens_details: { cached_tokens: 0 } } }));
    else if (req.url?.endsWith("/v1/chat/completions")) res.end(JSON.stringify({ choices: [{ message: { content: "local" } }], usage: { prompt_tokens: 7, completion_tokens: 2 } }));
    else {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: { message: "echo of the secret prompt" } }));
    }
  });
});
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("model clients (D-404)", () => {
  it("anthropic through the proxy: the mdt_ token, a cached system prompt, cost from the price table", async () => {
    const m = proxyModel({ channel: ch("s", "api_key", "claude-haiku-5-5"), baseUrl: base, token: "mdt_test", provider: "anthropic" });
    const r = await m.complete({ system: "sys", user: "u", maxTokens: 50, json: false });
    expect(r.text).toBe("hi");
    expect(r.inputTokens).toBe(3000);
    expect(r.usd).toBeGreaterThan(0);
    const last = seen.at(-1)!;
    expect(last.headers.authorization).toBe("Bearer mdt_test");
    expect(JSON.stringify(last.body.system)).toContain("ephemeral");
  });
  it("D-808: anthropic streams — the thinking and the words reach onLive as they come; the reply is the text", async () => {
    const m = proxyModel({ channel: ch("s", "api_key", "claude-haiku-5-5"), baseUrl: base, token: "mdt_test", provider: "anthropic" });
    const live: { kind: string; text: string }[] = [];
    const r = await m.complete({ system: "sys", user: "u", maxTokens: 50, json: true, onLive: (l) => live.push(l) });
    expect(r.text).toBe("hi");
    expect(r.inputTokens).toBe(3000);
    expect(r.outputTokens).toBe(100);
    expect(r.usd).toBeGreaterThan(0);
    expect(seen.at(-1)!.body.stream).toBe(true);
    expect(live).toContainEqual({ kind: "thinking", text: "Read the cart first." });
    expect(live.at(-1)).toEqual({ kind: "writing", text: "hi" });
  });
  it("D-808: a stream that goes silent ends with its own cause, not a hang", async () => {
    const m = proxyModel({ channel: ch("s", "api_key", "m"), baseUrl: `${base}/stall`, token: "mdt_test", provider: "anthropic", idleMs: 150 });
    await expect(m.complete({ system: "s", user: "u", maxTokens: 10, json: false, onLive: () => undefined })).rejects.toThrow(/^model endpoint went silent$/);
  });
  it("D-810: the wait for the first byte is the silence watchdog's, not the SDK's short timeout (and no retry behind itself)", async () => {
    const client = new Anthropic({ apiKey: "mdt_test", baseURL: `${base}/late`, timeout: 100, maxRetries: 0 });
    const m = proxyModel({ channel: ch("s", "api_key", "m"), baseUrl: `${base}/late`, token: "mdt_test", provider: "anthropic", client, idleMs: 2000 });
    expect((await m.complete({ system: "s", user: "u", maxTokens: 10, json: false })).text).toBe("hi");
  });
  it("D-810: a model that thinks until its token limit and writes nothing says so (not an unreadable answer)", async () => {
    const m = proxyModel({ channel: ch("s", "api_key", "m"), baseUrl: `${base}/thinker`, token: "mdt_test", provider: "anthropic" });
    await expect(m.complete({ system: "s", user: "u", maxTokens: 10, json: true })).rejects.toThrow(/^the model thought until its token limit$/);
  });
  it("openai responses through the proxy asks for a JSON object when json is set", async () => {
    const m = proxyModel({ channel: ch("o", "api_key", "gpt-x"), baseUrl: base, token: "mdt_o", provider: "openai", openaiPrices: { "gpt-x": { input: 1, cached_input: 0.1, output: 2 } } });
    const r = await m.complete({ system: "sys", user: "u", maxTokens: 50, json: true });
    expect(r.text).toBe('{"a":1}');
    expect(seen.at(-1)!.body.text).toEqual({ format: { type: "json_object" } });
    expect(r.usd).toBeCloseTo(0.00006, 8);
  });
  it("D-811: openai responses stream — the reasoning summary and the words reach onLive; silence and a token limit have their causes", async () => {
    const prices = { "gpt-x": { input: 1, cached_input: 0.1, output: 2 } };
    const m = proxyModel({ channel: ch("o", "api_key", "gpt-x"), baseUrl: base, token: "mdt_o", provider: "openai", openaiPrices: prices });
    const live: { kind: string; text: string }[] = [];
    const r = await m.complete({ system: "sys", user: "u", maxTokens: 50, json: true, onLive: (l) => live.push(l) });
    expect(seen.at(-1)!.body.stream).toBe(true);
    expect(r).toMatchObject({ text: '{"a":1}', inputTokens: 50, outputTokens: 5 });
    expect(live).toContainEqual({ kind: "thinking", text: "Plan it." });
    expect(live.at(-1)).toEqual({ kind: "writing", text: '{"a":1}' });
    const stall = proxyModel({ channel: ch("o", "api_key", "gpt-x"), baseUrl: `${base}/stall`, token: "mdt_o", provider: "openai", idleMs: 150 });
    await expect(stall.complete({ system: "s", user: "u", maxTokens: 10, json: false })).rejects.toThrow(/^model endpoint went silent$/);
    const thinker = proxyModel({ channel: ch("o", "api_key", "gpt-x"), baseUrl: `${base}/thinker`, token: "mdt_o", provider: "openai" });
    await expect(thinker.complete({ system: "s", user: "u", maxTokens: 10, json: false })).rejects.toThrow(/^the model thought until its token limit$/);
  });
  it("a local OpenAI-compatible endpoint costs nothing", async () => {
    const r = await localModel({ channel: ch("l", "local", "qwen3"), baseUrl: `${base}/v1/` }).complete({ system: "s", user: "u", maxTokens: 10, json: false });
    expect(r).toEqual({ text: "local", inputTokens: 7, outputTokens: 2, usd: 0 });
  });
  it("D-811: a local model streams — its reasoning and words reach onLive; it asks for the usage at the end", async () => {
    const live: { kind: string; text: string }[] = [];
    await localModel({ channel: ch("l", "local", "qwen3"), baseUrl: `${base}/v1` }).complete({ system: "s", user: "u", maxTokens: 10, json: false, onLive: (l) => live.push(l) });
    expect(seen.at(-1)!.body).toMatchObject({ stream: true, stream_options: { include_usage: true } });
    expect(live).toContainEqual({ kind: "thinking", text: "Look at it." });
    expect(live.at(-1)).toEqual({ kind: "writing", text: "local" });
  });
  it("D-811: a local model that goes silent, thinks to its limit, or ignores stream: true — each has its own end", async () => {
    const at = (p: string) => localModel({ channel: ch("l", "local", "qwen3"), baseUrl: `${base}${p}/v1`, idleMs: 150 });
    await expect(at("/stall").complete({ system: "s", user: "u", maxTokens: 10, json: false })).rejects.toThrow(/^model endpoint went silent$/);
    await expect(at("/thinker").complete({ system: "s", user: "u", maxTokens: 10, json: false })).rejects.toThrow(/^the model thought until its token limit$/);
    expect(await at("/plain").complete({ system: "s", user: "u", maxTokens: 10, json: false })).toEqual({ text: "local", inputTokens: 7, outputTokens: 2, usd: 0 });
  });
  it("D-811: a stopped call is interrupted, not a model error", async () => {
    const stop = new AbortController();
    const p = localModel({ channel: ch("l", "local", "qwen3"), baseUrl: `${base}/stall/v1` }).complete({ system: "s", user: "u", maxTokens: 10, json: false }, stop.signal);
    setTimeout(() => stop.abort(), 50);
    await expect(p).rejects.toMatchObject({ code: "E_INTERRUPTED" });
  });
  it("an error never carries the endpoint's body (it may echo the prompt)", async () => {
    const m = localModel({ channel: ch("l", "local"), baseUrl: `${base}/broken` });
    await expect(m.complete({ system: "s", user: "u", maxTokens: 10, json: false })).rejects.toThrow(/answered 500$/);
  });
  it("a subscription: the unchanged CLI with no tools; the prompt on stdin; no $ spent", async () => {
    expect(cliArgv("claude-sonnet-5-5", "sys")).toEqual(["claude", "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--model", "claude-sonnet-5-5", "--system-prompt", "sys"]);
    let stdin = "";
    const m = cliModel({ channel: ch("max", "cli_profile"), exec: async (_argv, s) => ((stdin = s), JSON.stringify({ type: "result", is_error: false, result: "ok", total_cost_usd: 0.3, usage: { input_tokens: 10, output_tokens: 3 } })) });
    expect(await m.complete({ system: "s", user: "the question", maxTokens: 10, json: false })).toEqual({ text: "ok", inputTokens: 10, outputTokens: 3, usd: 0 });
    expect(stdin).toBe("the question");
    const bad = cliModel({ channel: ch("max", "cli_profile"), exec: async () => JSON.stringify({ is_error: true, subtype: "error_max_turns" }) });
    await expect(bad.complete({ system: "s", user: "u", maxTokens: 1, json: false })).rejects.toThrow(/error_max_turns/);
  });
  it("D-808: a subscription's stream rows give the thinking and the words as they come", async () => {
    const delta = (d: Record<string, unknown>) => JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: d } });
    const rows = [JSON.stringify({ type: "system", subtype: "init" }), delta({ type: "thinking_delta", thinking: "Plan " }), delta({ type: "thinking_delta", thinking: "it." }), delta({ type: "text_delta", text: "hel" }), delta({ type: "text_delta", text: "lo" }), JSON.stringify({ type: "result", is_error: false, result: "hello", usage: {} })];
    const m = cliModel({ channel: ch("max", "cli_profile"), exec: async (_argv, _stdin, _signal, onLine) => {
      for (const l of rows) onLine?.(l);
      return rows.join("\n");
    } });
    const live: { kind: string; text: string }[] = [];
    expect((await m.complete({ system: "s", user: "u", maxTokens: 10, json: false, onLive: (l) => live.push(l) })).text).toBe("hello");
    expect(live).toContainEqual({ kind: "thinking", text: "Plan it." });
    expect(live.at(-1)).toEqual({ kind: "writing", text: "hello" });
  });
  // real apps 5.12.2026: the model wrote "\n\n\n<invoke_placeholder>" again and again — 2.3 MB in 4 minutes, every row a
  // sign of life, so nothing stopped it before the 15-minute cap (night demo 3.12: 9 min 51 s)
  it("loopWatch: a stream that only repeats a short piece is a loop; ordinary text, a rule line or code is not", () => {
    const w = loopWatch();
    let hit = false;
    for (let i = 0; i < 400 && !hit; i++) hit = w("\n\n\n<invoke") || w("_placeholder>");
    expect(hit).toBe(true);
    // the same day, Klimat: a whole made-up tool call (~170 characters) over and over, 1.5 MB in 2 minutes
    const block = loopWatch();
    const call = '\n\n\n<invoke name="read_file">\n<parameter name="path">data/owid-co2-1990.csv</parameter>\n<parameter name="from_line">1</parameter>\n<parameter name="to_line">3</parameter>\n</invoke>';
    let big = false;
    for (let i = 0; i < 60 && !big; i++) for (let k = 0; k < call.length && !big; k += 9) big = block(call.slice(k, k + 9));
    expect(big).toBe(true);
    const prose = loopWatch();
    const words = "Проектът е нов: README е планът, а кодът ще се строи на части. The shop sells cups, tea and candles; prices are whole stotinki. ".split(" ");
    let n = 0;
    let seed = 7;
    for (let i = 0; i < 2000; i++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      n += prose(`${words[seed % words.length]} `) ? 1 : 0;
    }
    expect(n).toBe(0);
    const rule = loopWatch();
    expect(rule(`${"-".repeat(120)}\n| a | b |\n`)).toBe(false);
    const code = loopWatch();
    let c = 0;
    for (let i = 0; i < 300; i++) c += code(`  expect(f(${i})).toBe(${i * 2});\n`) ? 1 : 0;
    expect(c).toBe(0);
  });
  it("a subscription call that loops is stopped early (its CLI gets the abort) and says so", async () => {
    const delta = (t: string) => JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: t } } });
    let aborted = false;
    const m = cliModel({ channel: ch("max", "cli_profile"), exec: async (_argv, _stdin, signal, onLine) => {
      for (let i = 0; i < 5000 && !signal?.aborted; i++) onLine?.(delta(i % 2 === 0 ? "\n\n\n<invoke" : "_placeholder>"));
      aborted = signal?.aborted === true;
      throw new MandatError("E_INTERRUPTED", "the call was stopped");
    } });
    await expect(m.complete({ system: "s", user: "u", maxTokens: 10, json: true })).rejects.toThrow(new RegExp(`^${MODEL_LOOPED}$`));
    expect(aborted).toBe(true);
  });
  it("live test 27.11 (D-780): a stream row is a sign of life, except the CLI's own api_retry (it waits, the model does not answer)", () => {
    expect(cliStreamRow(JSON.stringify({ type: "system", subtype: "init" }))).toEqual({ kind: "progress" });
    expect(cliStreamRow(JSON.stringify({ type: "stream_event", event: { type: "content_block_delta" } }))).toEqual({ kind: "progress" });
    expect(cliStreamRow(JSON.stringify({ type: "system", subtype: "api_retry", attempt: 2, max_retries: 10, retry_delay_ms: 2000, error_status: 429, error: "rate_limit" }))).toEqual({ kind: "retry", status: 429, error: "rate_limit" });
    expect(cliStreamRow(JSON.stringify({ type: "system", subtype: "api_retry", attempt: 1, error_status: null, error: "unknown" }))).toEqual({ kind: "retry", status: null, error: "unknown" });
    // the error word is a short token or nothing (never a message that could quote the prompt, rule 5)
    expect(cliStreamRow(JSON.stringify({ type: "system", subtype: "api_retry", error_status: 529, error: "a long free text: with words" }))).toEqual({ kind: "retry", status: 529, error: null });
    expect(cliStreamRow("")).toEqual({ kind: "none" });
    expect(cliStreamRow("not json")).toEqual({ kind: "none" });
  });
  it("live test 24.11: the stream's last result is the answer; a rejected rate_limit_event is a limit with its reset, not 'exited 1'", async () => {
    const lines = (...o: unknown[]) => o.map((x) => JSON.stringify(x)).join("\n");
    const init = { type: "system", subtype: "init" };
    const ok = cliModel({ channel: ch("max", "cli_profile"), exec: async () => lines(init, { type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", resetsAt: 1795683600 } }, { type: "assistant" }, { type: "result", is_error: false, result: "hello", usage: { input_tokens: 4, output_tokens: 1 } }) });
    expect(await ok.complete({ system: "s", user: "u", maxTokens: 10, json: false })).toEqual({ text: "hello", inputTokens: 4, outputTokens: 1, usd: 0 });
    const out = cliModel({ channel: ch("max", "cli_profile"), exec: async () => lines(init, { type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1795683600, rateLimitType: "seven_day" } }, { type: "result", is_error: true, subtype: "success", result: "You have hit your limit" }) });
    const e = await out.complete({ system: "s", user: "u", maxTokens: 10, json: false }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MandatError);
    expect((e as MandatError).code).toBe("E_SUBSCRIPTION_LIMIT");
    expect((e as MandatError).message).toBe("subscription_limit resets 2026-11-26T09:00:00.000Z");
  });
  it("D-647: the newest windows of the stream go to onWindows, also when the answer is a limit; none → not called", async () => {
    const lines = (...o: unknown[]) => o.map((x) => JSON.stringify(x)).join("\n");
    const ev = (used: number, status = "allowed") => ({ type: "rate_limit_event", rate_limit_info: { status, unifiedWindows: { five_hour: { utilization: used, resetsAt: 1795683600 }, seven_day: { utilization: 0.4, resetsAt: 1796209200 } } } });
    const seen: unknown[] = [];
    const ok = cliModel({ channel: ch("max", "cli_profile"), exec: async () => lines(ev(0.1), ev(0.2), { type: "result", is_error: false, result: "hi", usage: {} }), onWindows: (w) => seen.push(w) });
    await ok.complete({ system: "s", user: "u", maxTokens: 10, json: false });
    expect(seen).toEqual([[
      { id: "five_hour", minutes: 300, used: 0.2, resets_at: "2026-11-26T09:00:00.000Z", status: null },
      { id: "seven_day", minutes: 10080, used: 0.4, resets_at: new Date(1796209200 * 1000).toISOString(), status: null },
    ]]);
    const limited = cliModel({ channel: ch("max", "cli_profile"), exec: async () => lines(ev(1, "rejected"), { type: "result", is_error: true, result: "limit" }), onWindows: (w) => seen.push(w) });
    await limited.complete({ system: "s", user: "u", maxTokens: 10, json: false }).catch(() => undefined);
    expect(seen).toHaveLength(2);
    const quiet = cliModel({ channel: ch("max", "cli_profile"), exec: async () => lines({ type: "result", is_error: false, result: "hi", usage: {} }), onWindows: (w) => seen.push(w) });
    await quiet.complete({ system: "s", user: "u", maxTokens: 10, json: false });
    expect(seen).toHaveLength(2);
  });
});

describe("role models with fallbacks", () => {
  const a = ch("a", "api_key");
  const b = ch("b", "local");
  it("the primary fails → the fallback answers; both attempts are reported", async () => {
    const calls: CallRecord[] = [];
    const clients = new Map([
      ["a", { channel: a, complete: async () => Promise.reject(new Error("429")) }],
      ["b", fakeModel(b, () => "from b")],
    ]);
    const rm = new RoleModels([{ role: "reader", channels: [a, b], fixed: false }], (c) => clients.get(c.id)!, (c) => calls.push(c));
    expect((await rm.text("reader", "read", { system: "s", user: "u", maxTokens: 1, json: false })).text).toBe("from b");
    expect(calls.map((c) => [c.channel.id, c.reply === null])).toEqual([["a", true], ["b", false]]);
    expect(rm.assignments()).toEqual([{ role: "reader", channel: "a", channel_kind: "api_key", model: "m" }]);
  });
  it("json: a fenced answer parses; a wrong shape gets one repair round", async () => {
    let n = 0;
    const rm = new RoleModels([{ role: "planner", channels: [a], fixed: false }], () => fakeModel(a, () => (n++ === 0 ? '{"lanes": 3}' : '```json\n{"lanes": ["x"]}\n```')), () => {});
    const out = await rm.json("planner", "plan", z.object({ lanes: z.array(z.string()) }), { system: "s", user: "u", maxTokens: 10 });
    expect(out.lanes).toEqual(["x"]);
    expect(n).toBe(2);
  });
  it("every model down → an error naming the role", async () => {
    const rm = new RoleModels([{ role: "writer", channels: [a], fixed: false }], () => ({ channel: a, complete: async () => Promise.reject(new Error("x")) }), () => {});
    await expect(rm.text("writer", "w", { system: "s", user: "u", maxTokens: 1, json: false })).rejects.toThrow(/writer/);
  });
  it("D-811: every model down → the error says why each one failed (our own words only, never a foreign message)", async () => {
    const clients = new Map<string, ModelClient>([
      ["a", { channel: a, complete: async () => Promise.reject(new MandatError("E_RESEARCH_MODEL", STALLED)) }],
      ["b", { channel: b, complete: async () => Promise.reject(new Error("upstream said: <the prompt echoed>")) }],
    ]);
    const calls: CallRecord[] = [];
    const rm = new RoleModels([{ role: "writer", channels: [a, b], fixed: false }], (c) => clients.get(c.id)!, (c) => calls.push(c));
    const e = await rm.text("writer", "w", { system: "s", user: "u", maxTokens: 1, json: false }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MandatError);
    expect((e as MandatError).code).toBe("E_RESEARCH_MODELS_DOWN");
    expect((e as MandatError).message).toBe(`no model answered for writer (a: ${STALLED}; b: an unexpected error)`);
    expect(calls.map((c) => c.error)).toEqual([STALLED, "an unexpected error"]);
    expect(failCause(e)).toBe(`a: ${STALLED}; b: an unexpected error`);
    expect(failCause(new Error("secret body"))).toBe("an unexpected error");
  });
  it("parseJsonLoose finds the JSON inside prose", () => {
    expect(parseJsonLoose('Sure! {"a": [1]} hope it helps')).toEqual({ a: [1] });
    expect(parseJsonLoose("no json")).toBeUndefined();
  });
});
