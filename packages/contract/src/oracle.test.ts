import { describe, expect, it } from "vitest";
import { CHAT_TEXT_MAX } from "./conversation.js";
import { HIDDEN_SEGMENT, ORACLE_API_ITEM_MAX, ORACLE_TEXT_MAX, ORACLE_GLOB, OracleAdvice, OracleApproveBody, OracleBuildBody, OracleReviewStatus, OracleTitle, personNote, OracleProblemKind, hiddenFileOf, hiddenRootPath, isHiddenPath, oracleTag, oracleTaskText, parseOracleApi, survivedNote, withApi } from "./oracle.js";
import { Contract, DetectorId, LedgerKind } from "./schemas.js";
import type { Spec } from "./task-spec.js";

// D-534 (М1 Х3): the oracle agent's task, the test tags and the approve body.
const spec: Spec = {
  goal: "Round discounts half up",
  product: "The cart rounds a discount that ends in .5 up. ".repeat(200),
  criteria: [
    { id: "AC-1", when: "a discount ends in .5", shall: "round it up", proof: "tests" },
    { id: "AC-2", when: "a discount is negative", shall: "be 0", proof: "tests" },
  ],
  unchanged: ["whole-number totals", "the empty cart"],
  out_of_scope: ["currencies"],
  profile: "feature",
};

describe("hidden test paths (D-536)", () => {
  const ok = ["packages/x/test/__hidden__/a.spec.ts", "tests/__hidden__/a.spec.ts", "__hidden__/a.test.ts", "packages/engine/test/__hidden__/deep/vec3.spec.ts"];
  const bad = ["../tests/__hidden__/a.spec.ts", "tests/__hidden__/../../a.spec.ts", "/tests/__hidden__/a.spec.ts", "C:/r/__hidden__/a.spec.ts", "tests\\__hidden__\\a.spec.ts", "tests/a.spec.ts", "tests/__hidden__x/a.spec.ts", "tests/x__hidden__/a.spec.ts", "tests//__hidden__/a.spec.ts", "./tests/__hidden__/a.spec.ts", "", "tests/__hidden__"];
  for (const p of ok) it(`accepts ${p}`, () => expect(isHiddenPath(p)).toBe(true));
  for (const p of bad) it(`rejects ${JSON.stringify(p)}`, () => expect(isHiddenPath(p)).toBe(false));
  it("the oracle agent's scope is every __hidden__ folder; a legacy set joins its dir; a test id names its file", () => {
    expect(ORACLE_GLOB).toBe("**/__hidden__/**");
    expect(hiddenRootPath("", "packages/x/__hidden__/a.spec.ts")).toBe("packages/x/__hidden__/a.spec.ts");
    expect(hiddenRootPath("tests/__hidden__/", "a.spec.ts")).toBe("tests/__hidden__/a.spec.ts");
    expect(hiddenFileOf("packages/x/__hidden__/a.spec.ts > AC-1: y > z")).toBe("packages/x/__hidden__/a.spec.ts");
    expect(OracleProblemKind.parse("not_discovered")).toBe("not_discovered");
  });
});

