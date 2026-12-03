import type { Metadata } from "next";
import { ConnectionsManager } from "../../../components/connections-ui";
import { SettingsFrame } from "../../../components/settings-frame";
import { card } from "../../../components/ui";
import { getT } from "../../../i18n/server";
import { pageName } from "../../../lib/brand";
import { agentsView } from "../../../lib/server/connections";
import { UsagePanel } from "../../../components/usage-panel";
import { usageView } from "../../../lib/usage";
import { db } from "../../../lib/server/db";
import { accountLimits } from "../../../lib/server/conversation";
import { accountWindows, usageRows } from "../../../lib/server/usage";
import { pageCtx } from "../../../lib/server/page";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: pageName((await getT())("settings.nav.models")) };
}

// D-393: Settings → Models — every saved connection with its models and the default the task box starts with.
// D-629: above them, the usage — what each account and model spent, the work it did, and what is left.
// D-647: what is left of a subscription is its provider's windows, as its CLI last reported them (the ledger).
export default async function ModelsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const c = await pageCtx();
  const t = await getT();
  const days = (await searchParams).days === "30" ? 30 : 7;
  const limits = await accountLimits(db(), c.org);
  const [v, rows, windows] = await Promise.all([agentsView(t.lang, process.env, limits), usageRows(db(), c.org, days + 1), accountWindows(db(), c.org)]);
  const usage = usageView(rows, v.agents, { now: Date.now(), days, windows });
  return (
    <SettingsFrame current="models" title={t("settings.nav.models")} intro={t("conn.intro")} waiting={c.waiting}>
      <UsagePanel v={usage} days={days} t={t} />
      {!v.local ? <p className={`${card} p-5 text-sm text-mute`}>{t("conn.onlyLocal")}</p>
        : c.role !== "owner" ? <p className={`${card} p-5 text-sm text-mute`}>{t("error.keys_not_an_owner")}</p>
        : <div data-stage="models"><ConnectionsManager connections={v.connections} agents={v.agents} preferred={{ agent: v.prefs.defaultAgent, model: v.prefs.defaultModel }} /></div>}
    </SettingsFrame>
  );
}
