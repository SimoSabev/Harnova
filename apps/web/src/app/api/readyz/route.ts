import { db } from "../../../lib/server/db";
import { getReadyz } from "../../../lib/server/health";

export const dynamic = "force-dynamic";
export const GET = () => getReadyz(db());
