import { getOrgEvents, sharedWaker } from "../../../lib/server/system";
import { routeDeps } from "../../../lib/server/admin";

// D-943: the org's task changes as Server-Sent Events; the stream ends before Vercel's limit and EventSource reopens it
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;
export const GET = (req: Request) => getOrgEvents(req, routeDeps(), sharedWaker());
