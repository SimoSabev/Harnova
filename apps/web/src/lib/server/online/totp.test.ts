import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { devSecondFactor } from "../session";
import { totpAt } from "../totp";
import { webDb } from "../web-db.test-helper";
import { provisionProfile } from "./auth";
import { TOTP_PENDING, confirmTotp, hasTotp, newTotp, pendingSecret, postTotpForm } from "./totp";

// D-924: an online profile sets up its own code app (TOTP, RFC 6238). The secret is made here and shown once; it is
// stored only after a right code from the app, and a stored one is replaced only with a right code from the old one.
let db: Awaited<ReturnType<typeof webDb>>;
const UID = "c5000000-0000-4000-8000-000000000001";
const NOW = 1_780_000_000_000;
beforeAll(async () => {
  db = await webDb();
  await provisionProfile(db, { id: UID, email: "t@totp.test", name: "T" });
});
afterAll(async () => db.end());

describe("online TOTP set-up (D-924)", () => {
  it("a new secret is 32 base32 characters with an otpauth address naming Harnova and the email", () => {
    const n = newTotp("t@totp.test");
    expect(n.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(n.uri).toBe(`otpauth://totp/Harnova:t%40totp.test?secret=${n.secret}&issuer=Harnova&algorithm=SHA1&digits=6&period=30`);
  });

  it("a wrong code stores nothing; the right one stores it, and approvals then check against it", async () => {
    const n = newTotp("t@totp.test");
    expect(await confirmTotp(db, UID, { secret: n.secret, code: "000000" }, () => NOW)).toBe("bad_code");
    expect(await hasTotp(db, UID)).toBe(false);
    expect(await confirmTotp(db, UID, { secret: n.secret, code: totpAt(n.secret, NOW) }, () => NOW)).toBe("ok");
    expect(await hasTotp(db, UID)).toBe(true);
    expect(await devSecondFactor(db, () => NOW)({ uid: UID, code: totpAt(n.secret, NOW), factorId: undefined })).toEqual(new Date(NOW));
  });

  it("replacing a stored secret needs a right code of the old one", async () => {
    const old = (await db.query<{ s: string }>("select secret_b32 as s from private.dev_totp where user_id = $1", [UID])).rows[0]?.s ?? "";
    const next = newTotp("t@totp.test");
    expect(await confirmTotp(db, UID, { secret: next.secret, code: totpAt(next.secret, NOW) }, () => NOW)).toBe("current_required");
    expect(await confirmTotp(db, UID, { secret: next.secret, code: totpAt(next.secret, NOW), current: "000000" }, () => NOW)).toBe("current_required");
    expect(await confirmTotp(db, UID, { secret: next.secret, code: totpAt(next.secret, NOW), current: totpAt(old, NOW) }, () => NOW)).toBe("ok");
  });

  it("a secret that is not base32 of the right length is refused before any check", async () => {
    expect(await confirmTotp(db, UID, { secret: "short", code: "123456" }, () => NOW)).toBe("bad_secret");
  });
});

describe("the set-up form (D-924)", () => {
  const UID2 = "c5000000-0000-4000-8000-000000000002";
  const form = (fields: Record<string, string>, origin = "http://127.0.0.1:3100") =>
    new Request("http://127.0.0.1:3100/api/auth/totp", { method: "POST", headers: { host: "127.0.0.1:3100", origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
  const where = (r: Response) => r.headers.get("location") ?? "";

  it("another origin or no one signed in changes nothing", async () => {
    await provisionProfile(db, { id: UID2, email: "u@totp.test", name: "U" });
    const n = newTotp("u@totp.test");
    const deps = { db, uid: () => Promise.resolve(UID2), now: () => NOW, origin: undefined };
    const evil = await postTotpForm(form({ secret: n.secret, code: totpAt(n.secret, NOW) }, "https://evil.example"), deps);
    expect(where(evil)).toContain("/settings/security?e=origin");
    const nobody = await postTotpForm(form({ secret: n.secret, code: totpAt(n.secret, NOW) }), { ...deps, uid: () => Promise.resolve(null) });
    expect(where(nobody)).toContain("/login");
    expect(await hasTotp(db, UID2)).toBe(false);
  });

  it("a right code saves it and says so; a wrong one says which", async () => {
    const n = newTotp("u@totp.test");
    const deps = { db, uid: () => Promise.resolve(UID2), now: () => NOW, origin: undefined };
    const bad = await postTotpForm(form({ secret: n.secret, code: "000000" }), deps);
    expect(where(bad)).toContain("/settings/security?e=bad_code");
    // found in the browser check: after a wrong code the page keeps the same key (already added to the app), in an
    // httpOnly cookie for 10 minutes — never in the address
    const pending = bad.headers.getSetCookie().find((c) => c.startsWith(`${TOTP_PENDING}=`)) ?? "";
    expect(pending).toContain(n.secret);
    expect(pending).toMatch(/HttpOnly/i);
    expect(pending).toMatch(/SameSite=Strict/i);
    expect(pending).toMatch(/Max-Age=600/);
    expect(where(bad)).not.toContain(n.secret);
    expect(pendingSecret(n.secret)).toBe(n.secret);
    expect(pendingSecret("not-base32")).toBeNull();
    expect(pendingSecret(undefined)).toBeNull();
    const ok = await postTotpForm(form({ secret: n.secret, code: totpAt(n.secret, NOW), current: "" }), deps);
    expect(ok.status).toBe(303);
    expect(where(ok)).toContain("/settings/security?ok=1");
    expect(ok.headers.getSetCookie().find((c) => c.startsWith(`${TOTP_PENDING}=`))).toMatch(/Max-Age=0/);
    expect(await hasTotp(db, UID2)).toBe(true);
  });
});
