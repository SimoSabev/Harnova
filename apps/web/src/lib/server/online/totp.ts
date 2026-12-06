import { randomBytes } from "node:crypto";
import { z } from "zod";
import { checkOrigin, secureRequest, seeOther } from "../guard";
import { asService } from "../sql";
import type { Db } from "../sql";
import { base32Encode, verifyTotp } from "../totp";

// D-924: the online profile's code app (TOTP, RFC 6238 — SHA-1, 6 digits, 30 s; the same check as the demo login,
// totp.ts / devSecondFactor). Approvals that need a second factor (project brief, profile, harness, risky changes)
// read private.dev_totp; online it is filled here by the person, not by an operator. The secret is shown once, kept
// only after a right code from the app, and replaced only with a right code from the old one.
export const TotpBody = z.object({
  secret: z.string().regex(/^[A-Z2-7]{32}$/),
  code: z.string().regex(/^\d{6}$/),
  current: z.string().regex(/^\d{6}$/).optional(),
}).strict();

export function newTotp(email: string): { secret: string; uri: string } {
  const secret = base32Encode(randomBytes(20));
  return { secret, uri: `otpauth://totp/Harnova:${encodeURIComponent(email)}?secret=${secret}&issuer=Harnova&algorithm=SHA1&digits=6&period=30` };
}

const stored = async (db: Db, uid: string): Promise<string | null> =>
  (await asService(db, (sql) => sql.query<{ s: string | null }>("select private.dev_totp_secret($1::uuid) as s", [uid]))).rows[0]?.s ?? null;

export async function hasTotp(db: Db, uid: string): Promise<boolean> {
  return (await stored(db, uid)) !== null;
}

export async function confirmTotp(db: Db, uid: string, body: unknown, now: () => number = Date.now): Promise<"ok" | "bad_secret" | "bad_code" | "current_required"> {
  const b = TotpBody.safeParse(body);
  if (!b.success) return "bad_secret";
  const old = await stored(db, uid);
  if (old !== null && !(b.data.current && verifyTotp(old, b.data.current, now()))) return "current_required";
  if (!verifyTotp(b.data.secret, b.data.code, now())) return "bad_code";
  await asService(db, (sql) => sql.query("select private.online_set_totp($1::uuid, $2)", [uid, b.data.secret]));
  return "ok";
}

/** the key shown on /settings/security, kept after a wrong code so the person need not add it to the app again */
export const TOTP_PENDING = "harnova.totp_pending";
const SECRET = /^[A-Z2-7]{32}$/;
export const pendingSecret = (v: string | undefined): string | null => (v && SECRET.test(v) ? v : null);

export interface TotpFormDeps {
  db: Db;
  /** the signed-in profile, or null */
  uid: () => Promise<string | null>;
  now?: () => number;
  /** MANDAT_WEB_ORIGIN; undefined = the request's own host */
  origin?: string | undefined;
}

// POST /api/auth/totp (the form on /settings/security): same-origin only (like the sign-in form), the profile from its
// session, never from the form; an empty "current" field counts as none.
export async function postTotpForm(req: Request, d: TotpFormDeps): Promise<Response> {
  const back = (path: string) => seeOther(path);
  if (!checkOrigin(req, d.origin)) return back("/settings/security?e=origin");
  const uid = await d.uid();
  if (!uid) return back("/login");
  const f = await req.formData().catch(() => null);
  const field = (k: string) => {
    const v = f?.get(k);
    return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
  };
  const current = field("current");
  const secret = field("secret") ?? "";
  const r = await confirmTotp(d.db, uid, { secret, code: field("code") ?? "", ...(current ? { current } : {}) }, d.now);
  const res = back(r === "ok" ? "/settings/security?ok=1" : `/settings/security?e=${r}`);
  const keep = r === "bad_code" || r === "current_required" ? pendingSecret(secret) : null;
  const secure = secureRequest(req, d.origin) ? "; Secure" : "";
  res.headers.append("set-cookie", `${TOTP_PENDING}=${keep ?? ""}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${keep ? 600 : 0}${secure}`);
  return res;
}
