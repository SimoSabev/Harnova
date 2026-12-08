import type { T } from "../i18n/t";

// D-1053: the first-run tour (D-1051) as the sequence it is — one line from the project to the verdict.
const STEPS = ["project", "task", "sandbox", "verdict"] as const;

export function TourSteps({ t }: { t: T }) {
  return (
    <ol className="mt-6">
      {STEPS.map((k, i) => (
        <li key={k} className="relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-4 pb-5 last:pb-0">
          {i < STEPS.length - 1 && <span aria-hidden="true" className="absolute bottom-0 left-[15px] top-8 w-0.5 bg-line" />}
          <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-full border-2 border-control text-sm font-bold">{i + 1}</span>
          <div className="min-w-0">
            <p className="text-base font-semibold leading-8">{t(`welcome.tour.${k}.title`)}</p>
            <p className="max-w-[60ch] text-sm text-mute">{t(`welcome.tour.${k}.hint`)}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
