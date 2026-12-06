import { getSystemStatus } from "../../../lib/server/system";
import { routeDeps } from "../../../lib/server/admin";

export const dynamic = "force-dynamic";
export const GET = (req: Request) => getSystemStatus(req, routeDeps());
