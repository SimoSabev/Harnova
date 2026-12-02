"use client";
import { useEffect, useRef, useState } from "react";
import { HARNOVA_SAYINGS, HARNOVA_TRY_LINE } from "@mandat/contract";
import type { HarnovaSaying } from "@mandat/contract";
import { useT } from "../i18n/client";
import type { Key } from "../i18n/t";
import { postJson } from "../lib/client/api";
import { audioContext, decodeMp3, playBuffer } from "../lib/voice-audio";
import { btn, card } from "./ui";

const LIVE_QUIET_MS = 900;
const LIVE_MAX_MS = 15_000;

// D-821 (Simo 1.12.2026: "the stress sounds like two words, HAR NO-va"): how Nova says the name is picked by ear.
// Each variant is said in Nova's own voice in the same sentence (the TTS with that variant's dictionary); the one picked
// is the one she speaks with from then on — on stage and when you talk to her.
export function VoicePronounce({ enabled }: { enabled: boolean }) {
  const t = useT();
  const [current, setCurrent] = useState<HarnovaSaying | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // D-822: the plan does not allow the TTS with this voice — she says the sentence herself, live (the variant is chosen first)
  const [live, setLive] = useState(false);
  const playing = useRef<{ stop(): void } | null>(null);

  useEffect(() => () => playing.current?.stop(), []);
  useEffect(() => {
    if (!enabled) return;
    void postJson("/api/voice/pronunciation", {}).then((r) => {
      if (r.status === 200 && typeof r.body.pron === "string") setCurrent(r.body.pron as HarnovaSaying);
    });
  }, [enabled]);

  /** the live Nova says the sentence with this variant: chosen, then a short session whose first words are the sentence */
  const hearLive = async (saying: HarnovaSaying) => {
    const ch = await postJson("/api/voice/pronunciation", { saying });
    if (ch.status !== 200 || typeof ch.body.pron !== "string") {
      setErr(typeof ch.body.error === "string" ? ch.body.error : String(ch.status));
      return;
    }
    setCurrent(ch.body.pron as HarnovaSaying);
    const r = await postJson("/api/voice/session", {});
    if (typeof r.body.signed_url !== "string") {
      setErr(typeof r.body.error === "string" ? r.body.error : String(r.status));
      return;
    }
    setBusy(`play:${saying}`);
    const { Conversation } = await import("@elevenlabs/client");
    let spoke = false;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    let finish: () => void = () => undefined;
    const over = new Promise<void>((resolve) => (finish = resolve));
    const s = await Conversation.startSession({
      signedUrl: r.body.signed_url,
      connectionType: "websocket",
      overrides: { agent: { firstMessage: HARNOVA_TRY_LINE } },
      onModeChange: ({ mode }) => {
        clearTimeout(quiet);
        if (mode === "speaking") spoke = true;
        else if (spoke) quiet = setTimeout(finish, LIVE_QUIET_MS);
      },
    });
    s.setMicMuted(true);
    playing.current = { stop: finish };
    await Promise.race([over, new Promise((resolve) => setTimeout(resolve, LIVE_MAX_MS))]);
    await s.endSession().catch(() => undefined);
  };

  const hear = async (saying: HarnovaSaying) => {
    playing.current?.stop();
    setBusy(`hear:${saying}`);
    setErr(null);
    const ctx = audioContext();
    try {
      if (live) return await hearLive(saying);
      const r = await postJson("/api/voice/say", { text: HARNOVA_TRY_LINE, saying });
      if (r.status === 402 || r.body.error === "voice_plan_required") {
        setLive(true);
        return await hearLive(saying);
      }
      if (r.status !== 200 || typeof r.body.audio !== "string") {
        setErr(typeof r.body.error === "string" ? r.body.error : String(r.status));
        return;
      }
      const p = playBuffer(ctx, await decodeMp3(ctx, r.body.audio));
      playing.current = p;
      setBusy(`play:${saying}`);
      await p.ended;
    } catch {
      setErr("audio");
    } finally {
      setBusy(null);
    }
  };
  const choose = async (saying: HarnovaSaying) => {
    setBusy(`choose:${saying}`);
    setErr(null);
    try {
      const r = await postJson("/api/voice/pronunciation", { saying });
      if (r.status === 200 && typeof r.body.pron === "string") setCurrent(r.body.pron as HarnovaSaying);
      else setErr(typeof r.body.error === "string" ? r.body.error : String(r.status));
    } catch {
      setErr("network");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-label={t("voice.pron.title")} className={`${card} space-y-3 p-5`}>
      <h2 className="text-sm font-medium">{t("voice.pron.title")}</h2>
      <p className="text-xs text-mute">{t("voice.pron.help")}</p>
      {live && <p className="rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">{t("voice.pron.liveNote")}</p>}
      <ul className="divide-y divide-line">
        {HARNOVA_SAYINGS.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <span className="min-w-0 flex-1 text-sm">
              {t(`voice.pron.v.${s.id}` as Key)} <span className="font-mono text-xs text-mute">{s.value}</span>
              {current === s.id && <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent-text">{t("voice.pron.chosen")}</span>}
            </span>
            <button type="button" className={btn.secondary} disabled={!enabled || busy !== null} onClick={() => void hear(s.id)}>{busy === `play:${s.id}` ? t("voice.pron.playing") : busy === `hear:${s.id}` ? t("voice.pron.loading") : t("voice.pron.hear")}</button>
            <button type="button" className={btn.ghost} disabled={!enabled || busy !== null || current === s.id} onClick={() => void choose(s.id)}>{t("voice.pron.choose")}</button>
          </li>
        ))}
      </ul>
      {err && <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{err === "voice_plan_required" ? t("voice.pron.planRequired") : t("voice.pron.failed", { error: err })}</p>}
    </section>
  );
}
