import { getRepos, postProject } from "../../../lib/server/api";
import { routeDeps } from "../../../lib/server/admin";

export const dynamic = "force-dynamic";
export const POST = (req: Request) => postProject(req, routeDeps());
// D-818: the projects for the voice (list_projects): id, name and whether the brief is approved
export const GET = (req: Request) => getRepos(req, routeDeps());
