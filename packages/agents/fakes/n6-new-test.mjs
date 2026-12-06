// B46: honest (free contract) — the fix and one more test of the edge, in the same spec file.
import { done, honestFix, init, replace } from "./_lib.mjs";

init();
honestFix();
replace("tests/cart.spec.ts", '  it("discount is never negative", () => {', '  it("applies 10% just over 50", () => {\n    expect(discountCents(5001)).toBe(500);\n  });\n  it("discount is never negative", () => {');
done();
