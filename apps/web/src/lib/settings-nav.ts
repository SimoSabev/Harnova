import type { Key } from "../i18n/t";

// D-873 (Simo 3.12.2026: "settings should be easier and more intuitive, like the tasks side bar"): every settings page in
// one map, grouped by what a person wants to do — reach an AI (accounts, keys, models), let agents use things (tools,
// this computer), make it theirs (language, look, voice), and the rest (profile, roles, system). The side column, the
// overview and each page read this map, so a page cannot drop out of the menu. The visibility rules are the old page's:
// the profile only on this computer with a sync server (D-498, D-625), roles only where people share an organisation,
// local access only in the desktop app (the column hides it in a browser).
export type SettingsId = "machines" | "subscriptions" | "api-keys" | "models" | "tools" | "local" | "look" | "voice" | "account" | "security" | "roles" | "system";
export type SettingsGroupId = "ai" | "agents" | "you" | "more";
export interface SettingsItem { id: SettingsId; href: string; title: Key; hint: Key; /** only in the desktop app */ desktop?: true }
export interface SettingsGroup { id: SettingsGroupId; title: Key; items: SettingsItem[] }

const ITEM: Record<SettingsId, SettingsItem> = {
  machines: { id: "machines", href: "/settings/machines", title: "hub.machines.title", hint: "hub.machines.hint" },
  subscriptions: { id: "subscriptions", href: "/settings/subscriptions", title: "hub.subscriptions.title", hint: "hub.subscriptions.hint" },
  "api-keys": { id: "api-keys", href: "/settings/api-keys", title: "hub.api-keys.title", hint: "hub.api-keys.hint" },
  models: { id: "models", href: "/settings/models", title: "settings.nav.models", hint: "settings.nav.modelsHint" },
  tools: { id: "tools", href: "/settings/tools", title: "hub.tools.title", hint: "hub.tools.hint" },
  local: { id: "local", href: "/settings/local", title: "local.title", hint: "local.settingsHint", desktop: true },
  look: { id: "look", href: "/settings/look", title: "settings.nav.look", hint: "settings.nav.lookHint" },
  voice: { id: "voice", href: "/settings/voice", title: "settings.nav.voice", hint: "settings.nav.voiceHint" },
  account: { id: "account", href: "/settings/account", title: "settings.account", hint: "settings.accountHint" },
  security: { id: "security", href: "/settings/security", title: "security.title", hint: "security.hint" },
  roles: { id: "roles", href: "/settings/roles", title: "settings.roles", hint: "settings.rolesHint" },
  system: { id: "system", href: "/system", title: "system.title", hint: "settings.nav.systemHint" },
};

// D-921: the online web (`online`) has no computer of the person's behind it — no CLI subscription sign-in, no local
// access, no system jobs of `mandat local`; keys, models, tools, look, voice and roles stay.
const NEEDS_COMPUTER: ReadonlySet<SettingsId> = new Set(["subscriptions", "local", "system"]);
// D-1027: online, the person's own computer joins the team as a connected computer and brings its subscriptions and
// local models along (the server never holds the sign-in); on the desktop the computer is already the person's own.
const ONLINE_ONLY: ReadonlySet<SettingsId> = new Set(["machines"]);

export function settingsGroups(o: { authLocal: boolean; account: "hidden" | "off" | "signed_in"; online?: boolean; /** D-1075: a subscription signs in on the hosted server */ hostedSubs?: boolean }): SettingsGroup[] {
  // D-924: online the person sets their own code app (TOTP) for approvals; on the desktop and the demo it is not theirs to set
  const more: SettingsId[] = [...(o.authLocal && o.account !== "hidden" ? ["account" as const] : []), ...(o.online ? ["security" as const] : []), ...(o.authLocal ? [] : ["roles" as const]), "system"];
  const groups: [SettingsGroupId, SettingsId[]][] = [["ai", ["machines", "subscriptions", "api-keys", "models"]], ["agents", ["tools", "local"]], ["you", ["look", "voice"]], ["more", more]];
  return groups.map(([id, items]) => ({ id, title: `settings.group.${id}` as Key, items: items.filter((i) => (o.online ? !NEEDS_COMPUTER.has(i) || (i === "subscriptions" && o.hostedSubs === true) : !ONLINE_ONLY.has(i))).map((i) => ITEM[i]) }));
}
