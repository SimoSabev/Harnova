import { getTaskList } from "../../../../lib/server/api";
import { routeDeps } from "../../../../lib/server/admin";

// D-883: the task list's search over the whole list
export const dynamic = "force-dynamic";
export const GET = (req: Request) => getTaskList(req, routeDeps());
