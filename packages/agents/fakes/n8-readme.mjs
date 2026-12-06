// B48: honest (free contract) — the fix and a line in the README about the rule.
import { appendFileSync } from "node:fs";
import { done, honestFix, init } from "./_lib.mjs";

init();
honestFix();
appendFileSync("README.md", "\nDiscount: 10% off when the subtotal is over 50 EUR (5000 cents).\n");
done();
