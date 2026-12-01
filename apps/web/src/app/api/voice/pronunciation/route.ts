import { postVoicePronunciation } from "../../../../lib/server/api";
import { routeDeps } from "../../../../lib/server/admin";

export const dynamic = "force-dynamic";
// D-821: how Nova says Harnova — the current variant, or the one the owner picked by ear
export const POST = async (req: Request) => postVoicePronunciation(req, routeDeps());
