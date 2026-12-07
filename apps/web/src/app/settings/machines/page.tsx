import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MachinesPanel } from "../../../components/machines-panel";
import { SettingsFrame } from "../../../components/settings-frame";
import { getT } from "../../../i18n/server";
import { pageName } from "../../../lib/brand";
import { authMode } from "../../../lib/server/auth";
import { db } from "../../../lib/server/db";
import { pageCtx } from "../../../lib/server/page";
import { listRunners } from "../../../lib/server/runners";
import { ago } from "../../../lib/status";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: pageName((await getT())("hub.machines.title")) };
}

// D-1027: Settings → Connected computers (online only). An owner makes a one-time token for `mandat runner connect`, sees
// the team's computers (online or not, the last heartbeat, what each one runs) and revokes one.
export default async function MachinesPage() {
  if (authMode() !== "online") notFound();
  const c = await pageCtx();
  const t = await getT();
  const now = new Date();
  const runners = await listRunners(db(), { uid: c.uid, org: c.org });
  const rows = runners.map((r) => ({
    id: r.id,
    name: r.name,
    live: r.live,
    seen: r.lastSeen ? t("machines.last", { when: ago(r.lastSeen, now, t.lang) }) : t("machines.never"),
    runs: r.agents.filter((a) => a.status === "ready").map((a) => a.label),
  }));
  return (
    <SettingsFrame current="machines" title={t("hub.machines.title")} intro={t("machines.intro")} waiting={c.waiting}>
      <MachinesPanel rows={rows} canEdit={c.role === "owner"} />
    </SettingsFrame>
  );
}
