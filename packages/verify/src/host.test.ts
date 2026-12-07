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

// D-1043: a second stack on one computer (the desktop app's proxy and the online trial's) — the gates of this worker's
// runs meet ITS proxy under another name on mandat-upstream; unset = the name the gate image expects
describe("hostConfig: the name the gates use for the proxy", () => {
  it("defaults to none (the gate's own mandat-llm-proxy)", () => {
    expect(hostConfig({}).gateLlmProxyUrl).toBeUndefined();
  });
  it("MANDAT_GATE_LLM_PROXY names a host on mandat-upstream; the gate gets its inference port", () => {
    expect(hostConfig({ MANDAT_GATE_LLM_PROXY: "harnova-llm-proxy" }).gateLlmProxyUrl).toBe("http://harnova-llm-proxy:8787");
    expect(() => hostConfig({ MANDAT_GATE_LLM_PROXY: "http://evil/x" })).toThrow(/MANDAT_GATE_LLM_PROXY/);
    expect(() => hostConfig({ MANDAT_GATE_LLM_PROXY: "a b" })).toThrow(/MANDAT_GATE_LLM_PROXY/);
  });
});
