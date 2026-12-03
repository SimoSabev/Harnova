import type { Metadata } from "next";
import { DesktopAppPanel } from "../../../components/desktop-app-panel";
import { LocalAccessPanel } from "../../../components/local-access";
import { SettingsFrame } from "../../../components/settings-frame";
import { getT } from "../../../i18n/server";
import { pageName } from "../../../lib/brand";
import { pageCtx } from "../../../lib/server/page";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: pageName((await getT())("local.title")) };
}

// E9g A3 (D-373): Settings → Local access; D-750/D-752: the app's update switch and diagnostic report under it. The list comes from the desktop app over the bridge; in a browser the page
// says it works only in the desktop app.
export default async function LocalAccessPage() {
  const c = await pageCtx();
  const t = await getT();
  return (
    <SettingsFrame current="local" title={t("local.title")} intro={t("local.intro")} waiting={c.waiting}>
      <LocalAccessPanel />
      <DesktopAppPanel />
    </SettingsFrame>
  );
}
