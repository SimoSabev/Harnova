import type { ReactNode } from "react";
import { SITE_RELEASE_REPO } from "@mandat/contract";
import { CopyButton } from "../components/copy-button";
import { Diagram } from "../components/diagrams";
import { DocToc } from "../components/doc-toc";
import { DocsSearch } from "../components/docs-search";
import { Frame } from "../components/frame";
import { Rich } from "../components/rich";
import { Shot } from "../components/shot";
import { card, h1, h2, label, lead, link } from "../components/ui";
import { pagePath, translator } from "../i18n/t";
import type { Lang, T } from "../i18n/t";
import { DOCS, DOC_GROUPS, docNeighbours, docPath, docSections } from "../lib/docs";
import type { Block, Cell, DocSlug } from "../lib/docs";
import { reasonText } from "../lib/reasons";
import { DOCKER_MIN } from "../lib/requirements";
import { buildDocsIndex } from "../lib/search";

// E9g B step 7 (D-378): one docs page — the side list of all pages, the page's blocks (lib/docs.ts), and the links to
// the previous and the next page. The same renderer for English and Bulgarian. D-608: a product's docs — a quiet sticky
// side list with the current page marked by the accent diamond, readable text (15–16 px, 1.75), framed code and tables.
// D-905: three columns on a wide screen (the list in groups with the search, the page, "On this page" with the section
// being read), a menu on a phone, an anchor beside each heading, a copy button on each command.

const VERDICT_TONE = { VERIFIED: "bg-ok-soft text-ok", UNKNOWN: "bg-warn-soft text-warn", FAILED: "bg-bad-soft text-bad" } as const;

