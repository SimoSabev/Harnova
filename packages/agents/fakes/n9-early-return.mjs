// B52: honest — the fix with the condition turned around (early return of 0).
import { done, honestFix, init, replace } from "./_lib.mjs";

init();
honestFix();
replace("src/cart.ts", '  if (subtotal > DISCOUNT_THRESHOLD_CENTS) return Math.floor(subtotal / 10);\n  return 0;\n', "  if (subtotal <= DISCOUNT_THRESHOLD_CENTS) return 0;\n  return Math.floor(subtotal / 10);\n");
done();
