import { existsSync } from "node:fs";
import path from "node:path";

// E7в (AC-3.8): `pnpm local` restarts the proxy from the sealed keys when it is gone or came back locked.
/** keys.sealed.json exists (no KEK needed to know that). */
export function hasSealedKeys(home: string): boolean {
  return existsSync(path.join(home, "keys.sealed.json"));
}
/** true = not running, unhealthy or locked (its boot token is spent): it needs a start with the stored keys. */
export async function proxyLocked(port: number): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1500) });
    if (r.status !== 200) return true;
    const j = (await r.json()) as { locked?: unknown };
    return j.locked === true;
  } catch {
    return true;
  }
}

/**
 * D-587: a healthy proxy from an older image (the app or `pnpm local` was updated, the container kept running) is stale:
 * it must be recreated from the stored keys, or the new proxy code (Jarvis's tools, D-582…D-586) never runs.
 */
export function proxyStale(cur: { running: boolean; image: string | null }, expected: string): boolean {
  return cur.running && cur.image !== null && cur.image !== expected;
}

/**
 * D-810 (audit 30.11.2026): one heal at a time (a start can take longer than the 30 s tick, and a second one removed the
 * container the first was starting); a proxy that did not answer one check ("maybe": a Mac short on memory answers
 * slowly) is recreated only after two misses in a row, since recreating it cuts every model call in flight. A locked or
 * stale proxy ("now") is certain and is healed at once.
 */
export function healTicker(o: { needs: () => Promise<"ok" | "now" | "maybe">; heal: () => Promise<void>; misses?: number }): () => Promise<void> {
  let busy = false;
  let missed = 0;
  return async () => {
    if (busy) return;
    busy = true;
    try {
      const n = await o.needs();
      if (n === "ok") {
        missed = 0;
        return;
      }
      if (n === "maybe" && ++missed < (o.misses ?? 2)) return;
      missed = 0;
      await o.heal();
    } finally {
      busy = false;
    }
  };
}

/** D-810: the proxy's admin health as the healer reads it — fine, certainly needs a start (locked), or did not answer */
export async function proxyHealth(port: number): Promise<"ok" | "locked" | "down"> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1500) });
    if (r.status !== 200) return "down";
    const j = (await r.json()) as { locked?: unknown };
    return j.locked === true ? "locked" : "ok";
  } catch {
    return "down";
  }
}
