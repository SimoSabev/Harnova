import { z } from "zod";
import { seeOther } from "../guard";
import { MIN_PASSWORD, type OnlineAuth } from "./auth";
import { SOCIAL, isSocial } from "./config";

// D-920: the sign-in page's plain HTML forms (they work without JavaScript) → Better Auth's server API. Every answer is
// a 303 redirect: to "/" with Better Auth's session cookie on success, back to /login with a reason code otherwise.
// The reason never says whether an email exists (a wrong email and a wrong password read the same).
const SignIn = z.object({ email: z.string().trim().email().max(320), password: z.string().min(1).max(200) });
const SignUp = z.object({ name: z.string().trim().min(1).max(100), email: z.string().trim().email().max(320), password: z.string().min(MIN_PASSWORD).max(200) });

const redirect = (_req: Request, path: string, from?: Response): Response => seeOther(path, from);

const field = (f: FormData | null, k: string) => String(f?.get(k) ?? "");

export async function signInOnline(auth: OnlineAuth, req: Request, o?: { email: string; password: string }): Promise<Response> {
  const form = o ? null : await req.formData().catch(() => null);
  const v = SignIn.safeParse(o ?? { email: field(form, "email"), password: field(form, "password") });
  if (!v.success) return redirect(req, "/login?e=bad");
  const res = await auth.api.signInEmail({ body: v.data, headers: req.headers, asResponse: true }).catch(() => null);
  return res?.ok ? redirect(req, "/", res) : redirect(req, res?.status === 429 ? "/login?e=slow" : "/login?e=bad");
}

export async function signUpOnline(auth: OnlineAuth, req: Request): Promise<Response> {
  const form = await req.formData().catch(() => null);
  const v = SignUp.safeParse({ name: field(form, "name"), email: field(form, "email"), password: field(form, "password") });
  if (!v.success) return redirect(req, `/login?mode=signup&e=${v.error.issues.some((i) => i.path[0] === "password") ? "short" : "fields"}`);
  const res = await auth.api.signUpEmail({ body: v.data, headers: req.headers, asResponse: true }).catch(() => null);
  if (res?.ok) return redirect(req, "/", res);
  // 422 = the email is taken; say only that sign-up did not go through (no list of who has a profile)
  return redirect(req, `/login?mode=signup&e=${res?.status === 429 ? "slow" : "signup"}`);
}

/** D-1049: "Continue with GitHub / Google / GitLab" — a 303 to that provider's own sign-in page, or back when it is off. */
export async function socialOnline(auth: OnlineAuth, req: Request, provider: string): Promise<Response> {
  if (!isSocial(provider)) return redirect(req, "/login?e=off");
  const res = await auth.api.signInSocial({ body: { provider, callbackURL: "/" }, headers: req.headers, asResponse: true }).catch(() => null);
  const url = res?.ok ? ((await res.json().catch(() => null)) as { url?: unknown } | null)?.url : null;
  if (typeof url !== "string" || !url.startsWith(`${SOCIAL[provider].origin}/`)) return redirect(req, "/login?e=off");
  const headers = new Headers({ location: url });
  for (const c of res?.headers.getSetCookie() ?? []) headers.append("set-cookie", c);
  return new Response(null, { status: 303, headers });
}

export async function signOutOnline(auth: OnlineAuth, req: Request): Promise<Response> {
  const res = await auth.api.signOut({ headers: req.headers, asResponse: true }).catch(() => null);
  return redirect(req, "/login", res ?? undefined);
}
