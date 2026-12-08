import { db } from "../../../../lib/server/db";
import { onlineRunner } from "../../../../lib/server/online/runner";

// D-1052: the runner protocol of connected computers (register, token, heartbeat, the outbox, the runs of tasks).
export const dynamic = "force-dynamic";
let handler: ((req: Request) => Promise<Response>) | null = null; // one per process: the rate limits live in it
const handle = (req: Request) => (handler ??= onlineRunner(process.env, db()))(req);
export { handle as GET, handle as POST };
