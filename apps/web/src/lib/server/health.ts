import { asService } from "./sql";
import type { Db } from "./sql";

// D-946: the web's two probes. /api/healthz: the process answers (no database). /api/readyz: the database answers within
// 2 s — what a load balancer, Docker's healthcheck and the uptime monitor ask. Neither says more than ok / why.
// D-951: /api/readyz?need=worker also needs at least one live worker — for the EXTERNAL uptime monitor, since the
// workers have no address of their own on the internet. It says only yes or no, never how many or which.
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export const getHealthz = (): Response => reply(200, { ok: true });

const within = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms).unref?.())]);

export async function getReadyz(db: Db, o: { timeoutMs?: number; needWorker?: boolean } = {}): Promise<Response> {
  const ms = o.timeoutMs ?? 2000;
  try {
    await within(db.query("select 1"), ms);
  } catch {
    return reply(503, { ok: false, why: "db" });
  }
  if (!o.needWorker) return reply(200, { ok: true });
  try {
    const n = await within(asService(db, async (sql) => (await sql.query<{ n: number }>("select coalesce((public.system_status(null)->>'workers_online')::int, 0) as n")).rows[0]?.n ?? 0), ms);
    return n > 0 ? reply(200, { ok: true }) : reply(503, { ok: false, why: "no_worker" });
  } catch {
    return reply(503, { ok: false, why: "db" });
  }
}
