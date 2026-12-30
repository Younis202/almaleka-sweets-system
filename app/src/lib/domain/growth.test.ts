import { describe, expect, it } from "vitest";
import {
  advanceClearFor, buildEtaPayload, cairoDateKey, cairoPeriodKey, etaPayloadHash,
  payrollNet, pointsForSpend, pointsValuePiasters, scheduledDaysInMonth, validateEtaDocument,
} from "./growth";

describe("مرتبات: صافي مستحق من الحضور", () => {
  it("شهر كامل من غير غياب = الأساسي ناقص السلفة", () => {
    const scheduled = scheduledDaysInMonth("2026-12", 5);
    const r = payrollNet({ monthlyPiasters: 900000, paidDays: scheduled, absentDays: 0,
      lateMinutes: 0, overtimeMinutes: 0, advancesPiasters: 200000, scheduledDays: scheduled });
    expect(r.earnedPiasters).toBe(900000);
    expect(r.netPiasters).toBe(700000);
  });
  it("الغياب بيقلل النسبة، والتأخير خصم، والإضافي بساعة ونص", () => {
    const r = payrollNet({ monthlyPiasters: 900000, paidDays: 13, absentDays: 1,
      lateMinutes: 60, overtimeMinutes: 120, advancesPiasters: 0, scheduledDays: 26 });
    expect(r.earnedPiasters).toBe(450000);
    // دقيقة = 900000/(30*8*60) = 62.5 قرش
    expect(r.lateDeductionPiasters).toBe(3750);
    expect(r.overtimePiasters).toBe(11250);
    expect(r.netPiasters).toBe(450000 - 3750 + 11250);
  });
  it("أيام العمل من غير يوم الراحة، والصافي ما بينزلش تحت صفر", () => {
    expect(scheduledDaysInMonth("2026-12", 5)).toBe(27); // ديسمبر ٢٠٢٦: ٤ جمع
    const r = payrollNet({ monthlyPiasters: 100000, paidDays: 1, absentDays: 20,
      lateMinutes: 0, overtimeMinutes: 0, advancesPiasters: 999999, scheduledDays: 26 });
    expect(r.netPiasters).toBe(0);
  });
  it("تقغيل السلفة متناسب مع الدفعة وكامل عند إكمال الصافي", () => {
    expect(advanceClearFor(450000, 900000, 200000)).toBe(100000);
    expect(advanceClearFor(900000, 900000, 200000)).toBe(200000);
    expect(advanceClearFor(100000, 900000, 0)).toBe(0);
  });
});

describe("ولاء: نقاط وقيمتها", () => {
  it("نقطة لكل ١٠ جنيهات والنقطة بـ٥٠ قرش", () => {
    expect(pointsForSpend(30000)).toBe(30);
    expect(pointsForSpend(999)).toBe(0);
    expect(pointsValuePiasters(100)).toBe(5000);
  });
});

describe("ETA: payload وحالة صادقة", () => {
  const doc = { kind: "RECEIPT", internalId: "فاتورة-1", issuedAt: new Date("2026-12-29T10:00:00Z"),
    totalPiasters: 33000,
    lines: [{ description: "بسبوسة", itemCode: "basbousa", unitType: "KGM",
      qtyMilli: 1500, unitPricePiasters: 22000, lineTotalPiasters: 33000 }] };
  const noCfg = { taxId: null, branchCode: null, activityCode: null, certificateReady: false };
  const fullCfg = { taxId: "123456789", branchCode: "0", activityCode: "1071", certificateReady: true, itemCodesRegistered: true, governate: "Fayoum", regionCity: "Ibsheway" };

  it("من غير بيانات تسجيل: QUEUED والسبب مكتوب، مش مبعوت", () => {
    const v = validateEtaDocument(noCfg, doc);
    expect(v.status).toBe("QUEUED");
    expect(v.error).toContain("رقم التسجيل الضريبي");
  });
  it("بيانات كاملة: READY بس — الإرسال لسه ما حصلش", () => {
    expect(validateEtaDocument(fullCfg, doc)).toEqual({ status: "READY", error: null });
  });
  it("فاتورة شركة من غير رقم ضريبي للمستلم أو إجمالي مش مطابق: FAILED", () => {
    expect(validateEtaDocument(fullCfg, { ...doc, kind: "INVOICE" }).status).toBe("FAILED");
    expect(validateEtaDocument(fullCfg, { ...doc, totalPiasters: 1 }).status).toBe("FAILED");
    expect(validateEtaDocument(fullCfg,
      { ...doc, kind: "INVOICE", receiverTaxId: "987654321" }).status).toBe("READY");
  });
  it("الـpayload بصيغة المصلحة والـhash ثابت وحساس للتغيير", () => {
    const payload = buildEtaPayload(fullCfg, doc) as Record<string, unknown>;
    expect(payload.documentType).toBe("R");
    expect(payload.internalID).toBe("فاتورة-1");
    expect(payload.totalAmount).toBe(330);
    const hash = etaPayloadHash(payload);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(etaPayloadHash(buildEtaPayload(fullCfg, doc))).toBe(hash);
    expect(etaPayloadHash(buildEtaPayload(fullCfg, { ...doc, totalPiasters: 34000 }))).not.toBe(hash);
  });
  it("مفاتيح القاهرة", () => {
    expect(cairoDateKey(new Date("2026-12-29T22:30:00Z"))).toBe("2026-12-30");
    expect(cairoPeriodKey(new Date("2026-12-29T10:00:00Z"))).toBe("2026-12");
  });
});
