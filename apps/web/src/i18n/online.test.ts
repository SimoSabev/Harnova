import { describe, expect, it } from "vitest";
import { bg } from "./bg";
import { en } from "./en";
import { ONLINE } from "./online";
import { plural, translate, translator } from "./t";
import type { Key } from "./t";

// D-927: the online web has no computer of the person's behind it. Every text that says "this computer" says what is
// true there instead (the server, your profile, or "the app on your own computer"); the desktop keeps its words.
const LOCAL_WORDS = { en: /this computer|the computer where/i, bg: /този компютър|компютъра/ };
// already true online: they speak of the person's OWN computer (the desktop app), not of the machine the app runs on
const RIGHT_BOTH_WAYS = new Set<Key>(["conn.onlyLocal", "device.intro", /* D-1027: a connected computer by its name */ "machines.name", "system.wait_computer",
  /* D-1051: the onboarding speaks of the person's own computer it connects */ "welcome.computer.title", "welcome.computer.step1sub", "welcome.computer.step1local"]);
const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("online wording (D-927)", () => {
  const needs = (Object.keys(en) as Key[]).filter((k) => !RIGHT_BOTH_WAYS.has(k) && (LOCAL_WORDS.en.test(en[k]) || LOCAL_WORDS.bg.test(bg[k])));

  it("every 'this computer' text has an online version in both languages", () => {
    expect(needs.length).toBeGreaterThan(50);
    for (const k of needs) {
      expect(ONLINE.en[k], `en ${k}`).toBeDefined();
      expect(ONLINE.bg[k], `bg ${k}`).toBeDefined();
    }
  });

  it("the online versions never say 'this computer', keep every {param}, and cover the same keys in both languages", () => {
    expect(Object.keys(ONLINE.bg).sort()).toEqual(Object.keys(ONLINE.en).sort());
    for (const [k, v] of Object.entries(ONLINE.en) as [Key, string][]) {
      expect(v, k).not.toMatch(LOCAL_WORDS.en);
      expect(/[Ѐ-ӿ]/.test(v), k).toBe(false);
      expect(params(v), k).toEqual(params(en[k]));
    }
    for (const [k, v] of Object.entries(ONLINE.bg) as [Key, string][]) {
      expect(v, k).not.toMatch(LOCAL_WORDS.bg);
      expect(params(v), k).toEqual(params(bg[k]));
    }
  });

  it("online, t() gives the online version; on the desktop, the catalog's", () => {
    expect(translate("en", "localActions.title")).toBe(en["localActions.title"]);
    expect(translate("en", "localActions.title", undefined, "online")).toBe(ONLINE.en["localActions.title"]);
    const t = translator("bg", "online");
    expect(t.place).toBe("online");
    expect(t("conn.removeConfirm", { name: "Ключ" })).toBe(ONLINE.bg["conn.removeConfirm"]?.replace("{name}", "Ключ"));
    expect(translator("bg")("conn.removeConfirm", { name: "Ключ" })).toBe(bg["conn.removeConfirm"].replace("{name}", "Ключ"));
    // a key with no online version is the catalog's in both places
    expect(translator("en", "online")("meta.title")).toBe(en["meta.title"]);
    expect(plural("en", "inbox.title", 2, undefined, "online")).toBe(plural("en", "inbox.title", 2));
  });
});
