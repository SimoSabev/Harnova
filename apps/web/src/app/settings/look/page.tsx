import type { Metadata } from "next";
import { cookies } from "next/headers";
import { AppearanceChoice } from "../../../components/appearance-choice";
import { SettingsFrame } from "../../../components/settings-frame";
import { LangChoice, ThemeChoice } from "../../../components/theme-switch";
import { card } from "../../../components/ui";
import { getT } from "../../../i18n/server";
import { parseAppearance } from "../../../lib/appearance";
import { pageName } from "../../../lib/brand";
import { parseTheme } from "../../../lib/prefs";
import { pageCtx } from "../../../lib/server/page";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: pageName((await getT())("settings.nav.look")) };
}

// D-873: Settings → Language and look — the language (E7f, cookie `lang`), the theme (D-305) and the person's accent,
// ground, Nova colour and size (D-599); they were on the settings page itself before.
export default async function LookPage() {
  const c = await pageCtx();
  const t = await getT();
  const jar = await cookies();
  return (
    <SettingsFrame current="look" title={t("settings.nav.look")} intro={t("settings.nav.lookHint")} waiting={c.waiting}>
      <div className="flex flex-col gap-4">
        <section aria-labelledby="s-lang" className={`${card} p-5`}>
          <h2 id="s-lang" className="mb-4 font-display text-base font-semibold">{t("settings.lang")}</h2>
          <LangChoice value={t.lang} />
        </section>
        <section aria-labelledby="s-theme" className={`${card} p-5`}>
          <h2 id="s-theme" className="mb-4 font-display text-base font-semibold">{t("settings.theme")}</h2>
          <ThemeChoice value={parseTheme(jar.get("theme")?.value)} />
        </section>
        <section aria-labelledby="s-look" className={`${card} p-5`}>
          <h2 id="s-look" className="font-display text-base font-semibold">{t("settings.look")}</h2>
          <p className="mb-4 text-sm text-mute">{t("settings.lookHint")}</p>
          <AppearanceChoice value={parseAppearance({ accent: jar.get("accent")?.value, ground: jar.get("ground")?.value, nova: jar.get("nova")?.value, scale: jar.get("scale")?.value })} />
        </section>
      </div>
    </SettingsFrame>
  );
}
