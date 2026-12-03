"use client";
import Link from "next/link";
import type { T } from "../i18n/t";
import type { HomeProject } from "../lib/home";
import { shownProjects } from "../lib/presenting";
import { btn } from "./ui";

// D-852 (night before NETIT): Home while Harnova is shown to a room — no counts of waiting or failed work, no test
// projects: one calm line and the projects that went through their interview, each with "New task" and its frame (the
// project's description, rules, profile and plan). The block is the room's next step (data-stage="home-next").
export function PresentingHome({ t, projects }: { t: T; projects: readonly HomeProject[] }) {
  const ready = shownProjects(projects, true);
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 pb-6 pt-4">
      <header className="flex items-start gap-4">
        <span aria-hidden="true" className="logo-mark mt-1 inline-block size-9 shrink-0" />
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl font-semibold tracking-[-0.01em]">{t("home.dash.title")}</h1>
          <p className="mt-1 text-lg leading-relaxed text-mute">{t("presenting.home.say")}</p>
        </div>
      </header>
      <section aria-label={t("presenting.home.next")} data-stage="home-next" className="flex flex-col gap-4 rounded-[16px] border border-accent/40 bg-accent-soft/40 p-6">
        <p className="flex items-center gap-2.5 text-base font-medium text-accent-text">
          <span aria-hidden="true" className="sig-diamond inline-block size-3 bg-accent" />
          {t("presenting.home.next")}
        </p>
        {ready.length === 0 ? (
          <Link href="/" className={`${btn.primary} self-start rounded-full px-5 py-2 text-base`}>{t("ws.new")}</Link>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {ready.map((p) => (
              <li key={p.id} className="flex flex-col gap-4 rounded-[14px] border border-line bg-panel p-5">
                <span className="min-w-0">
                  <span className="block truncate font-mono text-xl font-semibold text-ink">{p.name}</span>
                  <span className="mt-1 flex items-center gap-2 text-base text-mute">
                    <span aria-hidden="true" className="inline-block size-2.5 rounded-[3px] bg-ok" />
                    {t("home.proj.ready")}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-3">
                  <Link href={`/?repo=${p.id}`} className={`${btn.primary} rounded-full px-4 py-2 text-base`}>{t("home.proj.task")}</Link>
                  <Link href={`/harness?repo=${p.id}`} className={`${btn.secondary} rounded-full px-4 py-2 text-base`}>{t("presenting.home.frame")}</Link>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
