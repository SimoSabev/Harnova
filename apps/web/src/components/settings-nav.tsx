"use client";
import Link from "next/link";
import { useT } from "../i18n/client";
import type { SettingsGroup, SettingsId } from "../lib/settings-nav";
import { useDesktop } from "./local-access";

// D-873: the settings' own column, in the feel of the tasks side bar (D-874): a calm heading per group and one row per
// page; the open page is marked. A page that needs the person carries a small amber mark. Local access shows only in
// the desktop app (its page says so in a browser).
export function SettingsNav({ groups, current, attention = [] }: { groups: SettingsGroup[]; current: SettingsId | "overview"; attention?: readonly SettingsId[] }) {
  const t = useT();
  const desktop = useDesktop();
  return (
    <nav aria-label={t("settings.nav.label")} data-side="settings" className="flex flex-col gap-1 text-sm">
      <Link href="/settings" aria-current={current === "overview" ? "page" : undefined}
        className="rounded-md px-2 py-1.5 font-medium text-ink transition hover:bg-raised aria-[current=page]:bg-raised">{t("settings.title")}</Link>
      {groups.map((g) => (
        <section key={g.id} aria-labelledby={`sn-${g.id}`} className="pt-3">
          <h2 id={`sn-${g.id}`} className="px-2 pb-1 text-xs font-medium text-mute">{t(g.title)}</h2>
          <ul>
            {g.items.filter((i) => !i.desktop || desktop || current === i.id).map((i) => (
              <li key={i.id}>
                <Link href={i.href} aria-current={current === i.id ? "page" : undefined}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-ink transition hover:bg-raised aria-[current=page]:bg-raised aria-[current=page]:font-medium">
                  <span className="min-w-0 flex-1 truncate">{t(i.title)}</span>
                  {attention.includes(i.id) && <span className="sig-diamond inline-block size-2 shrink-0 bg-warn" role="img" aria-label={t("hub.state.attention")} />}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}

/** D-873: a part of a server page that exists only in the desktop app (local access) */
export function DesktopOnly({ children }: { children: React.ReactNode }) {
  return useDesktop() ? <>{children}</> : null;
}
