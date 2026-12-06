"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { SystemHealth, SystemStatus } from "@mandat/contract";
import { useT } from "../i18n/client";
import { barLine } from "../lib/system-bar";

// D-944: above every online page — silent while all works; otherwise one sentence and a link to System status. It asks
// /api/status every 30 s (and at once when the tab comes back); a signed-out page (401) shows nothing.
export function SystemBar() {
  const t = useT();
  const [h, setH] = useState<{ status: SystemStatus; health: SystemHealth } | null>(null);
  useEffect(() => {
    let stop = false;
    const get = async () => {
      try {
        const r = await fetch("/api/status", { credentials: "same-origin", cache: "no-store" });
        if (!stop) setH(r.ok ? ((await r.json()) as { status: SystemStatus; health: SystemHealth }) : null);
      } catch {
        // offline: keep what we had
      }
    };
    void get();
    const id = setInterval(() => void get(), 30_000);
    const vis = () => document.visibilityState === "visible" && void get();
    document.addEventListener("visibilitychange", vis);
    return () => {
      stop = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);
  const line = barLine(h);
  if (!line || !h) return null;
  const why = line.key === "system.bar.degraded"
    ? [h.status.stranded_org > 0 ? t("system.bar.stranded", { n: h.status.stranded_org }) : null, h.status.proxy_bad > 0 ? t("system.bar.proxy") : null].filter(Boolean).join("; ")
    : "";
  return (
    <div role="status" className={`flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2 text-sm ${h.health === "no_worker" ? "bg-warn/15 text-warn" : "bg-raised text-ink"}`}>
      <span>{line.key === "system.bar.degraded" ? t("system.bar.degraded", { why }) : t(line.key)}</span>
      <Link href="/status" className="underline underline-offset-2">{t("system.bar.open")}</Link>
    </div>
  );
}
