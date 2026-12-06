import { describe, expect, it } from "vitest";
import { hostConfig } from "./host.js";

// D-925: on the online server the proxy is its own container (mandat-llm-proxy); the worker reaches its admin port by name
describe("hostConfig: the proxy admin host", () => {
  it("defaults to this computer", () => {
    expect(hostConfig({}).proxyAdminHost).toBe("127.0.0.1");
  });
  it("MANDAT_PROXY_ADMIN_HOST names a host (a container name), nothing else", () => {
    expect(hostConfig({ MANDAT_PROXY_ADMIN_HOST: "mandat-llm-proxy" }).proxyAdminHost).toBe("mandat-llm-proxy");
    expect(() => hostConfig({ MANDAT_PROXY_ADMIN_HOST: "http://evil/x" })).toThrow(/MANDAT_PROXY_ADMIN_HOST/);
    expect(() => hostConfig({ MANDAT_PROXY_ADMIN_HOST: "a b" })).toThrow(/MANDAT_PROXY_ADMIN_HOST/);
  });
});
