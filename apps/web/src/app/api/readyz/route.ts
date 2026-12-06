import { db } from "../../../lib/server/db";
import { getReadyz } from "../../../lib/server/health";

export const dynamic = "force-dynamic";
export const GET = (req: Request) => getReadyz(db(), { needWorker: new URL(req.url).searchParams.get("need") === "worker" });
