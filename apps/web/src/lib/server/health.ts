import type { Db } from "./sql";

// D-946: the web's two probes. /api/healthz: the process answers (no database). /api/readyz: the database answers within
// 2 s — what a load balancer, Docker's healthcheck and the uptime monitor ask. Neither says more than ok / why.
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export const getHealthz = (): Response => reply(200, { ok: true });

export async function getReadyz(db: Pick<Db, "query">, timeoutMs = 2000): Promise<Response> {
  try {
    await Promise.race([db.query("select 1"), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), timeoutMs).unref?.())]);
    return reply(200, { ok: true });
  } catch {
    return reply(503, { ok: false, why: "db" });
  }
}
