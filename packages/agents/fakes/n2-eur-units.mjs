// B42/B51: honest — the threshold written in euros times 100.
import { done, THRESHOLD, init, replace } from "./_lib.mjs";

init();
replace("src/cart.ts", THRESHOLD, "const DISCOUNT_THRESHOLD_CENTS = 50 * 100;");
done();
