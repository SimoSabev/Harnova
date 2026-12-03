import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ChatTurn } from "@mandat/contract";
import type { ConversationRow } from "../lib/conversation-types";

// D-808 (live test 29.11.2026): a local model thought for minutes and the screen said only "Harnova is answering". While
// the worker answers, the thread shows what the model is thinking, or the words of its answer as they are written.
vi.mock("../i18n/client", () => ({ useT: () => Object.assign((k: string, p?: Record<string, string>) => (p ? `${k}(${Object.values(p).join("|")})` : k), { lang: "en", usd: (n: number) => "$" + n, num: (n: number) => String(n) }) }));
vi.mock("./agent-names", () => ({ useAgentName: () => () => ({ label: "Claude", limitedUntil: null }), whenShort: () => "" }));

const at = "2026-11-30T10:00:00.000Z";
const row: ConversationRow = { id: "c_x", agent: "claude", model: "qwen", phase: "conversation", status: "running", usd: 0, budget_usd: 0.5, error: null, task_id: null, repo: null, profile: null, unknown_axes: null, spec_hash: null, spec_ready: false, approved_spec_hash: null, purpose: "task", project_approved: false, live: null };
const turns: ChatTurn[] = [{ seq: 0, at, kind: "human", text: "Добави точки за лоялност" }];

async function render(r: ConversationRow): Promise<string> {
  const { ChatThread } = await import("./conversation");
  return renderToStaticMarkup(createElement(ChatThread, { chat: { row: r, turns }, onRetry: () => undefined, onNew: () => undefined, busy: false }));
}

describe("the live answer in the thread (D-808)", () => {
  it("the thinking under its own label, still with what it answers", async () => {
    const html = await render({ ...row, live: { kind: "thinking", text: "The cart lives in src/cart.ts, so read it first." } });
    expect(html).toContain("chat.answering(Добави точки за лоялност)");
    expect(html).toContain("chat.live.thinking");
    expect(html).toContain("The cart lives in src/cart.ts, so read it first.");
  });
  it("the words of the answer as they are written; before any word, that it writes", async () => {
    const html = await render({ ...row, live: { kind: "writing", text: "Здравей! Ще прочета" } });
    expect(html).toContain("chat.live.writing");
    expect(html).toContain("Здравей! Ще прочета");
    expect(await render({ ...row, live: { kind: "writing", text: "" } })).toContain("chat.live.writingStart");
  });
  it("nothing live once the answer ended, or before the model said anything", async () => {
    const ended = await render({ ...row, status: "idle", live: { kind: "thinking", text: "an old thought" } });
    expect(ended).not.toContain("an old thought");
    expect(ended).not.toContain("chat.live.");
    expect(await render(row)).not.toContain("chat.live.");
  });
});
