import { onlineSide } from "../../../../lib/server/online/wiring";

// D-920: Better Auth of the online web (the GitHub callback, get-session); everywhere else the path does not exist.
export const dynamic = "force-dynamic";
const handle = (req: Request): Promise<Response> | Response => {
  const s = onlineSide();
  return s ? s.auth.handler(req) : Response.json({ error: "not_found" }, { status: 404 });
};
export const GET = handle;
export const POST = handle;
