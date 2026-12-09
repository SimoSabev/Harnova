import { describe, expect, it } from "vitest";
import { en } from "../i18n/en";
import { settingsGroups } from "./settings-nav";

// D-873 (Simo 3.12.2026: "settings should be easier, like the tasks side bar"): one map of every settings page, grouped
// by what a person wants to do; the side column, the overview and every page share it, so no setting can drop out.
const ids = (g: ReturnType<typeof settingsGroups>) => g.map((x) => [x.id, x.items.map((i) => i.id)]);

describe("settingsGroups", () => {
  it("four groups in the order a person needs them: the AI accounts, what agents may use, look and voice, profile and system", () => {
    expect(ids(settingsGroups({ authLocal: true, account: "off" }))).toEqual([
      ["ai", ["subscriptions", "api-keys", "models"]],
      ["agents", ["tools", "local"]],
      ["you", ["look", "voice"]],
      ["more", ["account", "system"]],
    ]);
  });
  it("roles and members only where people share an organisation (not on this computer alone); profile only with a sync server", () => {
    expect(ids(settingsGroups({ authLocal: false, account: "hidden" })).at(-1)).toEqual(["more", ["roles", "system"]]);
    expect(ids(settingsGroups({ authLocal: true, account: "hidden" })).at(-1)).toEqual(["more", ["system"]]);
  });

  it("D-921: the online web shows only what works without the person's computer — no CLI subscriptions, no local access, no system jobs", () => {
    expect(ids(settingsGroups({ authLocal: false, account: "hidden", online: true }))).toEqual([
      ["ai", ["machines", "api-keys", "models"]], // D-1027: subscriptions and local models online come through a connected computer
      ["agents", ["tools"]],
      ["you", ["look", "voice"]],
      ["more", ["security", "roles"]],
    ]);
    // D-1075: with a subscription hosted on the server, Settings → Subscriptions is back online
    expect(ids(settingsGroups({ authLocal: false, account: "hidden", online: true, hostedSubs: true }))[0]).toEqual(["ai", ["machines", "subscriptions", "api-keys", "models"]]);
    // D-924: the code app (TOTP) for approvals is set by the person online; elsewhere it is not a settings page
    expect(settingsGroups({ authLocal: false, account: "hidden" }).flatMap((g) => g.items).map((i) => i.id)).not.toContain("security");
    expect(settingsGroups({ authLocal: false, account: "hidden", online: true }).flatMap((g) => g.items).find((i) => i.id === "security")?.href).toBe("/settings/security");
  });
  it("every page keeps its address; local access is marked as the desktop app's", () => {
    const all = settingsGroups({ authLocal: false, account: "signed_in" }).flatMap((g) => g.items);
    expect(Object.fromEntries(all.map((i) => [i.id, i.href]))).toEqual({
      subscriptions: "/settings/subscriptions", "api-keys": "/settings/api-keys", models: "/settings/models", tools: "/settings/tools",
      local: "/settings/local", look: "/settings/look", voice: "/settings/voice", roles: "/settings/roles", system: "/system",
    });
    expect(all.filter((i) => i.desktop).map((i) => i.id)).toEqual(["local"]);
  });
  it("every title and hint is in the catalog", () => {
    for (const g of settingsGroups({ authLocal: false, account: "signed_in" })) {
      expect(en[g.title], g.id).toBeTruthy();
      for (const i of g.items) {
        expect(en[i.title], i.id).toBeTruthy();
        expect(en[i.hint], i.id).toBeTruthy();
      }
    }
  });
});
