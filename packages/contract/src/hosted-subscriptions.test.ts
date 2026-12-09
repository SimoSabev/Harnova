import { describe, expect, it } from "vitest";
import { HOSTED_LOGIN_CLIS, HostedLogin, hostedLoginClis, hostedProfileName, isHostedProfileName } from "./hosted-subscriptions.js";
import { profileVolumeName } from "./subscriptions.js";

// D-1070: which subscriptions may sign in on the hosted server, and the name of an online account's profile volume.
describe("hosted subscriptions (D-1070)", () => {
  it("only Claude may sign in on the hosted server; ChatGPT and the rest stay on a connected computer", () => {
    expect(HOSTED_LOGIN_CLIS).toEqual(["claude"]);
  });

  it("MANDAT_HOSTED_SUBSCRIPTIONS turns them on by name; unknown or not allowed names are dropped", () => {
    expect(hostedLoginClis(undefined)).toEqual([]);
    expect(hostedLoginClis("")).toEqual([]);
    expect(hostedLoginClis("claude")).toEqual(["claude"]);
    expect(hostedLoginClis(" claude , codex,copilot,claude ")).toEqual(["claude"]);
    expect(hostedLoginClis("off")).toEqual([]);
  });

  it("an online account's profile is named from its row id, never from the name people type (no clash between teams)", () => {
    const id = "0f1e2d3c-4b5a-4968-8776-655443322110";
    expect(hostedProfileName(id)).toBe("h0f1e2d3c4b5a4968");
    expect(isHostedProfileName(hostedProfileName(id))).toBe(true);
    expect(isHostedProfileName("lichno")).toBe(false);
    expect(profileVolumeName("claude", hostedProfileName(id))).toBe("mandat-profile-claude-h0f1e2d3c4b5a4968");
    expect(() => hostedProfileName("not-a-uuid")).toThrow();
  });

  it("a hosted login row as the web reads it: the vendor page only on the vendor's hosts", () => {
    const base = { id: "0f1e2d3c-4b5a-4968-8776-655443322110", cli: "claude", name: "lichno", failure: null, url: null };
    expect(HostedLogin.safeParse({ ...base, state: "queued" }).success).toBe(true);
    expect(HostedLogin.safeParse({ ...base, state: "waiting_code", url: "https://claude.ai/oauth/authorize?x=1" }).success).toBe(true);
    expect(HostedLogin.safeParse({ ...base, state: "waiting_code", url: "https://evil.example/oauth" }).success).toBe(false);
    expect(HostedLogin.safeParse({ ...base, cli: "codex", state: "queued" }).success).toBe(false);
    expect(HostedLogin.safeParse({ ...base, state: "failed", failure: "no_server" }).success).toBe(true);
  });
});
