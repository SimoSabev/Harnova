import "server-only";
import { cookies, headers } from "next/headers";
import { authMode } from "../lib/server/auth";
import { parseLang, translator } from "./t";
import type { Lang, Place, T } from "./t";

// E7f: the language of this request — the cookie `lang` (Settings), else Accept-Language, else English.
export async function getLang(): Promise<Lang> {
  const [jar, h] = await Promise.all([cookies(), headers()]);
  return parseLang(jar.get("lang")?.value, h.get("accept-language"));
}

/** D-927: the online web says what is true there instead of "this computer" (i18n/online.ts) */
export function getPlace(): Place {
  return authMode() === "online" ? "online" : "local";
}

export async function getT(): Promise<T> {
  return translator(await getLang(), getPlace());
}
