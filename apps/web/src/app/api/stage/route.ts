import { getStagePick } from "../../../lib/server/api";
import { routeDeps } from "../../../lib/server/admin";

export const dynamic = "force-dynamic";
// D-814: the stage panel fills itself (the newest ready live task, the newest VERIFIED one, the task in words)
export const GET = async (req: Request) => getStagePick(req, routeDeps());
