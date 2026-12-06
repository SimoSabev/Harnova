import type { Metadata } from "next";
import { ApiKeysPanel } from "../../../components/connections/api-keys/api-keys-panel";
import { OlderKeySections } from "../../../components/connections/api-keys/older-key-sections";
import { SettingsFrame } from "../../../components/settings-frame";
import { card } from "../../../components/ui";
import { getT } from "../../../i18n/server";
import { pageName } from "../../../lib/brand";
import { authMode } from "../../../lib/server/auth";
import { agentsView } from "../../../lib/server/connections";
import { pageCtx } from "../../../lib/server/page";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: pageName((await getT())("apikeys.title")) };
}

// D-475: Settings → API keys — every key for every AI service in one place (several per service, each with a name); the
// keys become models in the task box and in Settings → Models. Below, everything /keys showed before (it redirects here).
export default async function ApiKeysPage() {
  const c = await pageCtx();
  const t = await getT();
  const v = await agentsView(t.lang);
  const online = authMode() === "online"; // D-921: keys sealed in the profile's org on the server, Anthropic and OpenAI
  return (
    <SettingsFrame current="api-keys" title={t("apikeys.title")} intro={t(online ? "apikeys.introOnline" : "apikeys.intro")} waiting={c.waiting}>
      {!v.local ? <p className={`${card} p-5 text-sm text-mute`}>{t("conn.onlyLocal")}</p>
        : <ApiKeysPanel connections={v.connections} canEdit={c.role === "owner"} online={online} />}
      <OlderKeySections online={online} />
    </SettingsFrame>
  );
}
