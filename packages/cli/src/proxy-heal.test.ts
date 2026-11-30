import { mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import type net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hasSealedKeys, healTicker, proxyLocked, proxyStale } from "./commands/proxy-heal.js";

async function serve(status: number, body: unknown): Promise<{ port: number; close(): void }> {
  const s = http.createServer((_q, r) => r.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body)));
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  return { port: (s.address() as net.AddressInfo).port, close: () => s.close() };
}

describe("proxy heal (E7в, AC-3.8)", () => {
  it("locked, unhealthy or absent → true; unlocked → false", async () => {
    const a = await serve(200, { ok: true, locked: true });
    const b = await serve(200, { ok: true, locked: false });
    const c = await serve(500, {});
    expect(await proxyLocked(a.port)).toBe(true);
    expect(await proxyLocked(b.port)).toBe(false);
    expect(await proxyLocked(c.port)).toBe(true);
    for (const x of [a, b, c]) x.close();
    expect(await proxyLocked(1)).toBe(true);
  });
  it("sealed keys present or not", () => {
    const h = mkdtempSync(path.join(tmpdir(), "heal-"));
    expect(hasSealedKeys(h)).toBe(false);
    writeFileSync(path.join(h, "keys.sealed.json"), "{}");
    expect(hasSealedKeys(h)).toBe(true);
  });
});

describe("a proxy from an older image is replaced at start (D-587)", () => {
  it("running on the image this code builds → keep; running on another image → replace; nothing running → not stale (the lock check starts it)", () => {
    expect(proxyStale({ running: true, image: "mandat-llm-proxy:v0.1.0-new" }, "mandat-llm-proxy:v0.1.0-new")).toBe(false);
    expect(proxyStale({ running: true, image: "mandat-llm-proxy:v0.1.0-old" }, "mandat-llm-proxy:v0.1.0-new")).toBe(true);
    expect(proxyStale({ running: false, image: "mandat-llm-proxy:v0.1.0-old" }, "mandat-llm-proxy:v0.1.0-new")).toBe(false);
    expect(proxyStale({ running: false, image: null }, "mandat-llm-proxy:v0.1.0-new")).toBe(false);
  });
});

describe("realDeps().bootProxy (D-345)", () => {
  it("204 → true; anything else or no server → false; the token goes as a bearer, the keys as JSON", async () => {
    const { realDeps } = await import("./deps.js");
    const seen: { auth: string | undefined; body: string }[] = [];
    const s = http.createServer((q, r) => {
      let b = "";
      q.on("data", (c: Buffer) => (b += c.toString()));
      q.on("end", () => {
        seen.push({ auth: q.headers.authorization, body: b });
        r.writeHead(seen.length === 1 ? 204 : 401).end();
      });
    });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
    const port = (s.address() as net.AddressInfo).port;
    const d = realDeps();
    expect(await d.bootProxy(port, "mdt_boot_x", { anthropic: "k".repeat(20) })).toBe(true);
    expect(await d.bootProxy(port, "mdt_boot_x", { anthropic: "k".repeat(20) })).toBe(false);
    expect(seen[0]).toEqual({ auth: "Bearer mdt_boot_x", body: JSON.stringify({ anthropic: "k".repeat(20) }) });
    s.close();
    expect(await d.bootProxy(1, "t", { anthropic: "k" })).toBe(false);
  });
});

// D-810 (audit 30.11.2026): the healer recreated the proxy after one slow health check (a Mac short on memory) — cutting
// every model call in flight — and a slow start could overlap the next tick, which removed the container being started
describe("the healer (D-810)", () => {
  it("one tick at a time; a proxy that did not answer is healed only after two misses in a row; a locked one at once", async () => {
    let heals = 0;
    let state: "ok" | "now" | "maybe" = "maybe";
    let release: () => void = () => undefined;
    const tick = healTicker({ needs: async () => state, heal: () => new Promise<void>((r) => { heals++; release = r; }) });
    await tick();
    expect(heals).toBe(0);
    const healing = tick();
    await new Promise((r) => setTimeout(r, 5));
    expect(heals).toBe(1);
    await tick();
    expect(heals).toBe(1);
    release();
    await healing;
    state = "ok";
    await tick();
    state = "maybe";
    await tick();
    expect(heals).toBe(1);
    state = "now";
    const locked = tick();
    await new Promise((r) => setTimeout(r, 5));
    expect(heals).toBe(2);
    release();
    await locked;
  });
});