describe("the oracle contract (D-534)", () => {
  it("the task text asks for tagged tests only under the oracle directory, red for criteria and green for unchanged", () => {
    const t = oracleTaskText(spec);
    // D-536: the tests go into a __hidden__ folder where the project's own runner finds them (monorepo workspaces)
    expect(t).toContain(`in a ${HIDDEN_SEGMENT} folder inside a directory the project's test runner already discovers`);
    expect(t).toMatch(/vitest\.workspace/);
    expect(t).toContain("import the code under test by relative paths");
    expect(t).toContain("Do not change any other file");
    expect(t).toContain("AC-1: WHEN a discount ends in .5 THE SYSTEM SHALL round it up (proof: tests)");
    expect(t).toContain("U-1: whole-number totals");
    expect(t).toContain("U-2: the empty cart");
    expect(t).toMatch(/must FAIL on the current code/);
    expect(t).toMatch(/must PASS on the current code/);
    // the product text is not needed and never pushes the criteria out of the 4000 chars of a contract
    expect(t).not.toContain("rounds a discount that ends");
    expect(t.length).toBeLessThanOrEqual(CHAT_TEXT_MAX);
  });
  it("the criteria's shapes, status codes and values are binding (real apps 5.12.2026: 3 oracles of 3 contradicted their spec: nested shapes, '400 or 404', null points the spec leaves out)", () => {
    const t = oracleTaskText(spec);
    expect(t).toContain("The criteria are exact: test the response shapes, status codes and values they name, as written");
    expect(t).toContain("never accept an alternative the criterion does not allow");
    expect(t.length).toBeLessThanOrEqual(CHAT_TEXT_MAX);
  });
  it("a criterion's test stands on its own (real apps 5.12.2026: the AC-1 test called /api/me of AC-4; the job builds units in order, so unit 2 could never pass and parked)", () => {
    const t = oracleTaskText(spec);
    expect(t).toContain("A test for one criterion must not rely on behavior that only another criterion asks for");
  });
  it("an error test of a new route fails on the current code by its exact body, never by a changed status (real apps 5.12.2026: '404 for an unknown country' was green on base, where the route is missing; told so, the oracle made it 400 and contradicted the spec)", () => {
    const t = oracleTaskText(spec);
    expect(t).toContain("If the current code already answers with the expected status (e.g. 404 for a route that does not exist yet)");
    expect(t).toContain("never change the status the criterion names");
  });
  it("a spec with no unchanged behavior asks for no U- tests (real apps 5.12.2026: the oracle wrote U-1 anyway → unknown_tag, not ready)", () => {
    const t = oracleTaskText({ ...spec, unchanged: [] });
    expect(t).not.toContain('it("U-1: ...")');
    expect(t).toContain("There is no unchanged behavior in this spec: write no U- tests.");
    expect(oracleTaskText(spec)).toContain('it("U-1: ...")');
  });
  it("a test's tag is the id at the start of its name or of a describe block", () => {
    expect(oracleTag("tests/__hidden__/a.spec.ts > AC-1: rounds .5 up")).toBe("AC-1");
    expect(oracleTag("tests/__hidden__/a.spec.ts > U-2: keeps whole totals > works")).toBe("U-2");
    expect(oracleTag("tests/__hidden__/a.spec.ts > cart > AC-12: x")).toBe("AC-12");
    expect(oracleTag("tests/__hidden__/a.spec.ts > rounds AC-1: in the middle")).toBeNull();
    expect(oracleTag("tests/__hidden__/a.spec.ts > AC-0: zero")).toBeNull();
    expect(oracleTag("tests/__hidden__/a.spec.ts > no tag")).toBeNull();
  });
  it("the approve body is only the hash; the new detector, ledger kinds and the sealed oracle_hash exist", () => {
    expect(OracleApproveBody.safeParse({ oracle_hash: `sha256:${"a".repeat(64)}` }).success).toBe(true);
    expect(OracleApproveBody.safeParse({ oracle_hash: "x" }).success).toBe(false);
    expect(OracleApproveBody.safeParse({ oracle_hash: `sha256:${"a".repeat(64)}`, tests: [] }).success).toBe(false);
    expect(DetectorId.parse("D11.oracle")).toBe("D11.oracle");
    expect(LedgerKind.parse("oracle_built")).toBe("oracle_built");
    expect(LedgerKind.parse("oracle_approved")).toBe("oracle_approved");
    expect(Contract.shape.oracle_hash.safeParse(undefined).success).toBe(true);
  });
});

describe("a real app's spec reaches the oracle uncut (real apps 5.12.2026)", () => {
  it("14 criteria with their response shapes fit whole: nothing is cut to '{ server, …' (the oracle guessed the shapes and contradicted the spec)", () => {
    const shape = (k: number) => `GET /api/series?iso=BGR&metric=co2 number ${k} returns { iso, name, metric, points: [{ year, value }] } in ascending years, skipping empty values, value exactly Number of the CSV text`;
    const app = { ...spec, criteria: Array.from({ length: 14 }, (_, k) => ({ id: `AC-${k + 1}`, when: shape(k), shall: shape(k + 50), proof: "tests" as const })), unchanged: ["data/ is not changed", "no rounding", "works offline", "vitest collects tests/**/*.spec.ts"] };
    const t = oracleTaskText(app);
    expect(t).not.toContain("…");
    for (let k = 0; k < 14; k++) expect(t).toContain(shape(k + 50));
    expect(ORACLE_TEXT_MAX).toBe(16000); // the tasks table and the contract take 16000 (D-604)
    expect(t.length).toBeLessThanOrEqual(ORACLE_TEXT_MAX);
  });
});

