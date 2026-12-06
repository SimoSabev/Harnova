import { describe, expect, it } from "vitest";
import { orgModeFromEnv } from "./org-mode.js";

// D-925: the online server turns org mode on; the operator's key is a fallback only with its own explicit setting
describe("orgModeFromEnv", () => {
  it("off unless MANDAT_PROXY_ORG_KEYS=1", () => {
    expect(orgModeFromEnv({})).toBeNull();
    expect(orgModeFromEnv({ MANDAT_PROXY_ORG_KEYS: "true" })).toBeNull();
  });
  it("on without the operator fallback by default", () => {
    expect(orgModeFromEnv({ MANDAT_PROXY_ORG_KEYS: "1" })).toEqual({ operatorFallback: false });
    expect(orgModeFromEnv({ MANDAT_PROXY_ORG_KEYS: "1", MANDAT_PROXY_OPERATOR_FALLBACK: "yes" })).toEqual({ operatorFallback: false });
  });
  it("the fallback only with MANDAT_PROXY_OPERATOR_FALLBACK=1", () => {
    expect(orgModeFromEnv({ MANDAT_PROXY_ORG_KEYS: "1", MANDAT_PROXY_OPERATOR_FALLBACK: "1" })).toEqual({ operatorFallback: true });
  });
});
