import "server-only";
import type { KeysClient } from "../keys";
import { currentUser } from "../auth";
import { db } from "../db";
import { membership } from "../queries";
import { onlineConfig } from "./config";
import { hostedLoginClis } from "@mandat/contract";
import { onlineKeys } from "./keys";

// D-921: the signed-in profile's keys, for the Route Handlers and pages of the online web (null elsewhere).
export function requestKeys(env: Record<string, string | undefined> = process.env): KeysClient | null {
  const c = onlineConfig(env);
  if (!c) return null;
  const d = db();
  return onlineKeys({
    db: d,
    kek: c.kek,
    // D-1072: the operator turns hosted subscription sign-in on (Claude only; the worker needs the same list)
    hosted: hostedLoginClis(env.MANDAT_HOSTED_SUBSCRIPTIONS),
    who: async () => {
      const uid = await currentUser();
      const m = uid ? await membership(d, uid) : null;
      return uid && m ? { uid, org: m.org_id } : null;
    },
  });
}
