import { social } from "../../../../../lib/server/auth-routes";

// D-1049: "Continue with GitHub / Google / GitLab" — only the ones whose OAuth app is set.
export const dynamic = "force-dynamic";
export const POST = async (req: Request, ctx: { params: Promise<{ provider: string }> }) => social(req, (await ctx.params).provider);
