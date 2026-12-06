import { bgOnline } from "./bg";
import { enOnline } from "./en";
import type { Key } from "./en";

// D-927: what the online web says instead of "this computer". Online there is no computer of the person's behind the
// app: keys are sealed in the profile on the server, projects come by their GitHub address, and what needs a computer
// (folders, a terminal, subscriptions, local models, system checks) lives in the app on the person's OWN computer.
// t() takes these only when the web runs online (i18n/server.ts, LangProvider); the desktop keeps the catalog's words.
// The texts are in en.ts / bg.ts (enOnline, bgOnline), next to the catalog they replace.
export const ONLINE: Record<"en" | "bg", Partial<Record<Key, string>>> = { en: enOnline, bg: bgOnline };
