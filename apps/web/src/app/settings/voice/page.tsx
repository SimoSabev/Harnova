import type { Metadata } from "next";
import { SettingsFrame } from "../../../components/settings-frame";
import { card } from "../../../components/ui";
import { VoiceSettings } from "../../../components/voice-settings";
import { getT } from "../../../i18n/server";
import { pageName } from "../../../lib/brand";
import { controlKeys } from "../../../lib/server/keys";
import { requestKeys } from "../../../lib/server/online/request-keys";
import { pageCtx } from "../../../lib/server/page";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: pageName((await getT())("settings.nav.voice")) };
}

// D-556: Settings → Voice — Jarvis's key and agent. Only on `mandat local`: the key goes to its proxy.
export default async function VoicePage() {
  const c = await pageCtx();
  const t = await getT();
  const ctl = controlKeys(process.env) ?? requestKeys(); // D-910: online, the profile's own keys
  const status = ctl ? await ctl.status() : null;
  return (
    <SettingsFrame current="voice" title={t("settings.nav.voice")} intro={t("voice.settings.intro")} waiting={c.waiting}>
      {status === null ? <p className={`${card} p-5 text-sm text-mute`}>{t("conn.onlyLocal")}</p>
        : <VoiceSettings isSet={status.providers.includes("elevenlabs")} canSet={c.role === "owner"} />}
    </SettingsFrame>
  );
}
