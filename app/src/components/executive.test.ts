import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions", () => ({
  messageCreateAction: vi.fn(), messageAckAction: vi.fn(), messageDoneAction: vi.fn(),
  verifyPinAction: vi.fn(), transferApproveAction: vi.fn(),
}));
vi.mock("./use-action", () => ({ useAction: () => ({ pending: false, run: vi.fn() }) }));

import { answerQuestion } from "./executive";
import type { Snapshot } from "@/lib/types";

const data = {
  user: { id: "u1", name: "المالك", role: "OWNER", branchId: null },
  wasteLimitBps: 300,
  branches: [
    { id: "b1", code: "matafi", name: "ميدان المطافي", kind: "SHOP", targetPiasters: 100000 },
    { id: "b2", code: "garhi", name: "الجارحي", kind: "SHOP", targetPiasters: 100000 },
    { id: "bf", code: "factory", name: "المصنع", kind: "FACTORY", targetPiasters: 0 },
  ],
  products: [
    { id: "p1", code: "kunafa", name: "كنافة بالقشطة", category: "كنافة", sellBy: "WEIGHT", active: true,
      pricePiasters: 24000, shelfLifeDays: 3, minStockQtyMilli: 2000,
      stockByBranch: { b1: 5000, b2: 1000, bf: 0 },
      nearestExpiryByBranch: { b1: null, b2: null } },
    { id: "p2", code: "kunafa2", name: "كنافة بالقشطة", category: "موسمي", sellBy: "WEIGHT", active: true,
      pricePiasters: 26000, shelfLifeDays: 3, minStockQtyMilli: 0,
      stockByBranch: { b1: 2000, b2: 0, bf: 0 },
      nearestExpiryByBranch: { b1: null, b2: null } },
  ],
  branchDay: [
    { branchId: "b1", salesPiasters: 50000, yesterdayPiasters: 40000, invoices: 10,
      cashPiasters: 0, wasteCostPiasters: 0, wastePct: 2, returnsTodayPiasters: 0, returnsTodayCount: 0 },
    { branchId: "b2", salesPiasters: 30000, yesterdayPiasters: 35000, invoices: 6,
      cashPiasters: 0, wasteCostPiasters: 0, wastePct: 5, returnsTodayPiasters: 0, returnsTodayCount: 0 },
  ],
  owner: {
    monthSalesPiasters: 1000000, monthCostPiasters: 600000, monthExpensesPiasters: 100000,
    netProfitPiasters: 300000, netBreakdown: { revenuePiasters: 1000000, cogsPiasters: 600000, wastePiasters: 0, payrollPiasters: 0, expensesPiasters: 100000, loyaltyPiasters: 0, variancePiasters: 0 },
    daily: [], wastePct: 3.5, depositLiabilityPiasters: 0, balanceDuePiasters: 0,
    drawerCashPiasters: 70000,
    rows: [
      { branchId: "b1", branchName: "ميدان المطافي", salesPiasters: 600000, targetPct: 90, wastePct: 2, marginPct: 42 },
      { branchId: "b2", branchName: "الجارحي", salesPiasters: 400000, targetPct: 70, wastePct: 5, marginPct: 38 },
    ],
  },
  expenses: [{ id: "e1", branchName: null, category: "كهربا", amountPiasters: 5000, createdAt: "2026-12-29T00:00:00Z" }],
  transfers: [], cakes: [], shifts: [], inventory: [],
  messages: [
    { id: "m1", channel: "ALL", kind: "TASK", priority: "NORMAL", status: "OPEN",
      title: "رسالة قديمة عن الكنافة", body: "راجعوا الكنافة", branchId: null, branchName: null,
      createdById: "u1", createdByName: "المالك", assigneeId: null, assigneeName: null,
      ackedByName: null, createdAt: "2026-12-20T00:00:00Z" },
    { id: "m2", channel: "ALL", kind: "TASK", priority: "URGENT", status: "OPEN",
      title: "رسالة جديدة", body: "اجتماع", branchId: null, branchName: null,
      createdById: "u1", createdByName: "المالك", assigneeId: null, assigneeName: null,
      ackedByName: null, createdAt: "2026-12-29T00:00:00Z" },
  ],
  ops: {
    ready: true, daysOfHistory: 28, activeDays: 20, tomorrowLabel: "الخميس",
    tomorrowSalesPiasters: 90000, mapePct: 99, mapeDays: 7, wapePct: 12.5,
    forecast: [], bestSellers: [], reorder: [], transferSuggestions: [], expiryRisk: [],
    supplierBalances: [
      { supplierId: "s1", name: "شركة النور", purchasedPiasters: 500000, paidPiasters: 300000, duePiasters: 200000 },
      { supplierId: "s2", name: "مورد السكر", purchasedPiasters: 100000, paidPiasters: 150000, duePiasters: -50000 },
    ],
  },
  meta: { generatedAt: "", caps: {}, truncated: {} },
} as unknown as Snapshot;

