import { z } from "zod";
import { AccountName, LoginFailure } from "./local-control.js";
import { SUBSCRIPTIONS, isSubscriptionLoginHost } from "./subscriptions.js";

// D-1070: a subscription signed in on Harnova online itself, without a computer of the person's. The person signs in to
// the unmodified CLI through the vendor's own flow, in a container on the hosted worker; the login stays in a profile
// volume of that worker that only the agent container of that team's tasks mounts (D-295). The harness never reads it.
// Allowed only where the vendor's terms say a platform may host its CLI for a person's own plan:
//  - Anthropic (https://code.claude.com/docs/en/legal-and-compliance, read 8.12.2026): "Nor does it prevent an end user
//    from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform
//    hosts Claude Code" — under the Commercial Terms, the binary unmodified, each person on their own plan.
//  - OpenAI: no. Credentials may not be shared and a ChatGPT login in a third-party app is partner-only ("Sign in with
//    ChatGPT"); ChatGPT stays on a connected computer (D-1021). The others: no hosted sign-in either (D-1071).

export const HOSTED_LOGIN_CLIS = ["claude"] as const;
export const HostedLoginCli = z.enum(HOSTED_LOGIN_CLIS);
export type HostedLoginCli = z.infer<typeof HostedLoginCli>;

/** MANDAT_HOSTED_SUBSCRIPTIONS (web and worker): a comma list of CLIs the operator turned on; others are dropped. */
export function hostedLoginClis(raw: string | undefined): HostedLoginCli[] {
  const out = new Set<HostedLoginCli>();
  for (const part of (raw ?? "").split(",")) {
    const c = HostedLoginCli.safeParse(part.trim());
    if (c.success) out.add(c.data);
  }
  return [...out];
}

const UUID = z.string().uuid();
/** The profile of an online account: "h" + 16 hex of its row id. Never the typed name, so two teams' "lichno" differ. */
export function hostedProfileName(accountId: string): string {
  return `h${UUID.parse(accountId).replace(/-/g, "").slice(0, 16)}`;
}
export const isHostedProfileName = (s: string): boolean => /^h[0-9a-f]{16}$/.test(s);

/** A login row: queued (no worker yet) → starting → waiting_code → checking → done | failed | cancelled. */
export const HostedLoginStep = z.enum(["queued", "starting", "waiting_code", "waiting_device", "checking", "done", "failed", "cancelled"]);
export type HostedLoginStep = z.infer<typeof HostedLoginStep>;
/** no_server: no hosted worker took the login in time (the server is off or has no Docker) */
export const HostedLoginFailure = z.union([LoginFailure, z.literal("no_server")]);
export type HostedLoginFailure = z.infer<typeof HostedLoginFailure>;

export const HostedLogin = z
  .object({
    id: UUID,
    cli: HostedLoginCli,
    name: AccountName,
    state: HostedLoginStep,
    url: z.string().max(4096).nullable(),
    failure: HostedLoginFailure.nullable(),
  })
  .strict()
  .refine((l) => l.url === null || isSubscriptionLoginHost(l.cli, l.url), "the vendor's page only")
  .refine((l) => SUBSCRIPTIONS[l.cli].login.method === "paste_code" || l.state !== "waiting_code", "a code only where the vendor asks for one");
export type HostedLogin = z.infer<typeof HostedLogin>;
