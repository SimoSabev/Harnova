import { describe, expect, it } from "vitest";
import { anonymize, scrubDiagnostic } from "./index.js";

const o = { home: "/Users/simo", user: "simo" };

// E7ж → D-752: one cleaning for every text that leaves the machine as a report or sits in the local crash log.
describe("anonymize (doctor --report, E7ж)", () => {
  it("paths, the home directory, the user name and IPs", () => {
    expect(anonymize("E_UNSUPPORTED_FS: /mnt/c/Users/simo/code/ai-harness", o)).toBe("E_UNSUPPORTED_FS: <path>");
    expect(anonymize("C:\\Users\\simo\\x run by simo at 192.168.1.20", o)).toBe("<path> run by <user> at <ip>");
    expect(anonymize("mandat-sandbox:cc2.1.302-95af810a830e", o)).toBe("mandat-sandbox:cc2.1.302-95af810a830e");
  });
});

describe("scrubDiagnostic: anonymize + secrets (D-752, AGENTS.md rule 5)", () => {
  it("API keys, mdt_ tokens, bearer headers, JWTs, private keys", () => {
    const s = scrubDiagnostic(
      [
        "key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789",
        "tok mdt_abcdefghijklmnop.abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ",
        "Authorization: Bearer abc.def.ghi",
        "gh ghp_abcdefghijklmnopqrstuvwxyz0123456789AB",
        `jwt ${["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "abcdefghijklmnop"].join(".")}`, // built here so gitleaks does not see a JWT literal
        "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAAB3NzaC1\n-----END OPENSSH PRIVATE KEY-----",
      ].join("\n"),
      o,
    );
    for (const leak of ["sk-ant-", "mdt_", "abc.def.ghi", "ghp_", "eyJ", "AAAAB3NzaC1"]) expect(s).not.toContain(leak);
    expect(s).toContain("[REDACTED]");
  });
  it("NAME=value of anything secret-looking, credentials and query strings in URLs", () => {
    const s = scrubDiagnostic("ANTHROPIC_API_KEY=xyz MANDAT_KEK=abc DB_PASSWORD=p4ss postgresql://postgres:postgres@db:5432/x https://x.org/cb?code=123&state=9", o);
    for (const leak of ["xyz", "abc", "p4ss", "postgres:postgres", "code=123"]) expect(s).not.toContain(leak);
    expect(s).toContain("ANTHROPIC_API_KEY=[REDACTED]");
    expect(s).toContain("https://x.org/cb?[REDACTED]");
  });
  it("long high-entropy runs go; hashes, versions and ordinary words stay", () => {
    const s = scrubDiagnostic(`random Zq8Xv2Lp9Rt4Wm7Kd1Hs6Jf3Nb0Yc5Ga8Ue2Io9 sha256:${"ab".repeat(32)} electron 44.9.0 TypeError: x is not a function`, o);
    expect(s).not.toContain("Zq8Xv2Lp9Rt4Wm7Kd1Hs6Jf3Nb0Yc5Ga8Ue2Io9");
    expect(s).toContain(`sha256:${"ab".repeat(32)}`);
    expect(s).toContain("electron 44.9.0");
    expect(s).toContain("TypeError: x is not a function");
  });
  it("a stack keeps its shape without the home folder", () => {
    expect(scrubDiagnostic("at open (/Users/simo/Applications/Harnova.app/Contents/main.js:10:3)", o)).toBe("at open (<path>)");
  });
});
