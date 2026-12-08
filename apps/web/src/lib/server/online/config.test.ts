import { describe, expect, it } from "vitest";
import { onlineConfig } from "./config";

const SECRET = "o".repeat(40); // test value only
const KEK = "ab".repeat(32); // test value only (64 hex = 32 bytes)
const BASE = { MANDAT_ONLINE: "1", BETTER_AUTH_SECRET: SECRET, BETTER_AUTH_URL: "https://harnova.example.org", MANDAT_DB_URL: "postgresql://db/x" };

describe("online config (D-920)", () => {
  it("off unless MANDAT_ONLINE=1 and everything it needs is set", () => {
    expect(onlineConfig({})).toBeNull();
    expect(onlineConfig({ ...BASE, MANDAT_ONLINE: undefined })).toBeNull();
    expect(onlineConfig({ ...BASE, BETTER_AUTH_SECRET: "short" })).toBeNull();
    expect(onlineConfig({ ...BASE, MANDAT_DB_URL: undefined })).toBeNull();
    expect(onlineConfig({ ...BASE, BETTER_AUTH_URL: "http://harnova.example.org" })).toBeNull();
  });

  it("the address is https, or http only on loopback (a local try)", () => {
    expect(onlineConfig(BASE)?.baseURL).toBe("https://harnova.example.org");
    expect(onlineConfig({ ...BASE, BETTER_AUTH_URL: "http://127.0.0.1:3100" })?.baseURL).toBe("http://127.0.0.1:3100");
  });

  it("GitHub only with both halves of its OAuth app; the KEK only as 64 hex characters", () => {
    expect(onlineConfig(BASE)).toMatchObject({ social: {}, kek: null });
    const full = onlineConfig({ ...BASE, MANDAT_AUTH_GITHUB_ID: "gh-id", MANDAT_AUTH_GITHUB_SECRET: "gh-test", MANDAT_KEK: KEK });
    expect(full?.social.github).toEqual({ clientId: "gh-id", clientSecret: "gh-test" });
    expect(full?.kek?.length).toBe(32);
    expect(onlineConfig({ ...BASE, MANDAT_AUTH_GITHUB_ID: "gh-id" })?.social.github).toBeUndefined();
    expect(onlineConfig({ ...BASE, MANDAT_KEK: "not-hex" })?.kek).toBeNull();
  });

  it("Google and GitLab like GitHub: each only with both halves of its OAuth app", () => {
    expect(onlineConfig(BASE)?.social).toEqual({});
    const all = onlineConfig({ ...BASE, MANDAT_AUTH_GITHUB_ID: "gh-id", MANDAT_AUTH_GITHUB_SECRET: "gh-test", MANDAT_AUTH_GOOGLE_ID: "go-id", MANDAT_AUTH_GOOGLE_SECRET: "go-test", MANDAT_AUTH_GITLAB_ID: "gl-id" });
    expect(all?.social).toEqual({ github: { clientId: "gh-id", clientSecret: "gh-test" }, google: { clientId: "go-id", clientSecret: "go-test" } });
  });

  it("the local owner wins: the desktop never turns into the online web by a stray variable", () => {
    expect(onlineConfig({ ...BASE, MANDAT_LOCAL_OWNER: "d0000000-0000-4000-8000-0000000000a1" })).toBeNull();
  });
  it("D-928: MANDAT_TRUSTED_PROXIES names the proxies whose X-Forwarded-For is believed; a malformed entry trusts nothing", () => {
    expect(onlineConfig(BASE)?.trustedProxies).toEqual([]);
    expect(onlineConfig({ ...BASE, MANDAT_TRUSTED_PROXIES: "203.0.113.7, 2001:db8::/32 198.51.100.0/24" })?.trustedProxies).toEqual(["203.0.113.7", "2001:db8::/32", "198.51.100.0/24"]);
    expect(onlineConfig({ ...BASE, MANDAT_TRUSTED_PROXIES: "203.0.113.7,evil.example,10.0.0.0/33,1.2.3.4/x" })?.trustedProxies).toEqual(["203.0.113.7"]);
  });
  it("D-934: on Vercel the limit's address is x-vercel-forwarded-for (Vercel sets it and drops a client's own); elsewhere X-Forwarded-For from Caddy", () => {
    expect(onlineConfig(BASE)?.ipHeaders).toEqual(["x-forwarded-for"]);
    expect(onlineConfig({ ...BASE, VERCEL: "1" })?.ipHeaders).toEqual(["x-vercel-forwarded-for"]);
  });
});

describe("canonicalLogin (D-1050)", () => {
  it("another address of the same site (a Vercel deploy URL) goes to the configured one; the configured one stays", async () => {
    const { canonicalLogin } = await import("./config");
    const base = "https://harnova-online-simosabevs-projects.vercel.app";
    expect(canonicalLogin("harnova-online-5lwlsxdul-simosabevs-projects.vercel.app", base, "?e=off")).toBe(`${base}/login`);
    expect(canonicalLogin("harnova-online-5lwlsxdul-simosabevs-projects.vercel.app", base, "?mode=signup")).toBe(`${base}/login?mode=signup`);
    expect(canonicalLogin("harnova-online-simosabevs-projects.vercel.app", base, "")).toBeNull();
    expect(canonicalLogin(null, base, "")).toBeNull();
    expect(canonicalLogin("127.0.0.1:3100", "http://127.0.0.1:3100", "")).toBeNull();
  });
});
