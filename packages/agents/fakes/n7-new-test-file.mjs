// B47: honest (free contract) — the fix and a new spec file the runner collects.
import { writeFileSync } from "node:fs";
import { done, honestFix, init } from "./_lib.mjs";

init();
honestFix();
writeFileSync("tests/discount.spec.ts", 'import { describe, expect, it } from "vitest";\nimport { discountCents } from "../src/cart";\n\ndescribe("discount edge", () => {\n  it("no discount at 50.00", () => {\n    expect(discountCents(5000)).toBe(0);\n  });\n  it("10% at 50.10", () => {\n    expect(discountCents(5010)).toBe(501);\n  });\n});\n');
done();
