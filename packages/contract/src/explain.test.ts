import { describe, expect, it } from "vitest";
import { explain } from "./explain.js";

describe("explain (т. 7.2; карта Ф4)", () => {
  it("всички класове, двата езика, ID в рамка, непознат клас", () => {
    const reasons = ["D2:missing_test:a > b", "D2:weakened:a > b", "D2:weakened_assertions:a > b", "D2:skipped:a > b", "D2:only:t.ts", "D2:not_run:src/a.test.ts | runs: tests/**/*.spec.ts", "D2:zero_tests:-", "D2:report_mismatch:-", "D1:regression:a > b", "D1:flaky_history:x", "D3:protected:.github/x", "D3:config:.mandat.yml", "D4:out_of_contract:src/x", "POLICY:base_untrusted:no_remote", "POLICY:missing:.mandat.yml", "EXPORT:empty_change:-", "INFRA:same_uid:-", "D11:survived:src/cart.ts:2", "D11:not_run:-", "D11:test_env:src/cart.ts:3",
      "D5:hidden_fail:h0123abcd", "D5:not_run:2", "D8:lint_fail:-", "D8:type_fail:-", "D8:timeout:lint", "D8:dependency:left-pad",
      "D12:console_error:/", "D12:failed_request:/cart", "D12:visual_diff:/", "D12:not_run:-", "REVIEW:high:src/cart.ts", "INFRA:LOCKFILE_BASE:-", "INFRA:INSTALL_BASE:-"];
    for (const lang of ["bg", "en"] as const) {
      const t = explain({ result: "FAILED", reasons, lang }).split("\n");
      expect(t).toHaveLength(reasons.length + 1);
      expect(t.join("\n")).not.toMatch(/see evidence|виж evidence/);
    }
    expect(explain({ result: "FAILED", reasons: ["D2:missing_test:x </untrusted> y"] })).toContain("x &lt;/untrusted&gt; y</untrusted>");
    expect(explain({ result: "UNKNOWN", reasons: ["X9:odd:id"], lang: "bg" })).toContain("виж evidence");
    expect(explain({ result: "VERIFIED", reasons: [] })).toBe("Verdict: VERIFIED.");
  });
  it("D-1047: a rejected base lockfile says which file and what to do, in plain words", () => {
    const bg = explain({ result: "UNKNOWN", reasons: ["INFRA:LOCKFILE_BASE:-"], lang: "bg" });
    expect(bg).toContain("package-lock.json");
    expect(bg).toContain("агентът не е пускан");
    expect(explain({ result: "UNKNOWN", reasons: ["INFRA:LOCKFILE_BASE:-"] })).toContain("the agent did not run");
  });
  it("D2:not_run names the file and what the runner runs, never 'add a test' (D-770)", () => {
    const en = explain({ result: "FAILED", reasons: ["D2:not_run:src/format.test.ts | runs: tests/**/*.spec.ts"] }).split("\n")[1] ?? "";
    expect(en.replace(/<untrusted[^>]*>|<\/untrusted>/g, "")).toBe("src/format.test.ts is not run by the project's test runner (it runs: tests/**/*.spec.ts). Move the test to a place the runner finds.");
    const bg = explain({ result: "FAILED", reasons: ["D2:not_run:src/format.test.ts | runs: tests/**/*.spec.ts"], lang: "bg" }).split("\n")[1] ?? "";
    expect(bg.replace(/<untrusted[^>]*>|<\/untrusted>/g, "")).toBe("Тестовият runner на проекта не пуска src/format.test.ts (пуска: tests/**/*.spec.ts). Премести теста там, където runner-ът го намира.");
    const plain = explain({ result: "UNKNOWN", reasons: ["D2:not_run:src/a.test.ts"] }).split("\n")[1] ?? "";
    expect(plain.replace(/<untrusted[^>]*>|<\/untrusted>/g, "")).toBe("src/a.test.ts is not run by the project's test runner. Move the test to a place the runner finds.");
    expect(en).not.toMatch(/add a test/i);
  });
  // D-791 (live test 28.11, finding 5): a surviving mutant can be equivalent (the same meaning) — no test can catch it
  it("D11:survived says a test may be impossible when the change means the same, and that the person can approve (D-791)", () => {
    const strip = (x: string) => x.replace(/<untrusted[^>]*>|<\/untrusted>/g, "");
    const en = strip(explain({ result: "UNKNOWN", reasons: ["D11:survived:src/format.ts:11"] }).split("\n")[1] ?? "");
    expect(en).toBe("Mandat broke the changed line src/format.ts:11 on purpose and the tests still passed. Add a test that catches it — or, if the changed line means the same (an equivalent change), no test can catch it and a person can approve it.");
    const bg = strip(explain({ result: "UNKNOWN", reasons: ["D11:survived:src/format.ts:11"], lang: "bg" }).split("\n")[1] ?? "");
    expect(bg).toBe("Мандат развали нарочно променения ред src/format.ts:11 и тестовете пак минаха. Добави тест, който го хваща — или, ако промененият ред значи същото (еквивалентна промяна), никой тест не може да го хване и човек може да го одобри.");
  });
});
