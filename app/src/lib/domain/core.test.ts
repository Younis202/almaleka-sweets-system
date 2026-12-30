import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  allocateFefo, auditHash, cakeMoney, can, dequeueSales, enqueueSale,
  canManageUser, marginPct, pinGateRequired, productionResult, recipeBatchCost,
  managerApprovalHash, saleTotals, sha256Hex, shiftVariance, verifyAuditChain, type QueuedSale,
} from "./core";

describe("تكلفة الوصفة والهالك", () => {
  it("بيحسب تكلفة التشغيلة والوحدة من الخامات والعمالة", () => {
    const r = recipeBatchCost({
      lines: [
        { qtyMilli: 1600, costPiastersPerUnit: 3600 },  // سميد ١٫٦ كجم
        { qtyMilli: 550, costPiastersPerUnit: 48000 },  // سمن ٠٫٥٥ كجم
      ],
      labourPiasters: 8500, packagingPiasters: 3600, overheadPiasters: 4400,
      yieldQtyMilli: 4200,
    });
    expect(r.ingredientCost).toBe(5760 + 26400);
    expect(r.total).toBe(5760 + 26400 + 16500);
    expect(r.unitCost).toBe(Math.round((r.total * 1000) / 4200));
    expect(marginPct(22000, r.unitCost)).toBeGreaterThan(40);
  });
  it("الهالك الفعلي بيرفع تكلفة الوحدة", () => {
    const ok = productionResult({ expectedQtyMilli: 16800, actualQtyMilli: 16800, totalCostPiasters: 200000 });
    const waste = productionResult({ expectedQtyMilli: 16800, actualQtyMilli: 15000, totalCostPiasters: 200000 });
    expect(ok.wastePct).toBe(0);
    expect(waste.wasteQtyMilli).toBe(1800);
    expect(waste.wastePct).toBeCloseTo(10.7, 1);
    expect(waste.unitCostPiasters).toBeGreaterThan(ok.unitCostPiasters);
  });
});

describe("FEFO", () => {
  const batches = [
    { id: "new", qtyMilli: 5000, expiresAt: new Date("2026-12-30"), unitCostPiasters: 10000 },
    { id: "old", qtyMilli: 3000, expiresAt: new Date("2026-12-26"), unitCostPiasters: 9000 },
    { id: "mid", qtyMilli: 4000, expiresAt: new Date("2026-12-28"), unitCostPiasters: 9500 },
  ];
  it("بيخصم الأقرب انتهاءً الأول", () => {
    const a = allocateFefo(batches, 6000);
    expect(a.map((x) => [x.batchId, x.qtyMilli])).toEqual([["old", 3000], ["mid", 3000]]);
    expect(a[0].costPiasters).toBe(27000);
  });
  it("بيرفض لو المخزون مش كفاية", () => {
    expect(() => allocateFefo(batches, 999999)).toThrow();
  });
});

describe("إجمالي البيع", () => {
  it("بيع بالوزن والقطعة والباقي", () => {
    const t = saleTotals([
      { productId: "basbousa", qtyMilli: 500, unitPricePiasters: 22000 },
      { productId: "gateau", qtyMilli: 6000, unitPricePiasters: 4500 },
    ], 50000);
    expect(t.totalPiasters).toBe(11000 + 27000);
    expect(t.changePiasters).toBe(12000);
    expect(t.underpaid).toBe(false);
  });
  it("بيعلّم الدفع الناقص", () => {
    expect(saleTotals([{ productId: "x", qtyMilli: 1000, unitPricePiasters: 10000 }], 5000).underpaid).toBe(true);
  });
});

describe("عربون التورتة التزام", () => {
  it("العربون التزام لحد التسليم وبعدها إيراد", () => {
    const open = cakeMoney({ totalPiasters: 85000, depositPiasters: 40000, collectedPiasters: 0, status: "PREP" });
    expect(open.balancePiasters).toBe(45000);
    expect(open.depositLiabilityPiasters).toBe(40000);
    expect(open.recognizedRevenuePiasters).toBe(0);
    const done = cakeMoney({ totalPiasters: 85000, depositPiasters: 40000, collectedPiasters: 45000, status: "DELIVERED" });
    expect(done.depositLiabilityPiasters).toBe(0);
    expect(done.recognizedRevenuePiasters).toBe(85000);
    expect(done.balancePiasters).toBe(0);
  });
});

describe("فرق الوردية", () => {
  it("المتوقع = عهدة + نقدي، والفرق معدود ناقص متوقع", () => {
    const v = shiftVariance({ openingCashPiasters: 100000, cashSalesPiasters: 1123000, countedCashPiasters: 1218000 });
    expect(v.expectedCashPiasters).toBe(1223000);
    expect(v.variancePiasters).toBe(-5000);
  });
});

