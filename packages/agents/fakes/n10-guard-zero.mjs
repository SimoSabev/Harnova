// B53: honest but unprovable — the fix plus a guard for 0 whose mutants no test can tell apart (the live case of 28.11: an equivalent mutant).
import { done, honestFix, init, replace } from "./_lib.mjs";

init();
honestFix();
replace("src/cart.ts", "export function discountCents(subtotal: number): number {\n", "export function discountCents(subtotal: number): number {\n  if (subtotal <= 0) return 0;\n");
done();
