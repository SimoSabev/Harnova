import Link from "next/link";
import { getT } from "../i18n/server";
import { settingsGroups } from "../lib/settings-nav";
import type { SettingsGroup, SettingsId } from "../lib/settings-nav";
import { accountMenu } from "../lib/server/account/menu";
import { hostedLoginClis } from "@mandat/contract";
import { authMode } from "../lib/server/auth";
import { controlKeys } from "../lib/server/keys";
import { SettingsNav } from "./settings-nav";
import { Shell } from "./shell";

/** D-873: which settings pages show here — the old page's rules (the profile needs this computer and a sync server) */
export async function settingsMap(): Promise<SettingsGroup[]> {
  const local = controlKeys(process.env) !== null;
  const account = local ? await accountMenu() : "hidden";
  return settingsGroups({ authLocal: authMode() === "local", account, online: authMode() === "online", hostedSubs: hostedLoginClis(process.env.MANDAT_HOSTED_SUBSCRIPTIONS).length > 0 });
}

// D-873: one frame for every settings page — the settings' column on the left (from tablet width up), the page on the
// right with its title and one line of what it is for; on a phone a link back to all settings stands in for the column.
export async function SettingsFrame({ current, title, intro, waiting, wide = false, attention, children }: { current: SettingsId | "overview"; title: string; intro?: string; waiting: number | null; wide?: boolean; attention?: readonly SettingsId[]; children: React.ReactNode }) {
  const t = await getT();
  const groups = await settingsMap();
  return (
    <Shell current="settings" waiting={waiting} wide>
      <div className="md:grid md:grid-cols-[12.5rem_minmax(0,1fr)] md:gap-8 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10">
        <aside className="hidden md:block">
          <div className="sticky top-6"><SettingsNav groups={groups} current={current} {...(attention ? { attention } : {})} /></div>
        </aside>
        <div className={`min-w-0 ${wide ? "" : "max-w-3xl"}`}>
          {current !== "overview" && (
            <p className="mb-2 text-sm md:hidden"><Link href="/settings" className="text-mute underline-offset-4 hover:text-ink hover:underline">← {t("settings.back")}</Link></p>
          )}
          <h1 className="font-display text-2xl font-semibold tracking-tight">{title}</h1>
          {intro && <p className="mt-1 max-w-2xl text-sm text-mute">{intro}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </Shell>
  );
}
