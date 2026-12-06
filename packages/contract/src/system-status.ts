import { z } from "zod";

// D-944: what public.system_status returns (supabase/migrations/20261207000939_workers.sql) and the web's System page
// shows: counts only, no tenant data. A worker is online while it beat within 45 s (D-939).
export const SystemStatus = z.object({
  now: z.string(),
  workers_online: z.coerce.number().int().min(0),
  workers_draining: z.coerce.number().int().min(0),
  capacity: z.coerce.number().int().min(0),
  running: z.coerce.number().int().min(0),
  proxy_ok: z.coerce.number().int().min(0),
  proxy_bad: z.coerce.number().int().min(0),
  last_beat_at: z.string().nullable(),
  queued: z.coerce.number().int().min(0),
  queued_org: z.coerce.number().int().min(0),
  oldest_queued_org_s: z.coerce.number().int().min(0),
  stranded_org: z.coerce.number().int().min(0),
});
export type SystemStatus = z.infer<typeof SystemStatus>;

export type SystemHealth = "ok" | "degraded" | "no_worker";

/** D-944: one word for the bar: no live worker → no_worker; a stranded task or a proxy a worker cannot reach → degraded. */
export function systemHealth(s: SystemStatus): SystemHealth {
  if (s.workers_online === 0) return "no_worker";
  if (s.stranded_org > 0 || s.proxy_bad > 0) return "degraded";
  return "ok";
}
