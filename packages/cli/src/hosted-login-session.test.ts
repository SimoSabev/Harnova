import { describe, expect, it } from "vitest";
import { hostedSessions } from "./commands/hosted-login-session.js";
import type { LoginProc } from "./commands/login-session.js";

// D-1073: the hosted worker runs each sign-in from the web as its own LoginSessions (the CLI's flow with plain pipes,
// D-369), so two teams can sign in at once; the profile is the account's own (h<16 hex>), never a typed name.
const URL = "https://claude.com/cai/oauth/authorize?code=true&code_challenge=x&code_challenge_method=S256&state=y";
const tick = () => new Promise((r) => setTimeout(r, 0));

function fake() {
  const procs: { name: string; written: string[]; out: (s: string) => void; exit: (c: number | null) => void }[] = [];
  const factory = hostedSessions({
    prepare: async () => "created",
    discard: async () => undefined,
    spawn: (name): LoginProc => {
      const p = { name, written: [] as string[], out: (_: string) => undefined as void, exit: (_: number | null) => undefined as void };
      procs.push(p);
      return { onOutput: (f) => void (p.out = f), onExit: (f) => void (p.exit = f), write: (s) => void p.written.push(s), kill: () => p.exit(null) };
    },
    status: async () => ({ loggedIn: true, email: "a@example.com", plan: "Max" }),
    timeoutMs: 60_000,
  });
  return { factory, procs };
}

describe("hosted sign-in sessions (D-1073)", () => {
  it("two sign-ins at once, each with its own process; the code goes only to its own stdin", async () => {
    const { factory, procs } = fake();
    const a = factory();
    const b = factory();
    await a.start("h0123456789abcdef", "claude");
    await b.start("hfedcba9876543210", "claude");
    await tick();
    expect(procs.map((p) => p.name)).toEqual(["h0123456789abcdef", "hfedcba9876543210"]);
    procs[0]!.out(`visit: ${URL}\nPaste code here if prompted > `);
    expect(a.state()).toEqual({ state: "waiting_code", name: "h0123456789abcdef", url: URL });
    expect(b.state()).toEqual({ state: "starting", name: "hfedcba9876543210" });
    expect(a.submit("test-code-0000")).toEqual({ state: "checking", name: "h0123456789abcdef" });
    expect(procs[0]!.written).toEqual(["test-code-0000\n"]);
    expect(procs[1]!.written).toEqual([]);
    procs[0]!.exit(0);
    await tick();
    await tick();
    expect(a.state()).toEqual({ state: "done", name: "h0123456789abcdef", email: "a@example.com", plan: "Max" });
    expect(b.cancel()).toEqual({ state: "failed", name: "hfedcba9876543210", reason: "cancelled" });
  });
});