describe("answerQuestion — أولوية موضوع/فرع/صنف/تاريخ", () => {
  it("فرع بعينه بتطبيع بحث، والشهر غير النهاردة", () => {
    expect(answerQuestion(data, "المطافى باع كام النهاردة؟")).toContain("ميدان المطافي باع النهاردة");
    expect(answerQuestion(data, "ميدان المطافي باع كام الشهر؟")).toContain("آخر ٢٥ يوم");
    expect(answerQuestion(data, "هالك الجارحي كام؟")).toContain("هالك الجارحي");
  });
  it("صافي ربح ومورد بعينه ورصيد دائن", () => {
    expect(answerQuestion(data, "صافي الربح كام؟")).toContain("صافي حقيقي آخر ٢٥ يوم");
    expect(answerQuestion(data, "علينا كام لشركة النور؟")).toContain("علينا لـشركة النور");
    expect(answerQuestion(data, "رصيد مورد السكر كام؟")).toContain("قابلة للاسترداد");
    expect(answerQuestion(data, "علينا كام للموردين؟")).toContain("قابلة للاسترداد");
  });
  it("سعر وباقي صنف مكرر الاسم يتعرض كله، وبفرع", () => {
    const price = answerQuestion(data, "سعر الكنافة بالقشطة كام؟");
    expect(price).toContain("موسمي");
    expect(answerQuestion(data, "باقي الكنافة بالقشطة في المطافي كام؟")).toContain("في ميدان المطافي");
  });
  it("أحسن فرع النهاردة غير الفترة، وWAPE بس في الخطة", () => {
    expect(answerQuestion(data, "أحسن فرع النهاردة مين؟")).toContain("أحسن فرع النهاردة");
    const plan = answerQuestion(data, "خطة بكرة إيه؟");
    expect(plan).toContain("WAPE");
    expect(plan).not.toContain("99");
  });
  it("رسايل أحدث/أقدم وبحث جوه النص", () => {
    const msgs = answerQuestion(data, "الرسايل المفتوحة إيه؟");
    expect(msgs).toContain("أحدثهم: «رسالة جديدة»");
    expect(msgs).toContain("وأقدمهم: «رسالة قديمة عن الكنافة»");
    expect(answerQuestion(data, "رسايل عن الكنافة")).toContain("لقيت");
  });
  it("دفعة مقدمة مورد مش رصيد للاسترداد، ومفيش رقم تميّز تشغيل", () => {
    const withAdvance = { ...data, ops: { ...data.ops, supplierBalances: [
      { supplierId: "s3", name: "مورد الدقيق", purchasedPiasters: 0, paidPiasters: 80000,
        duePiasters: 0, advancePiasters: 80000, orderedPiasters: 100000 },
    ] } } as unknown as Snapshot;
    const a = answerQuestion(withAdvance, "علينا كام للموردين؟");
    expect(a).toContain("دفعات مقدمة");
    expect(a).toContain("مش رصيد للاسترداد");
    const next = answerQuestion(data, "أهم حاجة دلوقتي إيه؟");
    expect(next).not.toContain("تميّز التشغيل");
    expect(next).toContain("طابور التنفيذ");
  });
  it("مركّب ما يكسرش اسم صنف", () => {
    const a = answerQuestion(data, "بيعنا كام النهاردة والهامش كام؟");
    expect(a).toContain("بيعنا النهاردة");
    expect(a).toContain("هامش آخر ٢٥ يوم");
  });
});

describe("answerQuestion — مدير مربوط ومخزون فرع تاني", () => {
  it("الباقي لفرع بره النطاق مش صفر، والسعر العام بيتجاوب", () => {
    const bound = { ...data, user: { id: "u2", name: "مدير المطافي", role: "ADMIN", branchId: "b1" },
      products: data.products.map((p) => ({ ...p,
        stockByBranch: { b1: p.stockByBranch.b1, bf: 0 },
        nearestExpiryByBranch: { b1: null } })) } as unknown as Snapshot;
    const stock = answerQuestion(bound, "باقي الكنافة بالقشطة في الجارحي كام؟");
    expect(stock).toContain("مش في نطاقك");
    expect(stock).not.toContain("٠ كجم");
    expect(answerQuestion(bound, "سعر الكنافة بالقشطة كام؟")).toContain("٢٤٠");
    expect(answerQuestion(bound, "باقي الكنافة بالقشطة في المطافي كام؟"))
      .toContain("في ميدان المطافي");
  });
});