function DocsNav({ lang, current, id }: { lang: Lang; current: DocSlug | null; id: string }) {
  const t = translator(lang);
  return (
    <nav aria-label={t("docs.nav")} id={id}>
      <a href={pagePath(lang, "/docs/")} aria-current={current === null ? "page" : undefined} className="block rounded-md px-3 py-1.5 text-sm font-medium text-ink hover:bg-raised aria-[current=page]:bg-raised">
        {t("docs.title")}
      </a>
      {DOC_GROUPS.map((g) => (
        <div key={g.title} className="mt-5">
          <p className={`${label} px-3`}>{t(g.title)}</p>
          <ul className="mt-1.5 space-y-0.5">
            {g.pages.map((s) => (
              <li key={s}>
                <a
                  href={pagePath(lang, docPath(s))}
                  aria-current={s === current ? "page" : undefined}
                  className="group flex items-center gap-2.5 rounded-md px-3 py-1.5 text-sm text-mute transition hover:bg-raised hover:text-ink aria-[current=page]:bg-raised aria-[current=page]:text-ink"
                >
                  <span aria-hidden="true" className="size-1.5 shrink-0 rotate-45 border-[1.5px] border-line-strong group-aria-[current=page]:border-accent group-aria-[current=page]:bg-accent" />
                  {t(DOCS[s].title)}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function CellView({ cell, lang, t }: { cell: Cell; lang: Lang; t: T }) {
  if (typeof cell === "string") return <Rich text={t(cell)} />;
  if ("code" in cell) return <code className="whitespace-nowrap font-mono text-[0.9em] text-ink">{cell.code}</code>;
  if ("verdict" in cell) return <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-medium ${VERDICT_TONE[cell.verdict]}`}>{t(`verdict.${cell.verdict}`)}</span>;
  return <q className="text-mute">{reasonText(cell.reason, lang)}</q>;
}

function BlockView({ block, lang, t }: { block: Block; lang: Lang; t: T }): ReactNode {
  if ("h2" in block)
    return (
      <h2 id={block.id} className={`mt-14 scroll-mt-20 border-t border-line pt-8 ${h2}`}>
        {t(block.h2)}
        <a href={`#${block.id}`} className="doc-anchor ml-2 font-normal text-mute hover:text-accent-text" aria-label={`${t("docs.anchor")}: ${t(block.h2)}`}>
          #
        </a>
      </h2>
    );
  if ("p" in block)
    return (
      <p className="mt-4 text-[15.5px] leading-[1.75] text-ink/90">
        <Rich text={t(block.p)} />
      </p>
    );
  if ("ul" in block)
    return (
      <ul className="mt-4 list-disc space-y-2 pl-5 text-[15.5px] leading-[1.75] marker:text-line-strong">
        {block.ul.map((k) => (
          <li key={k}>
            <Rich text={t(k)} />
          </li>
        ))}
      </ul>
    );
  if ("code" in block)
    return (
      <div data-code="true" className="relative mt-4">
        <pre className="overflow-x-auto rounded-[10px] border border-line bg-panel py-3.5 pl-4 pr-24 font-mono text-[13px] leading-6 text-ink">
          <code>{block.code}</code>
        </pre>
        <CopyButton text={block.code} label={t("docs.copyLabel")} copy={t("docs.copy")} copied={t("docs.copied")} />
      </div>
    );
  if ("requirements" in block)
    return (
      <ul className="mt-4 list-disc space-y-2 pl-5 text-[15.5px] leading-[1.75] marker:text-line-strong">
        <li>{t("req.docker", { version: DOCKER_MIN })}</li>
        <li>{t("req.disk")}</li>
        <li>{t("req.cpu")}</li>
      </ul>
    );
  // D-905: a list of long commands reads better stacked — the command on its line, what it does under it
  if ("table" in block && block.table.stack)
    return (
      <div className={`${card} mt-4`}>
        <p className={`${label} px-4 pt-3`}>{t(block.table.caption)}</p>
        <dl className="mt-2 divide-y divide-line">
          {block.table.rows.map((row, i) => (
            <div key={i} className="px-4 py-3">
              <dt className="break-words font-mono text-[13px] text-ink [&_code]:whitespace-normal">{row[0] && <CellView cell={row[0]} lang={lang} t={t} />}</dt>
              <dd className="mt-1.5 text-sm leading-relaxed text-mute">
                {row.slice(1).map((c, j) => (
                  <CellView key={j} cell={c} lang={lang} t={t} />
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    );
  // D-905: on a phone a table of three columns does not fit; each row is shown as a card, every cell under its heading
  if ("table" in block)
    return (
      <>
      <div className={`${card} mt-4 sm:hidden`} data-table-phone="true">
        <p className={`${label} px-4 pt-3`}>{t(block.table.caption)}</p>
        <div className="mt-2 divide-y divide-line">
          {block.table.rows.map((row, i) => (
            <dl key={i} className="space-y-2 px-4 py-3 text-sm leading-relaxed">
              {row.map((c, j) => (
                <div key={j}>
                  <dt className="text-xs font-medium text-mute">{t(block.table.head[j] ?? block.table.caption)}</dt>
                  <dd className="mt-0.5">
                    <CellView cell={c} lang={lang} t={t} />
                  </dd>
                </div>
              ))}
            </dl>
          ))}
        </div>
      </div>
      <div className={`${card} mt-4 hidden overflow-x-auto sm:block`}>
        <table className="w-full min-w-[520px] border-collapse text-left text-sm">
          <caption className={`${label} px-4 pt-3 text-left`}>{t(block.table.caption)}</caption>
          <thead>
            <tr className="border-b border-line">
              {block.table.head.map((h) => (
                <th key={h} scope="col" className="px-4 py-2.5 text-xs font-medium text-mute">
                  {t(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.table.rows.map((row, i) => (
              <tr key={i} className="border-b border-line align-top last:border-0">
                {row.map((c, j) =>
                  j === 0 ? (
                    <th key={j} scope="row" className="px-4 py-3 font-normal">
                      <CellView cell={c} lang={lang} t={t} />
                    </th>
                  ) : (
                    <td key={j} className="px-4 py-3 leading-relaxed">
                      <CellView cell={c} lang={lang} t={t} />
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </>
    );
  if ("diagram" in block) return <Diagram name={block.diagram} t={t} />;
  if ("shot" in block) return <Shot name={block.shot} lang={lang} alt={t(block.alt)} caption={t(block.caption)} />;
  return (
    <div className={`${card} mt-4 divide-y divide-line`}>
      {block.faq.map(([q, a]) => (
        <section key={q} className="p-5" aria-labelledby={`q-${q.slice(9)}`}>
          <h2 id={`q-${q.slice(9)}`} className="text-base font-semibold">
            {t(q)}
          </h2>
          <p className="mt-2 text-[15px] leading-relaxed text-mute">
            <Rich text={t(a)} />
          </p>
        </section>
      ))}
    </div>
  );
}

function Layout({ lang, current, sections, children }: { lang: Lang; current: DocSlug | null; sections: readonly { id: string; label: string }[]; children: ReactNode }) {
  const t = translator(lang);
  const labels = { label: t("docs.search.label"), placeholder: t("docs.search.placeholder"), hint: t("docs.search.hint"), none: t("docs.search.none"), count: t("docs.search.count") };
  return (
    <Frame lang={lang} page={current ? docPath(current) : "/docs/"} wide>
      <div className="grid gap-x-12 gap-y-6 md:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[14.5rem_minmax(0,1fr)_12rem]">
        <aside className="md:sticky md:top-20 md:self-start">
          <DocsSearch index={buildDocsIndex(lang)} labels={labels} />
          <details data-docs-menu="true" className="mt-3 rounded-md border border-line md:hidden">
            <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-ink">{t("docs.menu")}</summary>
            <div className="border-t border-line px-1 pb-3 pt-2">
              <DocsNav lang={lang} current={current} id="docs-nav-phone" />
            </div>
          </details>
          <div className="mt-5 hidden max-h-[calc(100svh-10rem)] overflow-y-auto pb-6 md:block">
            <DocsNav lang={lang} current={current} id="docs-nav" />
          </div>
        </aside>
        <article className="min-w-0 max-w-[46rem]">{children}</article>
        {sections.length > 1 && (
          <aside className="hidden xl:block">
            <DocToc title={t("docs.onThisPage")} sections={sections} />
          </aside>
        )}
      </div>
    </Frame>
  );
}

export function DocPage({ lang, slug }: { lang: Lang; slug: DocSlug }) {
  const t = translator(lang);
  const page = DOCS[slug];
  const sections = docSections(slug).map((s) => ({ id: s.id, label: t(s.key) }));
  const group = DOC_GROUPS.find((g) => g.pages.includes(slug));
  const { prev, next } = docNeighbours(slug);
  return (
    <Layout lang={lang} current={slug} sections={sections}>
      {group && <p className="text-sm text-accent-text">{t(group.title)}</p>}
      <h1 className={`mt-2 ${h1}`}>{t(page.title)}</h1>
      <p className={`mt-4 ${lead}`}>{t(page.lead)}</p>
      {sections.length > 2 && (
        <nav aria-label={t("docs.onThisPage")} className="mt-8 rounded-[10px] border border-line px-4 py-3 xl:hidden">
          <p className={label}>{t("docs.onThisPage")}</p>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {sections.map((s) => (
              <li key={s.id}>
                <a className={link} href={`#${s.id}`}>
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {page.blocks.map((b, i) => (
        <BlockView key={i} block={b} lang={lang} t={t} />
      ))}
      <p className="mt-16 text-sm text-mute">
        <a className={link} href={`https://github.com/${SITE_RELEASE_REPO}/issues`}>
          {t("docs.edit")}
        </a>
      </p>
      <nav aria-label={`${t("docs.prev")} / ${t("docs.next")}`} className="mt-6 grid gap-3 border-t border-line pt-8 sm:grid-cols-2">
        {prev ? (
          <a className={`${card} block p-4 transition hover:border-line-strong hover:bg-raised`} href={pagePath(lang, docPath(prev))}>
            <span className="block text-xs text-mute">{t("docs.prev")}</span>
            <span className="mt-1 block text-sm font-medium text-ink">{t(DOCS[prev].title)}</span>
          </a>
        ) : (
          <span />
        )}
        {next && (
          <a className={`${card} block p-4 text-right transition hover:border-line-strong hover:bg-raised`} href={pagePath(lang, docPath(next))}>
            <span className="block text-xs text-mute">{t("docs.next")}</span>
            <span className="mt-1 block text-sm font-medium text-ink">{t(DOCS[next].title)}</span>
          </a>
        )}
      </nav>
    </Layout>
  );
}

export function DocsIndexPage({ lang }: { lang: Lang }) {
  const t = translator(lang);
  return (
    <Layout lang={lang} current={null} sections={[]}>
      <h1 className={h1}>{t("docs.title")}</h1>
      <p className={`mt-4 ${lead}`}>{t("docs.lead")}</p>
      {DOC_GROUPS.map((g) => (
        <section key={g.title} className="mt-12" aria-labelledby={`g-${g.pages[0]}`}>
          <h2 id={`g-${g.pages[0]}`} className={h2}>
            {t(g.title)}
          </h2>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {g.pages.map((s) => (
              <li key={s}>
                <a href={pagePath(lang, docPath(s))} className={`${card} block h-full p-5 transition hover:border-line-strong hover:bg-raised`}>
                  <span className="text-base font-semibold text-ink">{t(DOCS[s].title)}</span>
                  <span className="mt-2 block text-sm leading-relaxed text-mute">{t(DOCS[s].lead)}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Layout>
  );
}
