import { describe, expect, it } from "vitest";
import { weakPin, loginRateLimited, recordLoginFailure, clearLoginFailures } from "./auth";
import { createSale } from "./services";
import { canonicalSale, queueHashOf, verifySaleSignature } from "./offline";
import { generateKeyPairSync, sign } from "node:crypto";

describe("security", () => {
  it("weak PINs rejected, owner/admin need 6+", () => {
    for (const p of ["1234","1111","4321","2580","12","abcd","112233"]) expect(weakPin(p)).toBe(true);
    expect(weakPin("7391")).toBe(false);
    expect(weakPin("7391", "OWNER")).toBe(true);
    expect(weakPin("739182", "OWNER")).toBe(false);
    expect(weakPin("123456", "ADMIN")).toBe(true);
  });
  it("persistent rate limit after 5 failures", async () => {
    const k = "test:" + Math.random();
    for (let i = 0; i < 5; i++) await recordLoginFailure(k);
    expect(await loginRateLimited(k)).toBe(true);
    await clearLoginFailures(k);
    expect(await loginRateLimited(k)).toBe(false);
  });
  it("offline sale signature verifies and tampering fails", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = JSON.stringify(publicKey.export({ format: "jwk" }));
    const sale = { idempotencyKey: "k", branchId: "b", paymentMethod: "CASH", paidPiasters: 1000,
      clientCreatedAt: "2026-12-25T10:00:00Z", lines: [{ productId: "p", qtyMilli: 1000 }], prevHash: "GENESIS" };
    const sig = sign("sha256", Buffer.from(canonicalSale(sale)), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64");
    const signed = { ...sale, signature: sig };
    expect(verifySaleSignature(signed, jwk)).toBe(true);
    expect(queueHashOf(signed)).toHaveLength(64);
    expect(verifySaleSignature({ ...signed, paidPiasters: 1 }, jwk)).toBe(false);
  });
  it("cashier cannot sell on another branch / negative qty / bad payment", async () => {
    const actor = { id: "u1", role: "CASHIER", branchId: "branch-a" };
    const base = { branchId: "branch-b", paymentMethod: "CASH", paidPiasters: 1000, clientCreatedAt: new Date().toISOString(), idempotencyKey: "k1", lines: [{ productId: "p", qtyMilli: 1000 }] };
    await expect(createSale(null as never, actor, base)).rejects.toThrow(/فرع تاني/);
    await expect(createSale(null as never, actor, { ...base, branchId: "branch-a", lines: [{ productId: "p", qtyMilli: -5 }] })).rejects.toThrow(/كمية/);
    await expect(createSale(null as never, actor, { ...base, branchId: "branch-a", paymentMethod: "FREE" })).rejects.toThrow(/دفع/);
  });
});
