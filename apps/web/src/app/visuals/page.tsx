import type { Metadata } from "next";
import { visualPromptHint } from "@mandat/contract";
import { ModelText, VisualCard } from "../../components/artifacts";
import { Shell } from "../../components/shell";
import { VisualTry } from "../../components/visual-try";
import { getT } from "../../i18n/server";
import { pageCtx } from "../../lib/server/page";
import { VISUAL_EXAMPLES, exampleReply } from "../../lib/visual-examples";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("visuals.title") };
}

// D-901: what a model (the agent, the interviewer, Nova) may draw — each kind drawn from an example, the first one as
// a whole reply arrives (its words, then the fenced block), and the lines its prompt carries.
export default async function VisualsPage() {
  const c = await pageCtx();
  const t = await getT();
  const [first, ...rest] = VISUAL_EXAMPLES;
  return (
    <Shell current="metrics" waiting={c.waiting} wide>
      <h1 className="font-display text-2xl font-semibold tracking-tight">{t("visuals.title")}</h1>
      <p className="mt-1 max-w-3xl text-sm text-mute">{t("visuals.lead")}</p>
      {first && (
        <section aria-label={t("visuals.reply")} className="mt-6 max-w-3xl">
          <p className="mb-2 text-xs font-medium text-mute">{t("visuals.reply")}</p>
          <ModelText src={exampleReply(first)} t={t} className="text-[15px]" />
        </section>
      )}
      <div className="mt-8 grid gap-4 lg:grid-cols-2">
        {rest.map((s) => <VisualCard key={s.title} spec={s} t={t} from="model" />)}
      </div>
      <section className="mt-8 max-w-3xl">
        <VisualTry />
      </section>
      <details className="mt-8 max-w-3xl rounded-xl border border-line px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-mute hover:text-ink">{t("visuals.prompt")}</summary>
        <pre className="mt-3 whitespace-pre-wrap font-mono text-xs text-mute">{visualPromptHint()}</pre>
      </details>
    </Shell>
  );
}
