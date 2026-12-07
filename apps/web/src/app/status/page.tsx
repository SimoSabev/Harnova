import type { Metadata } from "next";
import { AutoRefresh } from "../../components/auto-refresh";
import { Live } from "../../components/live";
import { Shell } from "../../components/shell";
import { card } from "../../components/ui";
import { getT } from "../../i18n/server";
import type { Key } from "../../i18n/t";
import { db } from "../../lib/server/db";
import { pageCtx } from "../../lib/server/page";
import { ago as agoText } from "../../lib/status";
import { readSystem } from "../../lib/server/system";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("system.status_title") };
}

const TONE = { ok: "bg-ok", degraded: "bg-warn", no_worker: "bg-bad" } as const;

// D-944: the System page — the workers (online, stopping, busy slots, last heartbeat), the queue (the person's org and
// all), the model proxy as the workers last saw it, whether the database answers, and the team's connected computers
// (D-1027). Counts only; it refreshes itself.
export default async function StatusPage() {
  const c = await pageCtx();
  const t = await getT();
  const s = await readSystem({ db: db() }, c.uid, c.org).catch(() => null);
  const ago = s?.status.last_beat_at ? Math.max(0, Math.round((Date.parse(s.status.now) - Date.parse(s.status.last_beat_at)) / 1000)) : null;
  const box = (id: string, title: Key, lines: (string | null)[]) => (
    <section aria-labelledby={id} className={`${card} p-5`}>
      <h2 id={id} className="font-display text-base font-semibold">{t(title)}</h2>
      <ul className="mt-2 space-y-1 text-sm text-mute">{lines.filter((l): l is string => l !== null).map((l) => <li key={l}>{l}</li>)}</ul>
    </section>
  );
  return (
    <Shell current="settings" waiting={c.waiting}>
      <h1 className="font-display text-2xl font-semibold">{t("system.status_title")}</h1>
      <p className="mt-1 text-sm text-mute">{t("system.lead")}</p>
      {s ? (
        <>
          <p className="mt-4 flex items-center gap-2 text-base" role="status">
            <span aria-hidden="true" className={`inline-block size-2.5 rounded-full ${TONE[s.health]}`} />
            {t(`system.health.${s.health}`)}
          </p>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {box("st-workers", "system.workers", [
              t("system.workers.value", { online: s.status.workers_online, draining: s.status.workers_draining }),
              t("system.workers.slots", { running: s.status.running, capacity: s.status.capacity }),
              ago === null ? t("system.workers.never") : t("system.workers.last", { ago }),
            ])}
            {box("st-queue", "system.queue", [
              t("system.queue.yours", { n: s.status.queued_org }),
              t("system.queue.all", { n: s.status.queued }),
              s.status.queued_org > 0 ? t("system.queue.oldest", { s: s.status.oldest_queued_org_s }) : null,
              s.status.stranded_org > 0 ? t("system.queue.stranded", { n: s.status.stranded_org }) : null,
            ])}
            {box("st-proxy", "system.proxy", [s.status.proxy_ok + s.status.proxy_bad === 0 ? t("system.proxy.unknown") : t("system.proxy.value", { ok: s.status.proxy_ok, bad: s.status.proxy_bad })])}
            {box("st-db", "system.db", [t("system.db.ok")])}
            {box("st-runners", "system.runners", s.runners.length === 0 ? [t("system.runners.none")] : s.runners.map((r) =>
              `${r.name} · ${t(r.live ? "machines.online" : "machines.offline")} · ${r.lastSeen ? t("machines.last", { when: agoText(r.lastSeen, new Date(s.status.now), t.lang) }) : t("machines.never")}`))}
          </div>
        </>
      ) : (
        <p role="alert" className={`${card} mt-6 p-5 text-sm text-bad`}>{t("system.db")}: {t("system.db.down")}</p>
      )}
      <AutoRefresh ms={10_000} />
      <Live topic={`org:${c.org}:board`} since={new Date().toISOString()} realtime={c.realtime} />
    </Shell>
  );
}
