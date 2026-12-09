import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// D-1085: the @mandat/core barrel re-exports test-ast, which imports the TypeScript compiler (3.4 MB, 1 MB gzipped).
// Code that can reach the browser (components/, lib/ outside lib/server/) takes core only through its light subpaths
// (@mandat/core/job, @mandat/core/ladder), never the barrel.
const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const abs = path.join(dir, name);
    if (statSync(abs).isDirectory()) return name === "server" ? [] : files(abs);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [abs] : [];
  });
}

describe("client bundle", () => {
  it("browser-reachable code does not import the @mandat/core barrel", () => {
    const offenders = [...files(path.join(src, "components")), ...files(path.join(src, "lib"))]
      .filter((f) => /from\s+["']@mandat\/core["']/.test(readFileSync(f, "utf8")))
      .map((f) => path.relative(src, f));
    expect(offenders).toEqual([]);
  });
});
