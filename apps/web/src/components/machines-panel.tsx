"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useT } from "../i18n/client";
import type { Key } from "../i18n/t";
import { errorText, postJson } from "../lib/client/api";
import { MACHINE_NAME_PATTERN } from "../lib/runners";
import { btn, card, input, label } from "./ui";

// D-1027: the connected computers of the team, a one-time token for a new one (shown once) and revoking one.
export interface MachineRow { id: string; name: string; live: boolean; seen: string; runs: string[] }
const ERR: Record<string, Key> = { not_allowed: "machines.err.not_allowed", bad_name: "machines.err.bad_name" };
const NAME = new RegExp(`^(?:${MACHINE_NAME_PATTERN})$`, "v");

export function MachinesPanel({ rows, canEdit }: { rows: MachineRow[]; canEdit: boolean }) {
  const t = useT();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const fail = (r: { status: number; body: Record<string, unknown> }) => setErr(errorText(t, r, ERR));
  const revoke = async (id: string, n: string) => {
    if (!window.confirm(t("machines.revokeConfirm", { name: n }))) return;
    const r = await postJson(`/api/runners/${id}/revoke`, {});
    if (r.status !== 200) return fail(r);
    router.refresh();
  };
  return (
    <div className="grid max-w-3xl gap-4">
      {err ? <p role="alert" className={`${card} border-bad p-4 text-sm text-bad`}>{err}</p> : null}
      <section aria-labelledby="mc-list" className={`${card} p-5`}>
        <h2 id="mc-list" className="font-display text-base font-semibold">{t("hub.machines.title")}</h2>
        {rows.length === 0 ? <p className="mt-2 text-sm text-mute">{t("machines.empty")}</p> : (
          <ul className="mt-3 divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <span aria-hidden="true" className={`inline-block size-2 rounded-full ${r.live ? "bg-ok" : "bg-faint"}`} />
                    {r.name} <span className="font-normal text-mute">· {t(r.live ? "machines.online" : "machines.offline")} · {r.seen}</span>
                  </p>
                  <p className="mt-1 text-sm text-mute">{r.runs.length > 0 ? t("machines.runs", { list: r.runs.join(", ") }) : t("machines.runsNone")}</p>
                </div>
                {canEdit ? <button type="button" className={btn.danger} onClick={() => void revoke(r.id, r.name)}>{t("machines.revoke")}</button> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      {canEdit ? (
        <section aria-labelledby="mc-new" className={`${card} p-5`}>
          <h2 id="mc-new" className="font-display text-base font-semibold">{t("machines.new")}</h2>
          <div className="mt-3"><ConnectComputer suggested="" machines={rows} /></div>
        </section>
      ) : null}
    </div>
  );
}

/** A computer name that fits MACHINE_NAME_PATTERN, from the profile's name (the person can change it). */
export const machineName = (from: string): string => from.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "my-computer";

/**
 * D-1027, D-1051: make a one-time token and show the one command that connects a computer; after that, watch for the
 * computer to come online (the page refreshes every few seconds until one does). Used in Settings and in the first run.
 */
export function ConnectComputer({ suggested, machines }: { suggested: string; machines: MachineRow[] }) {
  const t = useT();
  const router = useRouter();
  const [name, setName] = useState(suggested ? `${machineName(suggested)}-mac` : "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [made, setMade] = useState<{ cmd: string; name: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const live = made ? machines.find((m) => m.name === made.name && m.live) : undefined;
  useEffect(() => {
    if (!made || live) return;
    const id = window.setInterval(() => router.refresh(), 4000);
    return () => window.clearInterval(id);
  }, [made, live, router]);
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const r = await postJson("/api/runners", { name });
    setBusy(false);
    if (r.status !== 201 || typeof r.body.token !== "string") return setErr(errorText(t, r, ERR));
    setMade({ cmd: `pnpm mandat runner connect --url ${window.location.origin} --token ${r.body.token} --name ${name}`, name });
    setCopied(false);
  };
  return (
    <div>
      <form onSubmit={(e) => void create(e)} className="flex flex-wrap items-end gap-3">
        <label className="block min-w-60 flex-1">
          <span className={label}>{t("machines.name")}</span>
          <input className={`${input} mt-1.5`} value={name} onChange={(e) => setName(e.target.value)} pattern={MACHINE_NAME_PATTERN} maxLength={40} required autoComplete="off" />
        </label>
        <button type="submit" className={btn.primary} disabled={busy || !NAME.test(name)}>{busy ? t("machines.creating") : t("machines.create")}</button>
      </form>
      {err ? <p role="alert" className="mt-3 text-sm text-bad">{err}</p> : null}
      {made ? (
        <div className="mt-4" role="status">
          <p className="text-sm">{t("machines.once")}</p>
          <code className="mt-2 block break-all rounded-md border border-line bg-canvas px-3 py-2 font-mono text-xs" data-testid="runner-connect">{made.cmd}</code>
          <button type="button" className={`${btn.secondary} mt-2`} onClick={() => void navigator.clipboard.writeText(made.cmd).then(() => setCopied(true))}>{copied ? t("machines.copied") : t("machines.copy")}</button>
          <p className="mt-3 flex items-center gap-2 text-sm">
            <span aria-hidden="true" className={`inline-block size-2 rounded-full ${live ? "bg-ok" : "animate-pulse bg-warn"}`} />
            {live ? t("machines.connected", { name: made.name, list: live.runs.join(", ") || t("machines.runsNone") }) : t("machines.waiting", { name: made.name })}
          </p>
        </div>
      ) : null}
    </div>
  );
}
