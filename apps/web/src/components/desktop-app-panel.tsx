"use client";
import { useEffect, useState } from "react";
import type { DesktopValue } from "@mandat/contract";
import { useT } from "../i18n/client";
import { desktopBridge } from "../lib/client/desktop";
import type { DesktopClient } from "../lib/client/desktop";
import { copyDiagnostic } from "../lib/client/desktop-app";
import type { CopyResult } from "../lib/client/desktop-app";
import { btn, card } from "./ui";

// D-750, D-752: Settings → Local access, the desktop app itself — the switch for update checks and "Copy diagnostic
// report". Only in the desktop window (the bridge); in a browser or the PWA this renders nothing.
const COPY_TEXT = { copied: "local.app.copied", failed: "local.app.copyFailed", no_clipboard: "local.app.noClipboard" } as const;

export function DesktopAppPanel() {
  const t = useT();
  const [b, setB] = useState<DesktopClient | null | undefined>(undefined);
  const [state, setState] = useState<DesktopValue<"updatesGet"> | null>(null);
  const [copy, setCopy] = useState<CopyResult | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const d = desktopBridge();
    setB(d);
    if (d) void d.call("updatesGet", {}).then((r) => r.ok && setState(r.value));
  }, []);
  if (!b || !state) return null;
  const toggle = async (on: boolean) => {
    const r = await b.call("updatesSet", { auto_check: on });
    if (r.ok) setState(r.value);
  };
  const copyReport = async () => {
    setBusy(true);
    setCopy(null);
    setCopy(await copyDiagnostic(b, (text) => navigator.clipboard.writeText(text)));
    setBusy(false);
  };
  return (
    <section aria-labelledby="l-app" className={`${card} mt-4 p-5`}>
      <h2 id="l-app" className="font-display text-base font-semibold">{t("local.app.title")}</h2>
      <p className="mt-1 text-xs text-mute">{t("local.app.version", { version: state.version })}</p>
      {state.supported ? (
        <label className="mt-4 flex cursor-pointer items-start gap-3">
          <input type="checkbox" checked={state.auto_check} onChange={(e) => void toggle(e.target.checked)} className="mt-1 accent-[var(--accent)]" />
          <span>
            <span className="text-sm font-medium">{t("local.app.updates")}</span>
            <span className="mt-0.5 block text-xs text-mute">{t("local.app.updatesHint")}</span>
          </span>
        </label>
      ) : (
        <p className="mt-4 text-sm text-mute">{t("local.app.updatesNone")}</p>
      )}
      <div className="mt-5 border-t border-line pt-4">
        <button type="button" className={btn.secondary} disabled={busy} onClick={() => void copyReport()}>{t("local.app.diagnostic")}</button>
        <p className="mt-2 max-w-2xl text-xs text-mute">{t("local.app.diagnosticHint")}</p>
        {copy && <p role="status" className={`mt-2 text-sm ${copy === "copied" ? "text-ok" : "text-bad"}`}>{t(COPY_TEXT[copy])}</p>}
      </div>
    </section>
  );
}
