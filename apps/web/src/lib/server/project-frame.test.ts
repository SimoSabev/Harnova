import { describe, expect, it } from "vitest";
import { deniedName } from "./project-frame";

describe("the project's frame (D-850)", () => {
  it("a denied tool is shown as its command", () => {
    expect(deniedName("bash:git push *")).toBe("git push");
    expect(deniedName("bash:curl *")).toBe("curl");
    expect(deniedName("path:write:.github/**")).toBe(".github/**");
    expect(deniedName("path:read:**")).toBe("path:read:**");
  });
});