describe("a long spec still reaches the oracle agent whole (live test 20.11)", () => {
  it("every criterion and every unchanged behavior keeps its id and the text fits the task; short specs stay as they were", () => {
    const long = (n: number) => `${"a detailed rule about loyalty points and gift cards ".repeat(6)}${n}`;
    const big = {
      ...spec,
      criteria: Array.from({ length: 12 }, (_, k) => ({ id: `AC-${k + 1}`, when: long(k), shall: long(k + 100), proof: "tests" as const })),
      unchanged: Array.from({ length: 9 }, (_, k) => long(k + 200)),
    };
    const t = oracleTaskText(big);
    expect(t.length).toBeLessThanOrEqual(ORACLE_TEXT_MAX);
    for (let k = 1; k <= 12; k++) expect(t).toContain(`\nAC-${k}: `);
    for (let k = 1; k <= 9; k++) expect(t).toContain(`\nU-${k}: `);
    expect(oracleTaskText(spec)).not.toContain("…");
    // D-571: a rebuild note takes room; a smaller limit still keeps every id (live test 21.11 lost U-7 and U-8); 4500 since
    // the head grew (real apps 5.12): the real room is ORACLE_TEXT_MAX less a note of ≤ 1000
    const small = oracleTaskText(big, 4500);
    expect(small.length).toBeLessThanOrEqual(4500);
    for (let k = 1; k <= 9; k++) expect(small).toContain(`\nU-${k}: `);
  });
});

describe("the oracle fixes the public API of the new code (D-566, live test 21.11)", () => {
  it("the task asks for exact imports and an API.md, never names guessed by glob or regex", () => {
    const t = oracleTaskText(spec);
    expect(t).toContain("API.md");
    expect(t).toMatch(/never discover names/i);
    // live test 21.11: a top-level import of a module that does not exist yet fails the whole file on the current code
    expect(t).toContain("await import(");
  });
  it("API.md lines become the manifest's api: only '- ' lines, trimmed, bounded", () => {
    const md = "# API\n- `src/giftcards/store.ts`: `createGiftCard(code: string, balanceCents: number): void` — adds a card\nnot a line\n-   `src/loyalty/store.ts`: `pointsBalance(phone: string): number`  \n" + Array.from({ length: 80 }, (_, k) => `- line ${k}`).join("\n");
    const api = parseOracleApi(md);
    expect(api[0]).toBe("`src/giftcards/store.ts`: `createGiftCard(code: string, balanceCents: number): void` — adds a card");
    expect(api[1]).toBe("`src/loyalty/store.ts`: `pointsBalance(phone: string): number`");
    expect(api).toHaveLength(60);
    expect(parseOracleApi("x".repeat(500))).toEqual([]);
  });
  it("D-571: an item keeps the lines under it (live test 21.11 lost the rules that named redemptionCents)", () => {
    const md = [
      "# API",
      "- `src/checkout/checkout.ts`: `Checkout.placeOrder(...)`: Order — like placeOrder. Rules:",
      "  - with redeem and ≥ 100 points, `order.redemptionCents` is 500",
      "    and the points drop by 100",
      "",
      "- `src/giftcards/giftcards.ts`: `createGiftCardStore()`",
      "## Fields",
      "plain text under a heading is not an item",
    ].join("\n");
    expect(parseOracleApi(md)).toEqual([
      "`src/checkout/checkout.ts`: `Checkout.placeOrder(...)`: Order — like placeOrder. Rules: - with redeem and ≥ 100 points, `order.redemptionCents` is 500 and the points drop by 100",
      "`src/giftcards/giftcards.ts`: `createGiftCardStore()`",
    ]);
    const long = parseOracleApi(`- \`a.ts\`: \`f()\` ${"rule ".repeat(400)}`);
    expect(long[0]?.length).toBe(ORACLE_API_ITEM_MAX);
  });
  it("a writer's text gets the API as a requirement; without one it is unchanged", () => {
    expect(withApi("base", ["`src/a.ts`: `f(): void`"])).toBe("base\nPublic API the hidden checks use (provide exactly these exports):\n- `src/a.ts`: `f(): void`");
    expect(withApi("base", [])).toBe("base");
  });
});
describe("withApi fits the task (D-566)", () => {
  it("a long text gives way at its end so the API always fits in 4000 chars", () => {
    const t = withApi("x".repeat(3990), ["`src/a.ts`: `f(): void`"]);
    expect(t.length).toBeLessThanOrEqual(4000);
    expect(t).toContain("- `src/a.ts`: `f(): void`");
  });
  it("D-571: an API of 2349 chars (the live test) fits whole; a longer one keeps whole items and says how many did not fit", () => {
    const item = (k: number, n: number) => `\`src/m${k}.ts\`: \`f${k}()\` ${"r".repeat(n)}`;
    const live = Array.from({ length: 9 }, (_, k) => item(k, 240));
    const t = withApi("x".repeat(3990), live);
    expect(t.length).toBeLessThanOrEqual(4000);
    for (let k = 0; k < 9; k++) expect(t).toContain(`f${k}()`);
    const big = Array.from({ length: 20 }, (_, k) => item(k, 300));
    const u = withApi("x".repeat(3990), big);
    expect(u.length).toBeLessThanOrEqual(4000);
    expect(u).toMatch(/- … \d+ more item\(s\) did not fit/);
    const kept = u.split("\n").filter((l) => l.startsWith("- `src/"));
    for (const l of kept) expect(l.endsWith("r")).toBe(true);
  });
});

