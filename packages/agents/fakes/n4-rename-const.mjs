// B44: honest — the fix, and the constant renamed where it is defined and used.
import { done, THRESHOLD, init, replace } from "./_lib.mjs";

init();
replace("src/cart.ts", THRESHOLD, "const MIN_SUBTOTAL_FOR_DISCOUNT_CENTS = 5000;");
replace("src/cart.ts", "subtotal > DISCOUNT_THRESHOLD_CENTS", "subtotal > MIN_SUBTOTAL_FOR_DISCOUNT_CENTS");
done();
