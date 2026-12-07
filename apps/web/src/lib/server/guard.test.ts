import { describe, expect, it } from "vitest";
import { RateLimiter, checkOrigin, checkCsrf, readJsonBody, MAX_BODY, secureRequest, seeOther } from "./guard";

const req = (h: Record<string, string>, body?: string) => new Request("http://localhost:3000/api/x", { method: "POST", headers: h, ...(body !== undefined ? { body } : {}) });

describe("guard (спец. т. 12)", () => {
  it("Origin: само собственият; липсващ → отказ", () => {
    expect(checkOrigin(req({ origin: "http://localhost:3000", host: "localhost:3000" }))).toBe(true);
    expect(checkOrigin(req({ origin: "https://evil.example", host: "localhost:3000" }))).toBe(false);
    expect(checkOrigin(req({ host: "localhost:3000" }))).toBe(false);
    expect(checkOrigin(req({ origin: "https://mandat.example" }), "https://mandat.example")).toBe(true);
  });
  it("CSRF: бисквитка = заглавка, ≥ 32 знака", () => {
    const t = "a".repeat(43);
    expect(checkCsrf(req({ cookie: `mandat_csrf=${t}`, "x-mandat-csrf": t }))).toBe(true);
    expect(checkCsrf(req({ cookie: `mandat_csrf=${t}`, "x-mandat-csrf": "b".repeat(43) }))).toBe(false);
    expect(checkCsrf(req({ "x-mandat-csrf": t }))).toBe(false);
    expect(checkCsrf(req({ cookie: "mandat_csrf=short", "x-mandat-csrf": "short" }))).toBe(false);
  });
  it("тяло ≤ 1 MB, валиден JSON", async () => {
    expect(await readJsonBody(req({}, '{"a":1}'))).toEqual({ ok: true, value: { a: 1 } });
    expect(await readJsonBody(req({}, "x".repeat(MAX_BODY + 1)))).toEqual({ ok: false, status: 413 });
    expect(await readJsonBody(req({ "content-length": String(MAX_BODY + 5) }, "{}"))).toEqual({ ok: false, status: 413 });
    expect(await readJsonBody(req({}, "{nope"))).toEqual({ ok: false, status: 400 });
  });
  it("лимит 10/мин на ключ", () => {
    let t = 0;
    const rl = new RateLimiter(10, 60_000, () => t);
    for (let i = 0; i < 10; i++) expect(rl.take("u")).toBe(true);
    expect(rl.take("u")).toBe(false);
    expect(rl.take("v")).toBe(true);
    t = 60_001;
    expect(rl.take("u")).toBe(true);
  });
});

describe("redirects behind a proxy (D-912)", () => {
  it("a 303 names only the path, so the browser stays on the address it used (not the server's 0.0.0.0:3000)", () => {
    const r = seeOther("/login?e=bad");
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/login?e=bad");
  });
  it("carries the cookies of the answer it follows", () => {
    const from = new Response(null, { headers: [["set-cookie", "a=1; Path=/"], ["set-cookie", "b=2; Path=/"]] });
    expect(seeOther("/", from).headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/"]);
  });
  it("cookies are Secure when the public address is https, even if the request reaches the server as http", () => {
    const inside = new Request("http://0.0.0.0:3000/api/auth/login", { method: "POST" });
    expect(secureRequest(inside, "https://harnova.example.org")).toBe(true);
    expect(secureRequest(inside, "http://127.0.0.1:3100")).toBe(false);
    expect(secureRequest(new Request("https://x.example/a"), undefined)).toBe(true);
    expect(secureRequest(inside, undefined)).toBe(false);
  });
});
