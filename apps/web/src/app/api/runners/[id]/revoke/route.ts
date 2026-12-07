import { postRunnerRevoke } from "../../../../../lib/server/api";
import { routeDeps } from "../../../../../lib/server/admin";

// D-1027: revoke a connected computer (its next request is refused; its run goes back to the queue)
export const dynamic = "force-dynamic";
export const POST = async (req: Request, ctx: { params: Promise<{ id: string }> }) => postRunnerRevoke(req, routeDeps(), decodeURIComponent((await ctx.params).id));
