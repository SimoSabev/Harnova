import { github } from "../../../../lib/server/auth-routes";

// D-920: "Continue with GitHub" — only when the OAuth app is set.
export const dynamic = "force-dynamic";
export const POST = (req: Request) => github(req);
