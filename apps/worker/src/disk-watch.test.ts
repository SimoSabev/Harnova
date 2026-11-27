import { describe, expect, it } from "vitest";
import { DEFAULT_RUN_DISK_MB, duArgs, overDisk, parseDuKb, runDiskLimitMb } from "./disk-watch.js";

// Threat P9 (docs/security/threat-model.md): the run volume /m is a plain Docker volume with no size of its own; only
// /tmp and /home/agent are capped tmpfs. The watchdog measures /m from inside the agent container and stops the agent.
describe("disk watch (P9, D-760)", () => {
  it("the limit: MANDAT_RUN_DISK_MB when it is a whole number in range, else the default", () => {
    expect(runDiskLimitMb({})).toBe(DEFAULT_RUN_DISK_MB);
    expect(runDiskLimitMb({ MANDAT_RUN_DISK_MB: "2048" })).toBe(2048);
    for (const bad of ["", "abc", "-5", "0", "12.5", "100", "99999999", "1e4"]) expect(runDiskLimitMb({ MANDAT_RUN_DISK_MB: bad })).toBe(DEFAULT_RUN_DISK_MB);
  });

  it("du runs in the agent container on /m only (one file system, kilobytes), with no shell", () => {
    expect(duArgs("mandat-agent-r1")).toEqual(["exec", "mandat-agent-r1", "du", "-skx", "/m"]);
  });

  it("parses the first number of du; anything else is unknown (never a stop)", () => {
    expect(parseDuKb("123456\t/m\n")).toBe(123456);
    expect(parseDuKb("du: cannot read directory '/m/x': Permission denied\n9\t/m\n")).toBe(9);
    expect(parseDuKb("")).toBeNull();
    expect(parseDuKb("nonsense")).toBeNull();
  });

  it("over the limit only strictly above it", () => {
    expect(overDisk(1024 * 1024, 1024)).toBe(false);
    expect(overDisk(1024 * 1024 + 1, 1024)).toBe(true);
    expect(overDisk(null, 1024)).toBe(false);
  });
});
