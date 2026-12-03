"use client";

import { useId, useState } from "react";
import { useT } from "../i18n/client";
import { ModelText } from "./artifacts";

/**
 * D-902: paste a model's whole reply (its words with ```harnova-visual blocks) and see it drawn as the thread draws
 * it — to try a real answer without a conversation. Nothing is sent or stored; every block is checked (zod) first.
 */
export function VisualTry({ initial = "" }: { initial?: string }) {
  const t = useT();
  const [src, setSrc] = useState(initial);
  const id = useId();
  return (
    <div className="space-y-3">
      <label htmlFor={id} className="block text-xs font-medium text-mute">{t("visuals.try")}</label>
      <textarea id={id} value={src} onChange={(e) => setSrc(e.target.value)} rows={5} spellCheck={false} placeholder={t("visuals.tryHint")} className="w-full rounded-lg border border-line bg-panel px-3 py-2 font-mono text-xs text-ink" />
      {src.trim() !== "" && <ModelText src={src} t={t} className="text-[15px]" />}
    </div>
  );
}
