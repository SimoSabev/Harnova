import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { startHostedServer } from "./hosted-server.js";
import type { HostedHandlers } from "./hosted-server.js";

// D-946: /healthz says the process answers (Docker restarts it otherwise); /readyz says it can work — the database answers,
// its heartbeat is current and it is not draining. A monitor and the deploy script wait on /readyz.
let close: (() => Promise<void>) | null = null;
afterEach(async () => {
  await close?.();
  close = null;
});
async function serve(h: HostedHandlers): Promise<string> {
  const s = await startHostedServer(h, { host: "127.0.0.1", port: 0 });
  close = () => new Promise((r) => s.close(() => r()));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

describe("/healthz and /readyz (D-946)", () => {
  it("healthz is 200 even when not ready; readyz follows ready() and says why, never more", async () => {
    let state: { ok: boolean; why?: string } = { ok: false, why: "draining" };
    const base = await serve({ ready: () => Promise.resolve(state) });
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    const r = await fetch(`${base}/readyz`);
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ ok: false, why: "draining" });
    state = { ok: true };
    expect((await fetch(`${base}/readyz`)).status).toBe(200);
  });
  it("a ready() that throws is 503 db, not a crash; without ready() readyz is healthz", async () => {
    const base = await serve({ ready: () => Promise.reject(new Error("password=hunter2")) });
    const r = await fetch(`${base}/readyz`);
    expect(r.status).toBe(503);
    expect(await r.text()).not.toContain("hunter2");
    await close?.();
    const plain = await serve({});
    expect((await fetch(`${plain}/readyz`)).status).toBe(200);
  });
});
