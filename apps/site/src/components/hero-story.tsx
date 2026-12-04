import type { CSSProperties, ReactNode } from "react";
import { pagePath } from "../i18n/t";
import type { Lang, T } from "../i18n/t";
import { HERO_CHECKS, HERO_CONTRACT, HERO_LEDGER, HERO_SANDBOX, HERO_STEPS, HERO_TESTS } from "../lib/hero";
import type { HeroStepId } from "../lib/hero";
import { DownloadButton } from "./download-button";
import { HeroSync } from "./hero-sync";
import { Rich } from "./rich";
import { btn } from "./ui";

// D-905: the hero — the promise and the way to download, then one task of the demo project told in five steps. The step
// texts scroll; the stage beside them (on a phone: above them) stays and changes scene with the step being read
// (HeroSync writes data-step; site.css moves only transform and opacity). The facts on the stage are the code's (hero.ts).

const delay = (i: number): CSSProperties => ({ "--i": i }) as CSSProperties;

function Item({ i, className = "", children }: { i: number; className?: string; children: ReactNode }) {
  return (
    <div className={`hero-item ${className}`} style={delay(i)}>
      {children}
    </div>
  );
}

function Scene({ id, children }: { id: HeroStepId; children: ReactNode }) {
  return (
    <div data-scene={id} aria-hidden={id === "task" ? "false" : "true"} className="hero-scene absolute inset-0 flex flex-col p-5 sm:p-7">
      {children}
    </div>
  );
}

const mono = "font-mono text-[12px] sm:text-[13px]";
const row = "flex flex-col gap-1 border-t border-line py-2.5 sm:flex-row sm:gap-4";
const term = "w-40 shrink-0 text-[12px] text-mute sm:text-[13px]";

function Check() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

