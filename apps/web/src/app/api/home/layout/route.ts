import { deleteHomeLayout, putHomeLayout } from "../../../../lib/server/api";
import { routeDeps } from "../../../../lib/server/admin";

export const dynamic = "force-dynamic";
export const PUT = (req: Request) => putHomeLayout(req, routeDeps());
export const DELETE = (req: Request) => deleteHomeLayout(req, routeDeps());
