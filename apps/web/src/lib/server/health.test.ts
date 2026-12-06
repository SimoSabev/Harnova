import { describe, expect, it } from "vitest";
import { getHealthz, getReadyz } from "./health";

describe("web probes (D-946)", () => {
  it("healthz is always 200; readyz is 200 while the database answers, 503 db on an error or a slow answer, no detail", async () => {
    expect(getHealthz().status).toBe(200);
    expect((await getReadyz({ query: () => Promise.resolve({ rows: [] }) })).status).toBe(200);
    const bad = await getReadyz({ query: () => Promise.reject(new Error("password authentication failed for user mandat_web")) });
    expect(bad.status).toBe(503);
    expect(await bad.text()).toBe('{"ok":false,"why":"db"}');
    const slow = await getReadyz({ query: () => new Promise(() => undefined) }, 30);
    expect(slow.status).toBe(503);
  });
});
