import { getRepos, postProject } from "../../../lib/server/api";
import { routeDeps } from "../../../lib/server/admin";

export const dynamic = "force-dynamic";
// D-921: online, "Add project" waits up to 50 s for the worker's clone (Vercel ends a function at its maxDuration)
export const maxDuration = 60;
export const POST = (req: Request) => postProject(req, routeDeps());
// D-818: the projects for the voice (list_projects): id, name and whether the brief is approved
export const GET = (req: Request) => getRepos(req, routeDeps());