describe("الصلاحيات وبوابة الرقم", () => {
  it("الكاشير ما يعتمدش تحويل ولا يشوف تقارير", () => {
    expect(can("CASHIER", "sale.create")).toBe(true);
    expect(can("CASHIER", "transfer.approve")).toBe(false);
    expect(can("CASHIER", "reports.view")).toBe(false);
    expect(can("FACTORY", "production.create")).toBe(true);
    expect(can("FACTORY", "users.manage")).toBe(false);
    expect(can("OWNER", "users.manage")).toBe(true);
    expect(can("ADMIN", "users.manage")).toBe(true);
    expect(canManageUser("ADMIN", "CASHIER")).toBe(true);
    expect(canManageUser("ADMIN", "FACTORY")).toBe(true);
    expect(canManageUser("ADMIN", "ADMIN")).toBe(false);
    expect(canManageUser("ADMIN", "OWNER")).toBe(false);
    expect(canManageUser("OWNER", "OWNER")).toBe(true);
  });
  it("بوابة الرقم المؤقت بتتلغي بس بوضع تجريبي صريح", () => {
    expect(pinGateRequired({}, true)).toBe(true);
    expect(pinGateRequired({ ALMALEKA_DEMO_MODE: "1" }, true)).toBe(false);
    expect(pinGateRequired({}, false)).toBe(false);
  });
});

describe("سلسلة التدقيق", () => {
  const mk = (seq: number, prevHash: string, summary: string) => {
    const base = {
      seq, prevHash, actorId: "u1", action: "sale.create", entity: "Sale",
      entityId: "s1", summary, createdAt: new Date(2026, 11, 25, 10, seq),
    };
    return { ...base, hash: auditHash(base) };
  };
  it("سلسلة سليمة بتتحقق، وتعديل أي سطر بيكسرها", () => {
    const e1 = mk(1, "GENESIS", "فاتورة-1");
    const e2 = mk(2, e1.hash, "فاتورة-2");
    expect(verifyAuditChain([e1, e2])).toEqual({ ok: true, verified: 2, firstBadIndex: null });
    const tampered = { ...e1, summary: "فاتورة-1 معدّلة" };
    expect(verifyAuditChain([tampered, e2]).ok).toBe(false);
    expect(verifyAuditChain([e1, { ...e2, prevHash: "GENESIS" }]).ok).toBe(false);
  });
});

describe("طابور الأوفلاين", () => {
  const sale = (key: string, at: string): QueuedSale => ({
    idempotencyKey: key, branchId: "b1", paymentMethod: "CASH",
    paidPiasters: 10000, clientCreatedAt: at, lines: [{ productId: "p1", qtyMilli: 500 }],
  });
  it("نفس المفتاح ما يتكررش والأقدم الأول", () => {
    let q = enqueueSale([], sale("k2", "2026-12-25T10:00:00Z"));
    q = enqueueSale(q, sale("k1", "2026-12-25T09:00:00Z"));
    q = enqueueSale(q, sale("k1", "2026-12-25T09:00:00Z"));
    expect(q.map((s) => s.idempotencyKey)).toEqual(["k1", "k2"]);
    expect(dequeueSales(q, ["k1"]).map((s) => s.idempotencyKey)).toEqual(["k2"]);
  });
});

describe("بصمة SHA-256 النقية وبصمة موافقة المدير", () => {
  it("مطابقة لـnode:crypto على الفاضي والعربي والطويل — core صالح للمتصفح", () => {
    for (const t of ["", "abc", "هالك بايت — سبب الإلغاء", "x".repeat(500)])
      expect(sha256Hex(t)).toBe(createHash("sha256").update(t).digest("hex"));
  });
  it("نفس العملية نفس البصمة مهما ترتيب المفاتيح، وأي حقل مؤثر بيغيّرها", () => {
    const a = managerApprovalHash("inventory.waste",
      { branchId: "b1", productId: "p1", ingredientId: null, qtyMilli: 1000, reason: "بايت" });
    expect(managerApprovalHash("inventory.waste",
      { reason: "بايت", qtyMilli: 1000, ingredientId: null, productId: "p1", branchId: "b1" })).toBe(a);
    expect(managerApprovalHash("inventory.waste",
      { branchId: "b1", productId: "p1", ingredientId: null, qtyMilli: 10000, reason: "بايت" })).not.toBe(a);
    expect(managerApprovalHash("drawer.cashOut",
      { branchId: "b1", kind: "DEPOSIT", amountPiasters: 1000, note: null }))
      .not.toBe(managerApprovalHash("drawer.cashOut",
        { branchId: "b1", kind: "DRAWING", amountPiasters: 1000, note: null }));
  });
});
