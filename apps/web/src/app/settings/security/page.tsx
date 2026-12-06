import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { SettingsFrame } from "../../../components/settings-frame";
import { btn, card, input, label } from "../../../components/ui";
import { getT } from "../../../i18n/server";
import type { Key } from "../../../i18n/t";
import { pageName } from "../../../lib/brand";
import { authMode } from "../../../lib/server/auth";
import { db } from "../../../lib/server/db";
import { sessionEmail } from "../../../lib/server/online/auth";
import { TOTP_PENDING, hasTotp, newTotp, pendingSecret } from "../../../lib/server/online/totp";
import { onlineSide } from "../../../lib/server/online/wiring";
import { pageCtx } from "../../../lib/server/page";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: pageName((await getT())("security.title")) };
}

const ERR = new Set(["bad_code", "current_required", "bad_secret", "origin"]);

// D-924: Settings → Code for approvals (online only). A new key is made on every visit and kept only after a right code.
export default async function SecurityPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  if (authMode() !== "online") notFound();
  const c = await pageCtx();
  const t = await getT();
  const sp = await searchParams;
  const d = db();
  const on = await hasTotp(d, c.uid);
  const side = onlineSide();
  const email = (side ? await sessionEmail(side.auth, await headers()) : null) ?? "harnova";
  // after a wrong code the same key again (already in the person's app), else a new one
  const kept = sp.e ? pendingSecret((await cookies()).get(TOTP_PENDING)?.value) : null;
  const made = newTotp(email);
  const fresh = kept ? { secret: kept, uri: made.uri.replace(made.secret, kept) } : made;
  const err = sp.e && ERR.has(sp.e) ? (`security.err.${sp.e}` as Key) : null;
  return (
    <SettingsFrame current="security" title={t("security.title")} intro={t("security.hint")} waiting={c.waiting}>
      <div className="grid max-w-2xl gap-4">
        {sp.ok === "1" ? <p role="status" className={`${card} p-4 text-sm`}>{t("security.ok")}</p> : null}
        {err ? <p role="alert" className={`${card} border-bad p-4 text-sm`}>{t(err)}</p> : null}
        <p className={`${card} p-4 text-sm`}>{on ? t("security.on") : t("security.off")}</p>
        <details open={!on || err !== null} className={`${card} p-5`}>
        <summary className="cursor-pointer text-sm font-semibold">{on ? t("security.replace") : t("security.title")}</summary>
        <form method="post" action="/api/auth/totp" className="mt-4 grid gap-4">
          <p className="text-sm">{t("security.step1")}</p>
          <div>
            <span className={label}>{t("security.secret")}</span>
            <code className="mt-1 block break-all rounded-md border border-line bg-canvas px-3 py-2 font-mono text-sm" data-testid="totp-secret">{fresh.secret}</code>
          </div>
          <div>
            <span className={label}>{t("security.uri")}</span>
            <code className="mt-1 block break-all rounded-md border border-line bg-canvas px-3 py-2 font-mono text-xs">{fresh.uri}</code>
          </div>
          <input type="hidden" name="secret" value={fresh.secret} />
          <p className="text-sm">{t("security.step2")}</p>
          <label className="block">
            <span className={label}>{t("security.code")}</span>
            <input className={`${input} mt-1.5`} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
          </label>
          {on ? (
            <label className="block">
              <span className={label}>{t("security.current")}</span>
              <input className={`${input} mt-1.5`} name="current" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} aria-describedby="current-hint" required />
              <span id="current-hint" className="mt-1 block text-xs text-mute">{t("security.currentHint")}</span>
            </label>
          ) : null}
          <button className={`${btn.primary} justify-self-start`} type="submit">{t("security.save")}</button>
        </form>
        </details>
      </div>
    </SettingsFrame>
  );
}
