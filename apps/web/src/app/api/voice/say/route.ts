import { postVoiceSay } from "../../../../lib/server/api";
import { routeDeps } from "../../../../lib/server/admin";

export const dynamic = "force-dynamic";
// D-821: a line in Nova's own voice (the stage's lines, the variants of the name) — mp3 as base64, never the key
export const POST = async (req: Request) => postVoiceSay(req, routeDeps());