function Stage({ t }: { t: T }) {
  return (
    <div data-step="task" className="hero-stage overflow-hidden rounded-[14px] border border-line-strong bg-panel shadow-[0_30px_80px_-40px_rgb(0_0_0/0.7)]">
      <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
        <span aria-hidden="true" className="logo-mark inline-block size-4" />
        <span className="truncate text-[13px] text-mute">{t("hero.stage.title")}</span>
        <ol aria-hidden="true" className="ml-auto flex gap-1">
          {HERO_STEPS.map((s) => (
            <li key={s.id} className="hero-seg h-1 w-5 overflow-hidden rounded-full bg-line sm:w-7">
              <span className="block h-full w-full rounded-full bg-accent" />
            </li>
          ))}
        </ol>
      </div>
      <div className="relative h-[20rem] sm:h-[25rem]">
        <Scene id="task">
          <Item i={0}>
            <p className="text-[12px] text-mute">{t("hero.stage.contract")}</p>
            <p className="mt-2 text-[15px] font-medium leading-snug text-ink text-pretty sm:text-lg">{t("hero.stage.taskText")}</p>
          </Item>
          <dl className="mt-auto">
            <Item i={1} className={row}>
              <dt className={term}>{t("hero.stage.may")}</dt>
              <dd className={`${mono} text-ink`}>{HERO_CONTRACT.allowed.join("  ")}</dd>
            </Item>
            <Item i={2} className={row}>
              <dt className={term}>{t("hero.stage.must")}</dt>
              <dd className={`${mono} text-ink`}>{HERO_CONTRACT.mustPass[0]}</dd>
            </Item>
            <Item i={3} className={row}>
              <dt className={term}>{t("hero.stage.tests")}</dt>
              <dd className={`${mono} text-ink`}>{t("hero.stage.no")}</dd>
            </Item>
            <Item i={4} className={`${row} max-sm:hidden`}>
              <dt className={term}>{t("hero.stage.protected")}</dt>
              <dd className={`${mono} text-mute`}>{HERO_CONTRACT.protectedSample.join("  ")}  …</dd>
            </Item>
          </dl>
        </Scene>

        <Scene id="sandbox">
          <div className="flex h-full gap-3 sm:gap-4">
            <Item i={0} className="hero-box flex min-w-0 flex-1 flex-col rounded-[12px] border border-dashed border-info/70 bg-info-soft/40 p-3 sm:p-4">
              <p className="text-[12px] text-info">{t("hero.stage.container")}</p>
              <div className="mt-3 rounded-[10px] border border-line bg-panel px-3 py-2.5">
                <p className="text-[15px] font-medium text-ink">Claude Code</p>
                <p className="mt-0.5 flex items-center gap-2 text-[12px] text-info">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-info" />
                  {t("hero.stage.working")}
                </p>
              </div>
              <ul className="mt-auto divide-y divide-line/70">
                {HERO_SANDBOX.map((f, i) => (
                  <li key={f.flag} className={`hero-item flex items-baseline justify-between gap-3 py-1.5 ${i > 2 ? "max-sm:hidden" : ""}`} style={delay(i + 1)}>
                    <span className="whitespace-nowrap text-[13px] text-ink">{t(f.label)}</span>
                    <code className="hidden whitespace-nowrap font-mono text-[11px] text-faint xl:inline">{f.flag}</code>
                  </li>
                ))}
              </ul>
            </Item>
            <div className="flex w-[38%] shrink-0 flex-col justify-center gap-3">
              <Item i={6} className="rounded-[12px] border border-line-strong bg-raised p-3">
                <p className="text-[12px] text-mute">{t("hero.stage.network")}</p>
                <p className="mt-1 text-[13px] leading-snug text-ink">{t("hero.stage.networkValue")}</p>
              </Item>
              <Item i={7} className="rounded-[12px] border border-accent/60 bg-accent-soft p-3">
                <p className="text-[12px] text-accent-text">{t("hero.stage.key")}</p>
                <p className="mt-1 text-[13px] leading-snug text-ink">{t("hero.stage.keyValue")}</p>
              </Item>
            </div>
          </div>
        </Scene>

        <Scene id="checks">
          <ul className="space-y-0">
            {HERO_CHECKS.map((c, i) => (
              <li key={c.id} className="hero-item flex items-center gap-3 border-b border-line py-2 sm:py-3" style={delay(i)}>
                <code className="w-8 font-mono text-[13px] text-mute">{c.id}</code>
                <span className="min-w-0 flex-1 text-[13px] leading-snug text-ink sm:text-[14px]">{t(c.label)}</span>
                <span className="hero-tick text-ok"><Check /></span>
              </li>
            ))}
          </ul>
          <div className="mt-auto space-y-2.5 pt-3 sm:space-y-3">
            {([["hero.stage.runA", "hero.stage.runAShort"], ["hero.stage.runB", "hero.stage.runBShort"]] as const).map(([k, short], i) => (
              <Item key={k} i={i + 4}>
                <div className="flex items-baseline justify-between gap-3 text-[12px] sm:text-[13px]">
                  <span className="truncate text-mute">
                    <span className="sm:hidden">{t(short)}</span>
                    <span className="max-sm:hidden">{t(k)}</span>
                  </span>
                  <span className={`${mono} text-ink`}>{HERO_TESTS}/{HERO_TESTS}</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line">
                  <span className="hero-bar block h-full w-full rounded-full bg-ok" />
                </div>
              </Item>
            ))}
          </div>
        </Scene>

        <Scene id="verdict">
          <div className="flex flex-1 flex-col items-start justify-center">
            <Item i={0} className="flex items-center gap-4">
              <span aria-hidden="true" className="hero-star block size-12 bg-ok sm:size-14" />
              <span className="rounded-lg bg-ok-soft px-3 py-1.5 font-mono text-2xl font-semibold tracking-[0.02em] text-ok sm:text-3xl">{t("verdict.VERIFIED")}</span>
            </Item>
            <Item i={1}>
              <p className="mt-5 text-[15px] text-ink">{t("hero.stage.reasons")}</p>
            </Item>
          </div>
          <Item i={2} className="border-t border-line pt-4">
            <p className="text-[12px] text-warn">{t("hero.stage.decide")}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className={`${btn.primary} pointer-events-none`}>{t("hero.stage.approve")}</span>
              <span className={`${btn.secondary} pointer-events-none`}>{t("hero.stage.reject")}</span>
            </div>
          </Item>
        </Scene>

        <Scene id="ledger">
          <ol className="relative space-y-2.5 sm:space-y-4">
            <span aria-hidden="true" className="absolute bottom-3 left-[11px] top-3 w-px bg-line-strong" />
            {HERO_LEDGER.map((kind, i) => (
              <li key={kind} className="hero-item relative flex items-center gap-3" style={delay(i)}>
                <span aria-hidden="true" className="relative z-10 flex size-[23px] shrink-0 items-center justify-center rounded-full border border-line-strong bg-panel font-mono text-[10px] text-mute">{i + 1}</span>
                <code className="font-mono text-[13px] text-ink">{kind}</code>
                <span aria-hidden="true" className="ml-auto hidden font-mono text-[11px] text-faint sm:inline">{i === 0 ? "prev_hash null" : `prev_hash #${i}`}</span>
              </li>
            ))}
          </ol>
          <Item i={6} className="mt-auto border-t border-line pt-3">
            <p className="text-[12px] text-mute">{t("hero.stage.chain")}</p>
            <p className={`${mono} mt-1.5 text-ink`}>
              <span className="text-faint">$ </span>pnpm mandat verify-log
            </p>
          </Item>
        </Scene>
      </div>
    </div>
  );
}

