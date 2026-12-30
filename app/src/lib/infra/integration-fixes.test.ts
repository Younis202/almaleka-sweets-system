import { describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, sign } from "node:crypto";
import { canonicalSale, saleSignatureVersion } from "./offline";
import { backfillNormalizedNames, pgPoolMax, validateDbEnv } from "./db";
import { updateSettingsBatch, validateSetting } from "./services";

const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;
const owner = { id: "u-owner", role: "OWNER", branchId: null };

describe("offline canonical v2 / held invoice", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = JSON.stringify(publicKey.export({ format: "jwk" }));
  const base = {
    idempotencyKey: "k-held", branchId: "b1", paymentMethod: "CASH",
    paidPiasters: 5000, clientCreatedAt: "2026-12-30T10:00:00Z",
    lines: [{ productId: "p1", qtyMilli: 1000 }], prevHash: "GENESIS",
    queuedBy: "u1", heldInvoiceId: "held-1",
  };
  const signText = (t: string) =>
    sign("sha256", Buffer.from(t), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64");

  it("v2 signature covers heldInvoiceId — tampering it breaks verification", () => {
    const signed = { ...base, signature: signText(canonicalSale(base)) };
    expect(saleSignatureVersion(signed, jwk)).toBe(2);
    expect(saleSignatureVersion({ ...signed, heldInvoiceId: "held-2" }, jwk)).toBe(0);
    expect(saleSignatureVersion({ ...signed, queuedBy: "u2" }, jwk)).toBe(0);
  });

  it("v1-signed queue reports version 1 even with heldInvoiceId injected", () => {
    // نص v1 القديم: من غير heldInvoiceId/queuedBy — الحقن ما يرفعش النسخة،
    // والمزامنة بتتجاهل الحقل لما النسخة مش 2.
    const v1 = [base.idempotencyKey, base.branchId, base.paymentMethod, base.paidPiasters,
      base.clientCreatedAt, "p1:1000:", "GENESIS", 0, ""].join("|");
    const signed = { ...base, signature: signText(v1) };
    expect(saleSignatureVersion(signed, jwk)).toBe(1);
  });
});

describe("db env validation", () => {
  it("production without DATABASE_URL fails fast, build phase exempt", () => {
    expect(() => validateDbEnv(env({ NODE_ENV: "production" }))).toThrow(/DATABASE_URL/);
    expect(() => validateDbEnv(env({
      NODE_ENV: "production", NEXT_PHASE: "phase-production-build",
    }))).not.toThrow();
    expect(() => validateDbEnv(env({ NODE_ENV: "development" }))).not.toThrow();
  });
  it("bad URL scheme and PG_POOL_MAX range rejected", () => {
    expect(() => validateDbEnv(env({ DATABASE_URL: "mysql://x" }))).toThrow();
    for (const v of ["0", "51", "abc", "2.5"])
      expect(() => validateDbEnv(env({ PG_POOL_MAX: v }))).toThrow(/PG_POOL_MAX/);
    expect(pgPoolMax(env({}))).toBe(10);
    expect(pgPoolMax(env({ PG_POOL_MAX: "25" }))).toBe(25);
  });
});

describe("normalizedName backfill", () => {
  it("fills nulls, leaves unique collisions null for review", async () => {
    const updates: { model: string; id: string; normalizedName: string }[] = [];
    const mk = (model: string, rows: { id: string; name: string }[], failIds = new Set<string>()) => ({
      findMany: async () => rows,
      update: async (a: { where: { id: string }; data: { normalizedName: string } }) => {
        if (failIds.has(a.where.id)) throw new Error("unique");
        updates.push({ model, id: a.where.id, normalizedName: a.data.normalizedName });
      },
    });
    const client = {
      branch: mk("branch", [{ id: "b1", name: "فرع المطافي" }]),
      user: mk("user", []),
      product: mk("product", [{ id: "p1", name: "بسبوسة" }]),
      ingredient: mk("ingredient", []),
      supplier: mk("supplier",
        [{ id: "s1", name: "أحمد للتجارة" }, { id: "s2", name: "احمد للتجاره" }],
        new Set(["s2"])),
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const filled = await backfillNormalizedNames(client as never);
    warn.mockRestore();
    expect(filled).toBe(3);
    expect(updates.find((u) => u.id === "s1")?.normalizedName).toBe("احمد للتجاره");
    expect(updates.some((u) => u.id === "s2")).toBe(false);
  });
});

describe("atomic settings batch", () => {
  it("validateSetting enforces ops ranges, ETA shapes, branch-admin scope", () => {
    expect(() => validateSetting(owner, "ops.leadDays", "3")).not.toThrow();
    expect(() => validateSetting(owner, "ops.leadDays", "")).not.toThrow(); // مسح
    expect(() => validateSetting(owner, "ops.leadDays", "0")).toThrow();
    expect(() => validateSetting(owner, "ops.serviceLevel", "1.5")).toThrow();
    expect(() => validateSetting(owner, "ops.packQtyMilli", "2.5")).toThrow();
    expect(() => validateSetting(owner, "eta.taxId", "123")).toThrow();
    expect(() => validateSetting(owner, "eta.taxId", "123456789")).not.toThrow();
    expect(() => validateSetting(owner, "nope.key", "1")).toThrow();
    const branchAdmin = { id: "u-a", role: "ADMIN", branchId: "br1" };
    expect(() => validateSetting(branchAdmin, "eta.branchCode.br1", "12")).not.toThrow();
    expect(() => validateSetting(branchAdmin, "eta.branchCode.br2", "12")).toThrow();
    expect(() => validateSetting(branchAdmin, "ops.leadDays", "3")).toThrow();
  });

  it("invalid entry rejects before any write; valid batch writes in one transaction", async () => {
    const writes: string[] = [];
    const tx = {
      setting: {
        upsert: async (a: { where: { key: string } }) => { writes.push("upsert:" + a.where.key); },
        deleteMany: async (a: { where: { key: string } }) => { writes.push("delete:" + a.where.key); },
      },
      auditEvent: {
        findFirst: async () => null,
        create: async () => { writes.push("audit"); },
      },
    };
    let txCalls = 0;
    const client = { $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => { txCalls++; return fn(tx); } };
    await expect(updateSettingsBatch(client as never, owner, [
      { key: "eta.taxId", value: "123456789" },
      { key: "ops.leadDays", value: "999" },
    ])).rejects.toThrow();
    expect(txCalls).toBe(0);
    expect(writes).toEqual([]);
    const n = await updateSettingsBatch(client as never, owner, [
      { key: "eta.taxId", value: "123456789" },
      { key: "ops.leadDays", value: "" },
    ]);
    expect(n).toBe(2);
    expect(txCalls).toBe(1);
    expect(writes).toEqual(["upsert:eta.taxId", "delete:ops.leadDays", "audit"]);
    await expect(updateSettingsBatch(client as never, owner, [
      { key: "ops.leadDays", value: "3" }, { key: "ops.leadDays", value: "4" },
    ])).rejects.toThrow(/مكرر/);
  });
});