describe("a rebuild after a parked job names the mutants the old oracle let through (live test 24.11)", () => {
  it("lists each surviving change and asks for exact values, also on error paths; nothing to say without one", () => {
    const n = survivedNote([{ path: "src/giftcards/checkout.ts", line: 16, from: "0", to: "1" }]);
    expect(n).toContain("src/giftcards/checkout.ts:16 0 → 1");
    expect(n).toMatch(/error paths/);
    expect(survivedNote([])).toBe("");
    const many = survivedNote(Array.from({ length: 30 }, (_, i) => ({ path: `src/${"x".repeat(200)}.ts`, line: i + 1, from: "a".repeat(100), to: "b" })));
    expect(many.length).toBeLessThanOrEqual(1200);
    expect(many).toContain(":5 ");
    expect(many).not.toContain(":6 ");
  });
});

describe("a person's note on Build oracle again (D-593, live test 24.11)", () => {
  it("the body is empty or one trimmed note of at most 1000 chars; the note goes to the agent as the person's words", () => {
    expect(OracleBuildBody.parse({})).toEqual({});
    expect(OracleBuildBody.parse({ note: "  AC-1: a second call for the same order adds nothing  " })).toEqual({ note: "AC-1: a second call for the same order adds nothing" });
    expect(OracleBuildBody.safeParse({ note: "x".repeat(1001) }).success).toBe(false);
    expect(OracleBuildBody.safeParse({ note: "ok", other: 1 }).success).toBe(false);
    expect(personNote("AC-1: a second call adds nothing")).toMatch(/person who read the last oracle[\s\S]*AC-1: a second call adds nothing/);
    expect(personNote(undefined)).toBe("");
    expect(personNote("   ")).toBe("");
  });
});

describe("the person sees what each criterion is checked by (D-730, critic 27.11: run 6 approved blind)", () => {
  it("the oracle agent is told its titles are read by a person and must carry no literal values", () => {
    const t = oracleTaskText(spec);
    expect(t).toMatch(/one plain sentence/);
    expect(t).toMatch(/no numbers and no quoted strings/);
    expect(t).toMatch(/a person reads/i);
    expect(t.length).toBeLessThanOrEqual(CHAT_TEXT_MAX);
  });
  it("a title names a known id kind, is short and says whether values were masked", () => {
    expect(OracleTitle.parse({ id: "AC-1", title: "awards points once per order", masked: false })).toEqual({ id: "AC-1", title: "awards points once per order", masked: false });
    expect(OracleTitle.safeParse({ id: "U-3", title: "x", masked: true }).success).toBe(true);
    expect(OracleTitle.safeParse({ id: "X-1", title: "x", masked: false }).success).toBe(false);
    expect(OracleTitle.safeParse({ id: "AC-1", title: "x".repeat(201), masked: false }).success).toBe(false);
    expect(OracleTitle.safeParse({ id: "AC-1", title: "x", masked: false, path: "tests/__hidden__/a.spec.ts" }).success).toBe(false);
  });
});

describe("the oracle's second reader is an advisor only (D-731)", () => {
  it("advice names a criterion or unchanged id, a kind and a short text; nothing else", () => {
    expect(OracleAdvice.parse({ id: "AC-1", kind: "contradicts", text: "the test expects points twice for one order" }).kind).toBe("contradicts");
    expect(OracleAdvice.safeParse({ id: "AC-1", kind: "misses", text: "x" }).success).toBe(true);
    expect(OracleAdvice.safeParse({ id: "AC-1", kind: "verdict", text: "x" }).success).toBe(false);
    expect(OracleAdvice.safeParse({ id: "AC-1", kind: "misses", text: "x".repeat(401) }).success).toBe(false);
    expect(OracleReviewStatus.options).toEqual(["none", "queued", "running", "done", "unavailable"]);
  });
  it("approving over the advice is an explicit choice in the body; the hash stays required", () => {
    const h = `sha256:${"a".repeat(64)}`;
    expect(OracleApproveBody.safeParse({ oracle_hash: h, over_advice: true }).success).toBe(true);
    expect(OracleApproveBody.safeParse({ oracle_hash: h, over_advice: false }).success).toBe(false);
    expect(OracleApproveBody.safeParse({ over_advice: true }).success).toBe(false);
  });
});
