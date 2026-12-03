import type { Metadata } from "next";
import { AccountPanel } from "../../../components/connections/account/account-panel";
import { SettingsFrame } from "../../../components/settings-frame";
import { getT } from "../../../i18n/server";
import { pageName } from "../../../lib/brand";
import { pageCtx } from "../../../lib/server/page";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: pageName((await getT())("account.title")) };
}

// D-498: Settings → Profile and sync. Optional: without signing in nothing changes and nothing leaves this computer.
export default async function AccountPage() {
  const c = await pageCtx();
  const t = await getT();
  return (
    <SettingsFrame current="account" title={t("account.title")} intro={t("settings.accountHint")} waiting={c.waiting}>
      <AccountPanel />
    </SettingsFrame>
  );
}
