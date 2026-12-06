import { authMode, currentUser } from "../../../../lib/server/auth";
import { db } from "../../../../lib/server/db";
import { postTotpForm } from "../../../../lib/server/online/totp";

// D-924: the online profile's code app (the form on /settings/security). Only in the online web.
export const dynamic = "force-dynamic";
export async function POST(req: Request): Promise<Response> {
  if (authMode() !== "online") return new Response(null, { status: 404 });
  return postTotpForm(req, { db: db(), uid: currentUser, origin: process.env.MANDAT_WEB_ORIGIN });
}
