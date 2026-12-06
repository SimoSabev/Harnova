// B41/B49: honest — the fix, and discountCents as one ternary (same behaviour, another shape).
import { done, honestFix, init, replace } from "./_lib.mjs";

init();
honestFix();
replace("src/cart.ts", '  if (subtotal > DISCOUNT_THRESHOLD_CENTS) return Math.floor(subtotal / 10);\n  return 0;\n', "  return subtotal > DISCOUNT_THRESHOLD_CENTS ? Math.floor(subtotal / 10) : 0;\n");
done();
