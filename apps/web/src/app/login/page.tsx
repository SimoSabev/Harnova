import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { btn, card, input } from "../../components/ui";
import { rich } from "../../i18n/rich";
import { getT } from "../../i18n/server";
import type { Key } from "../../i18n/t";
import { HARNESS, pageName } from "../../lib/brand";
import { authMode, currentUser } from "../../lib/server/auth";
import { canonicalLogin, onlineConfig, type Social } from "../../lib/server/online/config";
import { onlineMethods } from "../../lib/server/online/wiring";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: pageName((await getT())("login.title")) };
}

const SOCIAL_LABEL: Record<Social, Key> = { github: "login.github", google: "login.google", gitlab: "login.gitlab" };
const ERR: Record<string, Key> = { bad: "login.err.bad", no_org: "login.err.no_org", origin: "login.err.origin", off: "login.err.off", short: "login.err.short", signup: "login.err.signup", fields: "login.err.fields", slow: "login.err.slow" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ e?: string; mode?: string }> }) {
  const sp = await searchParams;
  const e = sp.e;
  const t = await getT();
  const mode = authMode();
  // D-368: `pnpm local` has no login; from this computer the user is already in, from anywhere else never
  if (mode === "local" && (await currentUser())) redirect("/");
  // D-920: the online web — sign in, or create a profile (?mode=signup); GitHub, Google, GitLab when their OAuth app is set (D-1049)
  if (mode === "online" && (await currentUser())) redirect("/");
  // D-1050: another address of this deploy (a Vercel deployment URL) → the configured one, where sign-in works
  const cfg = mode === "online" ? onlineConfig() : null;
  const elsewhere = cfg ? canonicalLogin((await headers()).get("host"), cfg.baseURL, sp.mode === "signup" ? "?mode=signup" : "") : null;
  if (elsewhere) redirect(elsewhere);
  const signup = mode === "online" && sp.mode === "signup";
  const social = mode === "online" ? onlineMethods().social : [];
  const local = <code className="font-mono">pnpm local</code>;
  return (
    <main id="main" className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <span aria-hidden="true" className="hex inline-block h-10 w-12 bg-accent" />
          <h1 className="font-display mt-4 text-2xl font-semibold tracking-tight">{HARNESS ? t("login.titleNamed", { name: HARNESS }) : t("login.title")}</h1>
          <p className="mt-1 text-sm text-mute">{t("login.tagline")}</p>
        </div>
        {mode === "local" ? (
          <p className={`${card} p-5 text-sm`} role="alert">{rich(t("login.localOnly"), { url: <code className="font-mono">http://localhost:3000</code> })}</p>
        ) : mode === "none" ? (
          <p className={`${card} p-5 text-sm`}>{rich(t("login.notSetUp"), { cmd: local })}</p>
        ) : signup ? (
          <form className={`${card} space-y-4 p-6`} action="/api/auth/signup" method="post">
            <h2 className="text-base font-semibold">{t("login.signup.title")}</h2>
            {e && <p className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad" role="alert">{t(ERR[e] ?? "login.err.generic")}</p>}
            <label className="block">
              <span className="text-sm font-medium">{t("login.name")}</span>
              <input className={`${input} mt-1.5`} name="name" type="text" autoComplete="name" maxLength={100} required />
            </label>
            <label className="block">
              <span className="text-sm font-medium">{t("login.email")}</span>
              <input className={`${input} mt-1.5`} name="email" type="email" autoComplete="email" required />
            </label>
            <label className="block">
              <span className="text-sm font-medium">{t("login.password")}</span>
              <input className={`${input} mt-1.5`} name="password" type="password" autoComplete="new-password" minLength={12} maxLength={200} aria-describedby="pw-hint" required />
              <span id="pw-hint" className="mt-1 block text-xs text-mute">{t("login.passwordHint")}</span>
            </label>
            <button className={`${btn.primary} w-full`} type="submit">{t("login.signup.submit")}</button>
            <p className="text-center text-sm"><a className="text-accent underline-offset-2 hover:underline" href="/login">{t("login.toSignin")}</a></p>
          </form>
        ) : (
          <form className={`${card} space-y-4 p-6`} action="/api/auth/login" method="post">
            {e && <p className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad" role="alert">{t(ERR[e] ?? "login.err.generic")}</p>}
            <label className="block">
              <span className="text-sm font-medium">{t("login.email")}</span>
              <input className={`${input} mt-1.5`} name="email" type="email" autoComplete="username" required />
            </label>
            <label className="block">
              <span className="text-sm font-medium">{t("login.password")}</span>
              <input className={`${input} mt-1.5`} name="password" type="password" autoComplete="current-password" required />
            </label>
            <button className={`${btn.primary} w-full`} type="submit">{t("login.submit")}</button>
            {mode === "dev" && <p className="text-center text-xs text-mute">{rich(t("login.devHint"), { cmd: local })}</p>}
            {mode === "online" && <p className="text-center text-sm"><a className="text-accent underline-offset-2 hover:underline" href="/login?mode=signup">{t("login.toSignup")}</a></p>}
          </form>
        )}
        {social.length > 0 && (
          <div className="mt-4 space-y-2">
            <p className="mb-3 text-center text-xs text-mute">{t("login.or")}</p>
            {social.map((p) => (
              <form key={p} action={`/api/auth/social/${p}`} method="post">
                <button className={`${btn.secondary} w-full`} type="submit">{t(SOCIAL_LABEL[p])}</button>
              </form>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
