import "server-only";
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { authMode, supabaseServer } from "./auth";
import { db } from "./db";
import { CSRF_COOKIE, checkOrigin, secureRequest, seeOther } from "./guard";
import { onlineSide } from "./online/wiring";
import { signInOnline, signOutOnline, signUpOnline, socialOnline } from "./online/routes";
import { SESSION_COOKIE, SESSION_TTL_S, devLogin, sessionSecret, signSession } from "./session";

// POST /api/auth/login (form) and /api/auth/logout. Origin check; the CSRF cookie (double submit) is set on login.
// D-920: in the online web the same forms go to Better Auth (online/routes.ts) and sign-up and GitHub, Google, GitLab are added (D-1049).
const back = (_req: Request, path: string) => seeOther(path);

async function setCsrf(req: Request): Promise<void> {
  const secure = secureRequest(req);
  (await cookies()).set(CSRF_COOKIE, randomBytes(32).toString("base64url"), { httpOnly: false, sameSite: "strict", secure, path: "/", maxAge: SESSION_TTL_S });
}

export async function signup(req: Request): Promise<Response> {
  const side = onlineSide();
  if (!checkOrigin(req)) return back(req, "/login?mode=signup&e=origin");
  if (!side) return back(req, "/login?e=off");
  const res = await signUpOnline(side.auth, req);
  if (res.headers.get("location")?.includes("/login")) return res;
  await setCsrf(req);
  return res;
}

export async function social(req: Request, provider: string): Promise<Response> {
  const side = onlineSide();
  if (!checkOrigin(req) || !side) return back(req, "/login?e=off");
  await setCsrf(req);
  return socialOnline(side.auth, req, provider);
}

export async function login(req: Request): Promise<Response> {
  if (!checkOrigin(req)) return back(req, "/login?e=origin");
  const form = await req.formData().catch(() => null);
  const email = String(form?.get("email") ?? "").trim();
  const password = String(form?.get("password") ?? "");
  const mode = authMode();
  const jar = await cookies();
  const secure = secureRequest(req);
  if (mode === "online") {
    const side = onlineSide();
    if (!side) return back(req, "/login?e=off");
    const res = await signInOnline(side.auth, req, { email, password });
    if (!res.headers.get("location")?.includes("/login")) await setCsrf(req);
    return res;
  }
  if (mode === "dev") {
    const uid = await devLogin(db(), email, password);
    if (!uid) return back(req, "/login?e=bad");
    jar.set(SESSION_COOKIE, signSession(uid, sessionSecret()), { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: SESSION_TTL_S });
  } else if (mode === "supabase") {
    const { error } = await (await supabaseServer()).auth.signInWithPassword({ email, password });
    if (error) return back(req, "/login?e=bad");
  } else return back(req, "/login?e=off");
  jar.set(CSRF_COOKIE, randomBytes(32).toString("base64url"), { httpOnly: false, sameSite: "strict", secure, path: "/", maxAge: SESSION_TTL_S });
  return back(req, "/");
}

export async function logout(req: Request): Promise<Response> {
  if (!checkOrigin(req) || authMode() === "local") return back(req, "/");
  const jar = await cookies();
  const side = authMode() === "online" ? onlineSide() : null;
  if (side) {
    jar.delete(CSRF_COOKIE);
    return signOutOnline(side.auth, req);
  }
  if (authMode() === "supabase") await (await supabaseServer()).auth.signOut();
  jar.delete(SESSION_COOKIE);
  jar.delete(CSRF_COOKIE);
  return back(req, "/login");
}
