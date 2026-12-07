import { getRunners, postRunnerToken } from "../../../lib/server/api";
import { routeDeps } from "../../../lib/server/admin";

// D-1027: the team's connected computers; POST makes a one-time registration token (shown once)
export const dynamic = "force-dynamic";
export const GET = (req: Request) => getRunners(req, routeDeps());
export const POST = (req: Request) => postRunnerToken(req, routeDeps());
