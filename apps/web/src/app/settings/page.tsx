import type { Metadata } from "next";
import Link from "next/link";
import { connectionTiles } from "../../components/connections/hub-view";
import type { Tile, TileId } from "../../components/connections/hub-view";
import { TILE_TONE, tileStatus } from "../../components/connections/hub";
import { subscriptionCards } from "../../components/connections/subscriptions/subscriptions-view";
import { SettingsFrame, settingsMap } from "../../components/settings-frame";
import { DesktopOnly } from "../../components/settings-nav";
import { getT } from "../../i18n/server";
import { pageName } from "../../lib/brand";
import type { SettingsId, SettingsItem } from "../../lib/settings-nav";
import { accountMenu } from "../../lib/server/account/menu";
import { agentsView } from "../../lib/server/connections";
import { db } from "../../lib/server/db";
import { controlKeys } from "../../lib/server/keys";
import { mcpCatalog } from "../../lib/server/mcp";
import { skillCatalog } from "../../lib/server/tools-import";
import { PROVIDERS } from "@mandat/contract";
import { pageCtx } from "../../lib/server/page";
import type { T } from "../../i18n/t";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: pageName((await getT())("settings.title")) };
}

// D-873 (Simo 3.12.2026): the settings overview — the same four groups as the column (lib/settings-nav.ts), one row per
// page with one line of what it is for and, where it counts, what is connected now (D-500's tiles). Language, theme and
// appearance moved to their own page (Settings → Language and look); nothing was dropped.
// D-498: "Profile and sync" only in `pnpm local` with a sync server; roles only where people share an organisation.
export default async function SettingsPage() {
  const c = await pageCtx();
  const t = await getT();
  const v = await agentsView(t.lang);
  const accounts = (await controlKeys(process.env)?.accounts()) ?? [];
  const [servers, skills, account, groups] = await Promise.all([mcpCatalog(db(), c.uid, c.org), skillCatalog(db(), c.uid, c.org), v.local ? accountMenu() : Promise.resolve("hidden" as const), settingsMap()]);
  const tiles = connectionTiles({ local: v.local, subscriptions: subscriptionCards(accounts), keys: v.connections.map((k) => ({ hasKey: k.hasKey, kind: PROVIDERS[k.provider].kind })), servers, skills, models: v.agents.filter((a) => !a.id.startsWith("fake")).reduce((n, a) => n + a.models.length, 0), account });
  const byId = new Map<string, Tile>(tiles.map((x) => [x.id, x]));
  const attention = tiles.filter((x) => x.state === "attention").map((x) => x.id as TileId & SettingsId);
  return (
    <SettingsFrame current="overview" title={t("settings.title")} intro={t("settings.intro")} waiting={c.waiting} attention={attention}>
      <div className="flex flex-col gap-8">
        {groups.map((g, n) => (
          // D-870: the stage's quick pass outlines the first group (data-stage)
          <section key={g.id} aria-labelledby={`so-${g.id}`} data-stage={n === 0 ? "settings-hub" : undefined}>
            <h2 id={`so-${g.id}`} className="mb-2 text-sm font-medium text-mute">{t(g.title)}</h2>
            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
              {g.items.map((i) => {
                const row = <Row t={t} item={i} tile={byId.get(i.id)} />;
                return i.desktop ? <DesktopOnly key={i.id}><li>{row}</li></DesktopOnly> : <li key={i.id}>{row}</li>;
              })}
            </ul>
          </section>
        ))}
      </div>
    </SettingsFrame>
  );
}

function Row({ t, item, tile }: { t: T; item: SettingsItem; tile: Tile | undefined }) {
  return (
    <Link href={item.href} className="group flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-raised focus-visible:bg-raised focus-visible:outline-none">
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium text-ink">{t(item.title)}</span>
        <span className="mt-0.5 block text-sm text-mute">{t(item.hint)}</span>
      </span>
      {tile && <span className={`hidden shrink-0 rounded-full border px-2 py-0.5 text-xs sm:inline ${TILE_TONE[tile.state]}`}>{tileStatus(t, tile)}</span>}
      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 shrink-0 text-faint transition group-hover:text-ink" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
    </Link>
  );
}
