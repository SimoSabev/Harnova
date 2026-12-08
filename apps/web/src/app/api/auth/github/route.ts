import { social } from "../../../../lib/server/auth-routes";

// D-920: "Continue with GitHub"; kept for old pages, the form now posts to /api/auth/social/github (D-1049).
export const dynamic = "force-dynamic";
export const POST = (req: Request) => social(req, "github");
