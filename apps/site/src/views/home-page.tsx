import { DownloadButton } from "../components/download-button";
import { Frame } from "../components/frame";
import { HeroStory } from "../components/hero-story";
import { Shot } from "../components/shot";
import { btn, link } from "../components/ui";
import { pagePath, translator } from "../i18n/t";
import type { Key, Lang } from "../i18n/t";
import { docPath } from "../lib/docs";

// E9g B (D-377), D-608, D-905: "/" — the scroll story of one task (the hero), then why Harnova exists, its security as
// the settings it runs with, the agents it runs, the real app, and the way to try it. Every fact is the code's.

const SECURITY: readonly (readonly [Key, Key])[] = [
  ["sec.key.term", "sec.key.desc"],
  ["sec.box.term", "sec.box.desc"],
  ["sec.net.term", "sec.net.desc"],
  ["sec.export.term", "sec.export.desc"],
  ["sec.ledger.term", "sec.ledger.desc"],
  ["sec.us.term", "sec.us.desc"],
];

const AGENTS: readonly (readonly [Key, Key])[] = [
  ["agents.cli.term", "agents.cli.desc"],
  ["agents.sub.term", "agents.sub.desc"],
  ["agents.local.term", "agents.local.desc"],
  ["agents.demo.term", "agents.demo.desc"],
];

const h2 = "text-3xl font-semibold leading-tight tracking-[-0.025em] text-balance sm:text-[2.6rem]";
const leadCls = "mt-4 max-w-[38rem] text-lg leading-relaxed text-mute";

function Facts({ items, t, cols }: { items: readonly (readonly [Key, Key])[]; t: (k: Key) => string; cols: string }) {
  return (
    <dl className={`mt-10 grid gap-x-10 gap-y-8 ${cols}`}>
      {items.map(([term, desc]) => (
        <div key={term} className="border-t border-line-strong pt-4">
          <dt className="text-[15px] font-semibold text-ink">{t(term)}</dt>
          <dd className="mt-2 text-[15px] leading-relaxed text-mute">{t(desc)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function HomePage({ lang }: { lang: Lang }) {
  const t = translator(lang);
  const doc = (slug: Parameters<typeof docPath>[0]) => pagePath(lang, docPath(slug));
  return (
    <Frame lang={lang} page="/" wide>
      <HeroStory lang={lang} t={t} />

      <section id="why" aria-labelledby="why-title" className="mt-24 grid scroll-mt-20 items-center gap-x-14 gap-y-4 border-t border-line pt-20 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div>
          <h2 id="why-title" className={h2}>{t("why.title")}</h2>
          <p className="mt-6 text-[17px] leading-[1.7] text-mute">{t("why.p1")}</p>
          <p className="mt-4 text-[17px] leading-[1.7] text-mute">{t("why.p2")}</p>
          <p className="mt-6 border-l-2 border-accent pl-4 text-[15px] leading-relaxed text-ink">{t("why.ladder")}</p>
        </div>
        <Shot name="task-verified" lang={lang} alt={t("why.shot")} caption={t("why.shotCaption")} />
      </section>

      <section id="security" aria-labelledby="sec-title" className="mt-24 scroll-mt-20 border-t border-line pt-20">
        <h2 id="sec-title" className={h2}>{t("sec.title")}</h2>
        <p className={leadCls}>{t("sec.lead")}</p>
        <Facts items={SECURITY} t={t} cols="sm:grid-cols-2 lg:grid-cols-3" />
        <p className="mt-10">
          <a className={link} href={doc("security")}>{t("sec.more")}</a>
        </p>
      </section>

      <section id="agents" aria-labelledby="agents-title" className="mt-24 scroll-mt-20 border-t border-line pt-20">
        <h2 id="agents-title" className={h2}>{t("agents.title")}</h2>
        <p className={leadCls}>{t("agents.lead")}</p>
        <Facts items={AGENTS} t={t} cols="sm:grid-cols-2" />
        <p className="mt-10">
          <a className={link} href={doc("keys")}>{t("agents.more")}</a>
        </p>
      </section>

      <section id="screens" aria-labelledby="screens-title" className="mt-24 scroll-mt-20 border-t border-line pt-20">
        <h2 id="screens-title" className={h2}>{t("screens.title")}</h2>
        <p className={leadCls}>{t("screens.lead")}</p>
        <div className="grid gap-x-8 lg:grid-cols-2">
          <Shot name="board" lang={lang} alt={t("screens.board")} caption={t("screens.boardCaption")} />
          <Shot name="task-failed" lang={lang} alt={t("screens.failed")} caption={t("screens.failedCaption")} />
        </div>
      </section>

      <section id="get" aria-labelledby="get-title" className="mt-16 scroll-mt-20 rounded-[16px] border border-line bg-panel px-6 py-12 sm:px-12 sm:py-16">
        <h2 id="get-title" className={h2}>{t("get.title")}</h2>
        <p className={leadCls}>{t("get.lead")}</p>
        <div className="mt-8 flex flex-wrap items-center gap-3">
          <DownloadButton lang={lang} />
          <a className={`${btn.secondary} px-5 py-2.5 text-[15px]`} href={pagePath(lang, "/download/")}>{t("download.all")}</a>
          <a className={`${btn.ghost} px-4 py-2.5 text-[15px]`} href={doc("getting-started")}>{t("get.start")}</a>
        </div>
      </section>
    </Frame>
  );
}
