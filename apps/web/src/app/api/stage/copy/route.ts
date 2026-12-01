import { postStageCopy } from "../../../../lib/server/api";
import { routeDeps } from "../../../../lib/server/admin";

export const dynamic = "force-dynamic";
// D-816: a fresh copy of the demo task (its approved spec and oracle) for one more run on stage
export const POST = async (req: Request) => postStageCopy(req, routeDeps());
