"use client";

import { useEffect, useReducer, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { STAGE_CUE_MARK, VOICE_TOOLS } from "@mandat/contract";
import { useT } from "../i18n/client";
import type { Key } from "../i18n/t";
import { postJson } from "../lib/client/api";
import { runVoiceTool } from "../lib/voice-tools";
import type { VoiceDeps } from "../lib/voice-tools";
import { domUi } from "../lib/voice-dom";
import { actionLine, NOVA_START, novaReducer } from "../lib/nova-line";
import { NOVA_START_MS, startWithin } from "../lib/nova-start";
import type { NovaStep } from "../lib/nova-start";
import { novaOverrides } from "../lib/nova-overrides";
import { NovaRibbon } from "./nova-ribbon";
import { Stage } from "./stage";
import { fakeNova, fakeNovaWanted, safeSession, setStageTestLog } from "../lib/stage-fake-nova";
import type { NovaStageApi, StageHooks, StageSession } from "./stage";

// D-556, D-596: Nova — the voice of Harnova. One button on every page (in the root layout, so a conversation survives
// moving between screens). The session goes straight to ElevenLabs with a signed URL from the proxy; the tools run here,
// through the same API as the screens. D-599: the button is the star and the ribbon of the brand kit; every tool call is a
// step with its verb and target, her speech and the person's are captions, and the control she acts on gets the clamp.
interface Session { endSession(): Promise<void>; sendUserMessage(text: string): void; sendContextualUpdate(text: string): void; setMicMuted(muted: boolean): void; sendUserActivity(): void; setVolume(o: { volume: number }): void }
const CLAMP_MS = 2500;

/** D-599: the clamp (four accent corners) on the control Nova acts on, for a moment */
function clampOn(id: string | null): void {
  if (!id) return;
  const el = document.querySelector<HTMLElement>(`[data-voice-id="${CSS.escape(id)}"]`);
  if (!el) return;
  el.classList.add("clamp");
  window.setTimeout(() => el.classList.remove("clamp"), CLAMP_MS);
}

const ERRORS = new Set(["voice_not_configured", "voice_no_agent", "voice_key_rejected", "proxy_not_running"]);
const SCREEN_TEXT_MAX = 6000;

async function getJson(url: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await fetch(url, { credentials: "same-origin", headers: { accept: "application/json" } });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

export function VoiceButton() {
  const t = useT();
  const router = useRouter();
  const [nova, send] = useReducer(novaReducer, NOVA_START);
  const [open, setOpen] = useState(false);
  const session = useRef<Session | null>(null);

  useEffect(() => () => void session.current?.endSession().catch(() => undefined), []);

  const stop = async () => {
    const s = session.current;
    session.current = null;
    send({ type: "stop" });
    setOpen(false);
    await s?.endSession().catch(() => undefined);
  };

  /** D-807: with stage hooks, Nova starts on stage (her stage greeting and prompt) and the stage hears her turns */
  // D-813: a start the stage gave up on (past its limit) ends its session as soon as it comes, never speaks
  const given = useRef(0);
  // D-822: firstMessage — "" connects her silent (Arm): not her usual first words, she waits for the stage's greeting
  const start = async (stage?: StageHooks, step: (s: NovaStep) => void = () => undefined, firstMessage?: string, stagePrompt?: string): Promise<Session | null> => {
    const mine = ++given.current;
    send({ type: "connecting" });
    step("session");
    const r = await postJson("/api/voice/session", {});
    const url = typeof r.body.signed_url === "string" ? r.body.signed_url : null;
    const def = r.body.defaults as { agent?: unknown; model?: unknown } | null | undefined;
    if (!url) {
      const code = typeof r.body.error === "string" && ERRORS.has(r.body.error) ? r.body.error : "generic";
      send({ type: "error", key: `voice.err.${code}` as Key });
      return null;
    }
    const deps: VoiceDeps = {
      get: getJson,
      post: (u, b) => postJson(u, b),
      put: (u, b) => postJson(u, b, "PUT"),
      // D-818: the next step must see the new page — wait until the address is the path and the page has painted
      go: async (path) => {
        router.push(path);
        const want = new URL(path, window.location.origin);
        for (let i = 0; i < 60; i++) {
          if (window.location.pathname === want.pathname && window.location.search === want.search) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        await new Promise((r) => setTimeout(r, 400));
      },
      where: () => `${window.location.pathname}${window.location.search}`,
      screenText: () => (document.querySelector("main")?.innerText ?? document.body.innerText).slice(0, SCREEN_TEXT_MAX),
      defaults: { agent: typeof def?.agent === "string" ? def.agent : "claude", model: typeof def?.model === "string" ? def.model : null },
      ui: domUi(),
    };
    const label = (id: string) => deps.ui.scan().find((c) => c.id === id)?.label ?? null;
    const clientTools = Object.fromEntries(VOICE_TOOLS.map((tool) => [tool.name, async (params: unknown) => {
      const line = actionLine(tool.name, params, label);
      send({ type: "tool", key: line.key, ...(line.params ? { params: line.params } : {}), at: Date.now() });
      const control = params && typeof params === "object" && typeof (params as { control?: unknown }).control === "string" ? (params as { control: string }).control : null;
      clampOn(control);
      try {
        return await runVoiceTool(tool.name, params, deps);
      } finally {
        send({ type: "tool_done" });
      }
    }]));
    try {
      // D-813: the microphone first, on its own — a macOS prompt or a refusal is its own step, not a silent ElevenLabs
      step("mic");
      const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
      probe.getTracks().forEach((x) => x.stop());
      step("connect");
      const { Conversation } = await import("@elevenlabs/client");
      const overrides = novaOverrides({ ...(firstMessage !== undefined ? { firstMessage } : {}), ...(stagePrompt !== undefined ? { stagePrompt } : {}) });
      const s = await Conversation.startSession({
        signedUrl: url,
        connectionType: "websocket",
        // D-866 / D-869: on stage the conversation's system prompt is the stage's own
        ...(overrides ? { overrides } : {}),
        clientTools,
        onModeChange: ({ mode }) => {
          const m = mode === "speaking" ? "speaking" : "listening";
          // D-869: on stage, while her sound is off, she is not shown as speaking either
          if (!stage?.closed()) send({ type: "mode", mode: m });
          stage?.onMode(m);
        },
        onMessage: ({ message, source }) => {
          // the stage's cues are hers to say, not the person's words: they are not shown as heard
          if (source === "user" && message.startsWith(STAGE_CUE_MARK)) return;
          // D-869: what she says by herself on stage with her sound off is neither heard nor shown — only recorded
          if (source !== "user" && stage?.closed()) {
            stage.onStray(message);
            return;
          }
          send(source === "user" ? { type: "heard", text: message } : { type: "said", text: message });
          if (source === "user") stage?.onHeard(message);
        },
        onStatusChange: ({ status }) => {
          if (status === "disconnected") {
            session.current = null;
            send({ type: "stop" });
            stage?.onEnd();
          }
        },
        // D-818: an error while she is talking (a tool's, the network's) does not end her; only one before she starts shows
        onError: () => {
          if (!session.current) send({ type: "error", key: "voice.err.generic" });
        },
      });
      if (mine !== given.current) {
        await s.endSession().catch(() => undefined);
        return null;
      }
      session.current = s;
      send({ type: "mode", mode: "listening" });
      return s;
    } catch (e) {
      session.current = null;
      send({ type: "error", key: e instanceof DOMException && e.name === "NotAllowedError" ? "voice.err.mic" : "voice.err.generic" });
      return null;
    }
  };

  // D-807: what the stage may do with Nova — start her on stage, hand her lines, mute her microphone, show a caption
  const stageApi: NovaStageApi = {
    // D-817 / D-819: the same Nova as "Talk to Nova" (her agent, voice and tools); D-866: on stage the stage's rules are
    // her system prompt for this conversation (an override; D-869: the whole of it, lib/stage-tour.ts STAGE_PROMPT)
    start: async (hooks, context, opts): Promise<StageSession | null> => {
      await stop();
      const silent = opts?.silent === true;
      // D-820: the silent test Nova (?nova=fake): captions and mode events, no sound, no ElevenLabs
      if (fakeNovaWanted(window.location.search, safeSession())) {
        const f = fakeNova({ ...hooks, onMode: (m) => {
          if (!hooks.closed()) send({ type: "mode", mode: m });
          hooks.onMode(m);
        } }, { silent, scale: 1, caption: (text) => send({ type: "said", text }) });
        setStageTestLog(f.log);
        send({ type: "mode", mode: "listening" });
        return { ...f.session, end: async () => {
          await f.session.end();
          send({ type: "stop" });
        }, fake: true };
      }
      // D-813: past NOVA_START_MS the stage goes on without her voice, and says at which step she was stuck
      const r = await startWithin((step) => start(hooks, step, silent ? "" : undefined, context), NOVA_START_MS);
      if (!r.ok) {
        given.current += 1;
        send({ type: "error", key: `voice.err.stuck.${r.step}` });
        hooks.onStuck?.(r.step);
        return null;
      }
      const s = r.value;
      if (!s) return null;
      // D-869: the stage's rules are the conversation's system prompt (above); no contextual update repeats them
      return { say: (cue) => s.sendUserMessage(cue), mute: (on) => s.setMicMuted(on), volume: (v) => s.setVolume({ volume: v }), activity: () => s.sendUserActivity(), end: () => stop() };
    },
    caption: (text) => send({ type: "said", text }),
    listening: () => send({ type: "mode", mode: "listening" }),
    idle: () => send({ type: "stop" }),
  };

  const live = nova.phase !== "idle" && nova.phase !== "error";
  return (
    <div data-voice="never" data-live={live ? "" : undefined} className="nova-dock fixed bottom-4 right-4 z-[42]">
      <NovaRibbon state={nova} t={t} open={open} onToggle={() => setOpen((o) => !o)} live={live} onStar={() => void (live ? stop() : start())} />
      <Stage nova={stageApi} />
    </div>
  );
}
