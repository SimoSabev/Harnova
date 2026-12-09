import type { HostedLoginCli } from "@mandat/contract";
import type { HostedSession } from "@mandat/worker";
import type { CliDeps } from "../deps.js";
import { logoutProfile } from "./accounts.js";
import { LoginSessions } from "./login-session.js";
import type { LoginDeps } from "./login-session.js";

// D-1073: the hosted worker's sign-ins from the web (apps/worker hosted-logins.ts) with the real CLI flow of D-369:
// one LoginSessions per login (`claude auth login --claudeai` in a container with plain pipes, the code to stdin only),
// for the account's own profile volume. Nothing the process prints is logged here.
export function hostedSessions(login: LoginDeps): () => HostedSession {
  return () => {
    const s = new LoginSessions(login);
    return { start: (profile: string, cli: HostedLoginCli) => s.start(profile, cli), state: () => s.state(), submit: (code: string) => s.submit(code), cancel: () => s.cancel() };
  };
}

/** the team signed out: the CLI's own logout, then the volume; an already missing volume counts as removed */
export async function removeHostedProfile(deps: CliDeps, cli: HostedLoginCli, profile: string): Promise<void> {
  await logoutProfile(deps, profile, cli);
}
