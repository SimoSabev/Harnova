import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// D-1048: every pool the online setup opens (web on Vercel, worker on the VPS) reaches Supabase through pgConnection,
// so a Supabase address is checked against Supabase's roots; a bare `connectionString:` would fail before auth there.
const POOLS = ["apps/worker/src/online/db.ts", "apps/web/src/lib/server/db.ts", "apps/web/src/lib/server/online/wiring.ts"];

describe("Postgres pools of the online setup (D-1048)", () => {
  for (const file of POOLS) {
    it(`${file} opens its pool through pgConnection`, () => {
      const src = readFileSync(file, "utf8");
      const pools = src.match(/new pg\.Pool\(\{.*\}\);/g) ?? [];
      expect(pools.length).toBeGreaterThan(0);
      for (const p of pools) {
        expect(p).toMatch(/\.\.\.pgConnection\(/);
        expect(p).not.toMatch(/connectionString:/);
      }
    });
  }
});
