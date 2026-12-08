import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { config, onlineCsp, securityHeaders } from "../next.config.js";

// The security headers of every page (D-284). D-581: Jarvis (D-556) listens through the microphone of this page, so the
// Permissions-Policy allows the microphone for this origin only; the camera and location stay off.
describe("the web's security headers", () => {
  it("every page: nosniff, same-origin referrer, no framing; the microphone for this origin only, no camera, no location", async () => {
    const rules = (await config.headers?.()) ?? [];
    const all = rules.find((r) => r.source === "/:path*")?.headers ?? [];
    const h = Object.fromEntries(all.map((x) => [x.key, x.value]));
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Referrer-Policy"]).toBe("same-origin");
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["Permissions-Policy"]).toBe("camera=(), microphone=(self), geolocation=()");
  });
  it("D-947 online: a CSP that refuses framing, other origins' scripts and connections, plus HSTS; the desktop has neither", () => {
    const on = Object.fromEntries(securityHeaders({ MANDAT_ONLINE: "1", NODE_ENV: "production" }).map((x) => [x.key, x.value]));
    const csp = on["Content-Security-Policy"] ?? "";
    for (const d of ["default-src 'self'", "frame-ancestors 'none'", "connect-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self' https://github.com https://accounts.google.com https://gitlab.com"]) expect(csp).toContain(d);
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toMatch(/script-src[^;]*https?:/);
    expect(on["Strict-Transport-Security"]).toMatch(/^max-age=63072000; includeSubDomains$/);
    expect(on["X-Frame-Options"]).toBe("DENY");
    const desk = Object.fromEntries(securityHeaders({}).map((x) => [x.key, x.value]));
    expect(desk["Content-Security-Policy"]).toBeUndefined();
    expect(desk["Strict-Transport-Security"]).toBeUndefined();
    expect(onlineCsp(true)).toContain("'unsafe-eval'");
  });

  it("the Docker image builds with MANDAT_ONLINE=1: headers() runs at build, so the CSP and HSTS exist on a VPS too (D-1020)", () => {
    const file = readFileSync(new URL("../../../docker/web/Dockerfile", import.meta.url), "utf8");
    const buildLine = file.split("\n").find((l) => l.includes('pnpm --filter "@mandat/web..." build')) ?? "";
    expect(buildLine).toContain("MANDAT_ONLINE=1");
  });
});
