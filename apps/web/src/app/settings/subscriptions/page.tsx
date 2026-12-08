import type { Metadata } from "next";
import { hostedLoginClis } from "@mandat/contract";
import { SubscriptionsPanel } from "../../../components/connections/subscriptions/subscriptions-panel";
import { subscriptionCards } from "../../../components/connections/subscriptions/subscriptions-view";
import { SettingsFrame } from "../../../components/settings-frame";
import { card } from "../../../components/ui";
import { getT } from "../../../i18n/server";
import { pageName } from "../../../lib/brand";
import { authMode } from "../../../lib/server/auth";
import { controlKeys } from "../../../lib/server/keys";
import { requestKeys } from "../../../lib/server/online/request-keys";
import { pageCtx } from "../../../lib/server/page";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: pageName((await getT())("subs.title")) };
}

// D-462: Settings → Subscriptions — every signed-in subscription and "Add subscription" (the registry of D-460).
export default async function SubscriptionsPage() {
  const c = await pageCtx();
  const t = await getT();
  // D-1075: online, the subscriptions the hosted server signs in (Claude) are managed here; the rest via a connected computer
  const hosted = authMode() === "online" ? hostedLoginClis(process.env.MANDAT_HOSTED_SUBSCRIPTIONS) : [];
  const ctl = controlKeys(process.env) ?? (hosted.length > 0 ? requestKeys(process.env) : null);
  const accounts = (await ctl?.accounts()) ?? [];
  return (
    <SettingsFrame current="subscriptions" title={t("subs.title")} intro={t(hosted.length > 0 ? "subs.introHosted" : "subs.intro")} waiting={c.waiting}>
      {!ctl ? <p className={`${card} p-5 text-sm text-mute`}>{t("conn.onlyLocal")}</p>
        : <>
            {hosted.length > 0 && <p className={`${card} mb-4 p-4 text-sm text-mute`}>{t("welcome.hosted.note")}</p>}
            <SubscriptionsPanel cards={subscriptionCards(accounts)} canManage={c.role === "owner"} titled={false} {...(hosted.length > 0 ? { hostedOnly: hosted } : {})} />
          </>}
    </SettingsFrame>
  );
}