export function HeroStory({ lang, t }: { lang: Lang; t: T }) {
  return (
    <section data-hero="true" aria-labelledby="hero-title" className="hero grid gap-x-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
      <HeroSync />
      <div data-hero-at="task" className="flex flex-col justify-center pb-10 pt-4 lg:col-start-1 lg:row-start-1 lg:min-h-[calc(100svh-9rem)] lg:pb-24">
        <h1 id="hero-title" className="text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.035em] text-balance sm:text-6xl lg:text-[4.1rem]">
          {t("home.title")}
        </h1>
        <p className="mt-6 max-w-[34rem] text-lg leading-relaxed text-mute sm:text-xl sm:leading-relaxed">{t("home.lead")}</p>
        <div className="mt-8 flex flex-wrap items-center gap-3">
          <DownloadButton lang={lang} />
          <a className={`${btn.secondary} px-5 py-2.5 text-[15px]`} href={pagePath(lang, "/docs/")}>{t("home.docs")}</a>
        </div>
        <p className="mt-4 text-sm text-mute">{t("home.free")}</p>
        <p className="mt-12 hidden items-center gap-3 text-sm text-faint lg:flex">
          <span aria-hidden="true" className="hero-cue block h-8 w-px bg-line-strong" />
          {t("hero.hint")}
        </p>
      </div>

      <div className="sticky top-[5.75rem] z-10 sm:top-[3.6rem] -mx-4 self-start bg-canvas px-4 pb-4 pt-2 sm:-mx-6 sm:px-6 lg:top-[calc(50svh-13.5rem)] lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mx-0 lg:bg-transparent lg:px-0 lg:pb-0 lg:pt-[calc(50svh-17rem)]">
        <p className="sr-only">{t("hero.label")}</p>
        <Stage t={t} />
      </div>

      <ol className="lg:col-start-1 lg:row-start-2 lg:pb-[12svh]">
        {HERO_STEPS.map((s, i) => (
          <li key={s.id} data-hero-step={s.id} className="hero-step flex min-h-[62svh] flex-col justify-end py-10 lg:min-h-[78svh] lg:justify-center">
            <div data-hero-text="true">
            <p className="font-mono text-[13px] text-accent-text">
              {i + 1}/{HERO_STEPS.length}
            </p>
            <h2 className="mt-3 text-2xl font-semibold tracking-[-0.02em] sm:text-[1.9rem]">{t(s.title)}</h2>
            <p className="mt-4 max-w-[32rem] text-[17px] leading-[1.7] text-mute">
              <Rich text={t(s.body)} />
            </p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
