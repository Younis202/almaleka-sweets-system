import { describe, expect, it } from "vitest";
import { erxActions, erxExcellence, erxQueueSummary } from "./erx";
import type { Snapshot } from "../types";

const base = (): Snapshot => ({
  user: { id: "u1", name: "مالك", role: "OWNER", branchId: null },
  demoData: true, wasteLimitBps: 300, todayLabel: "النهاردة",
  branches: [], products: [], recipes: [], production: [], transfers: [],
  cakes: [], shifts: [], inventory: [], users: [], branchDay: [],
  recentSales: [], heldInvoices: [], hourly: [], week: [],
  owner: { monthSalesPiasters: 1_000_000, monthCostPiasters: 500_000,
    monthExpensesPiasters: 0, daily: [], wastePct: 1, depositLiabilityPiasters: 0,
    balanceDuePiasters: 0, drawerCashPiasters: 0, rows: [] },
  messages: [],
  growth: { payroll: { employees: [], periodLabel: "الشهر", totalNetPiasters: 0,
      totalPaidPiasters: 0, totalEmployees: 0, presentToday: 0, unmarkedToday: 0, totalDuePiasters: 0 },
    delivery: { orders: [], openCount: 0, todayRevenuePiasters: 0, openValuePiasters: 0 },
    loyalty: { customers: [], pointsIssued: 0, pointsRedeemed: 0, customerCount: 0, pointsOut: 0 },
    eta: { queued: 0, ready: 0, failed: 0, submitted: 0, documents: [] } },
  ops: { ready: true, daysOfHistory: 28, activeDays: 28, tomorrowLabel: "بكرة",
    tomorrowSalesPiasters: null, mapePct: null, mapeDays: 0, forecast: [],
    bestSellers: [], reorder: [], transferSuggestions: [], expiryRisk: [],
    supplierBalances: [] },
  categories: [], ingredients: [], purchases: [], conversionAccrualPiasters: 0,
  audit: [], settings: [], suppliers: [], expenses: [], deadLetters: [],
  meta: { generatedAt: new Date().toISOString(), caps: {}, truncated: {} },
  accounting: { trial: [], journals: [], journalCount: 0 },
} as Snapshot);

describe("ERX execution engine", () => {
  it("clean shop = no actions, no invented excellence score", () => {
    expect(erxActions(base())).toEqual([]);
    expect(erxExcellence(base()).score).toBeNull();
    expect(erxQueueSummary(base())).toMatchObject({ total: 0, measuredImpactPiasters: 0 });
  });
  it("late cake outranks supplier due; money actions are human tier", () => {
    const d = base(); const now = Date.now();
    d.cakes = [{ id: "c1", code: "C1", customerName: "x", customerPhone: "1",
      description: "", inscription: null, branchId: "b1", branchName: "المطافي",
      pickupAt: new Date(now - 3600_000).toISOString(), totalPiasters: 500_000,
      depositPiasters: 0, collectedPiasters: 0, status: "READY",
      refundPiasters: 0, cancelReason: null }];
    d.ops.supplierBalances = [{ supplierId: "s1", name: "مورد", purchasedPiasters: 900_000, paidPiasters: 0, duePiasters: 900_000 }];
    const a = erxActions(d, now);
    expect(a[0].id).toBe("cakes-late");
    expect(a.find(x => x.id === "supplier-due")?.tier).toBe("human");
    expect(erxExcellence(d, now).score).toBeNull();
    expect(erxQueueSummary(d, now).total).toBeGreaterThan(0);
    expect(erxExcellence(d, now).drivers.length).toBeGreaterThan(0);
  });
  it("cashier never sees payroll/supplier/waste actions", () => {
    const d = base();
    d.user = { id: "u2", name: "كاشير", role: "CASHIER", branchId: "b1" };
    d.growth.payroll.totalDuePiasters = 999_999;
    d.owner.wastePct = 9;
    d.ops.supplierBalances = [{ supplierId: "s1", name: "مورد", purchasedPiasters: 1, paidPiasters: 0, duePiasters: 999_999 }];
    const ids = erxActions(d).map(a => a.id);
    expect(ids).not.toContain("payroll");
    expect(ids).not.toContain("supplier-due");
    expect(ids).not.toContain("waste");
  });
  it("branch-scoped manager only sees own branch cakes", () => {
    const d = base(); const now = Date.now();
    d.user = { id: "u3", name: "مدير", role: "ADMIN", branchId: "b1" };
    d.cakes = [{ id: "c2", code: "C2", customerName: "x", customerPhone: "1",
      description: "", inscription: null, branchId: "b2", branchName: "الجارحي",
      pickupAt: new Date(now - 3600_000).toISOString(), totalPiasters: 1,
      depositPiasters: 0, collectedPiasters: 0, status: "READY",
      refundPiasters: 0, cancelReason: null }];
    expect(erxActions(d, now).map(a => a.id)).not.toContain("cakes-late");
  });
});

describe("ERX v2 deeper", () => {
  it("factory sees cakes from all branches but no payroll/supplier", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); const now = Date.now();
    d.user = { id: "f1", name: "مصنع", role: "FACTORY", branchId: "factory" };
    d.cakes = [{ id: "c9", code: "C9", customerName: "x", customerPhone: "1", description: "",
      inscription: null, branchId: "b2", branchName: "الجارحي",
      pickupAt: new Date(now - 3600_000).toISOString(), totalPiasters: 100_000,
      depositPiasters: 0, collectedPiasters: 0, status: "PREP", refundPiasters: 0, cancelReason: null }];
    d.growth.payroll.totalDuePiasters = 999_999;
    const ids = ea(d, now).map(a => a.id);
    expect(ids).toContain("cakes-late");
    expect(ids).not.toContain("payroll");
  });
  it("every action carries why/verify/lane/confidence; brief+verify close the loop", async () => {
    const { erxActions: ea, erxBrief, erxVerify } = await import("./erx");
    const d = base(); const now = Date.now();
    d.deadLetters = [{ id: "d1", error: "x", attempts: 1, userName: "ك", branchName: "المطافي",
      firstSeenAt: new Date(now - 7200_000).toISOString(), totalPiasters: 50_000 }];
    const a = ea(d, now);
    expect(a.length).toBeGreaterThan(0);
    for (const x of a) { expect(x.why.length).toBeGreaterThan(3);
      expect(x.verify.length).toBeGreaterThan(3);
      expect(["now","today","plan"]).toContain(x.lane);
      expect(x.confidence).toBeGreaterThan(0); expect(x.confidence).toBeLessThanOrEqual(1); }
    expect(erxBrief(d, now).headline).toContain("أهم حاجة");
    expect(erxVerify(a, []).resolved).toEqual(a.map(x => x.id));
    expect(erxVerify(a, a).still).toEqual(a.map(x => x.id));
  });
  it("stale delivery and shift variance surface; cashier gets no variance", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); const now = Date.now();
    d.growth.delivery.orders = [{ id: "o1", code: "D1", customerName: "x", phone: "1", address: "a",
      branchId: "b1", branchName: "المطافي", status: "PREPARING", totalPiasters: 20_000,
      deliveryFeePiasters: 0, paymentMethod: "CASH",
      createdAt: new Date(now - 5 * 3600_000).toISOString(), items: 1 }];
    d.shifts = [{ id: "s1", branchId: "b1", branchName: "المطافي", userId: "u9", userName: "ك",
      status: "CLOSED", openingCashPiasters: 0, expectedCashPiasters: 0, expectedNowPiasters: null,
      countedCashPiasters: 0, variancePiasters: -50_000,
      openedAt: new Date(now - 20 * 3600_000).toISOString(),
      closedAt: new Date(now - 3600_000).toISOString(), cashSalesPiasters: 0, invoices: 0 }];
    expect(ea(d, now).map(a => a.id)).toEqual(expect.arrayContaining(["delivery-stale", "shift-variance"]));
    d.user = { id: "u2", name: "كاشير", role: "CASHIER", branchId: "b1" };
    expect(ea(d, now).map(a => a.id)).not.toContain("shift-variance");
  });
});

describe("ERX voice + gate parity", () => {
  it("next-action parses AR/EN before bare-product", async () => {
    const { parseVoice } = await import("./voice");
    for (const q of ["أهم حاجة دلوقتي إيه؟", "تميّز التشغيل كام؟", "what matters most?", "next action"])
      expect(parseVoice(q)).toMatchObject({ kind: "query", topic: "next-action" });
  });
});

describe("ERX audit fixes", () => {
  it("RETURNED delivery is not open; unknown role fail-closed", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base();
    d.growth.delivery.orders = [{ id: "o2", code: "D2", customerName: "x", phone: "1", address: "a",
      branchId: "b1", branchName: "المطافي", status: "RETURNED", totalPiasters: 1,
      deliveryFeePiasters: 0, paymentMethod: "CASH", createdAt: new Date().toISOString(), items: 1 }];
    expect(ea(d).map(a => a.id)).not.toContain("delivery");
    d.user = { id: "x", name: "x", role: "HACKER", branchId: null };
    expect(ea(d)).toEqual([]);
  });
});

describe("تدقيق ERX+OR ٢٠٢٦-١٢-٣٠ — فجوات اتقفلت", () => {
  it("حد الأمان بالصنف والفرع مش بالتشغيلة، والصفر بيبان", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base();
    d.branches = [{ id: "b1", code: "b1", name: "المطافي", kind: "SHOP", targetPiasters: 0 }];
    // صنف مخزونه الكلي فوق الحد رغم تشغيلات صغيرة، وصنف صفر تمامًا
    d.products = [
      { id: "p1", code: "p1", name: "بسبوسة", category: "x", sellBy: "WEIGHT",
        pricePiasters: 100, shelfLifeDays: 3, minStockQtyMilli: 5000, active: true,
        stockByBranch: { b1: 20000 }, nearestExpiryByBranch: {} },
      { id: "p2", code: "p2", name: "كنافة", category: "x", sellBy: "WEIGHT",
        pricePiasters: 100, shelfLifeDays: 3, minStockQtyMilli: 5000, active: true,
        stockByBranch: { b1: 0 }, nearestExpiryByBranch: {} },
    ] as Snapshot["products"];
    d.inventory = Array.from({ length: 10 }, (_, i) => ({
      id: `i${i}`, branchId: "b1", branchName: "المطافي", itemName: "بسبوسة",
      isIngredient: false, productId: "p1", sellBy: "WEIGHT", baseUnit: null,
      qtyMilli: 2000, minStockQtyMilli: 5000, unitCostPiasters: 10,
      expiresAt: null, producedAt: new Date().toISOString(),
    })) as Snapshot["inventory"];
    const low = ea(d).find(a => a.id === "low-stock");
    expect(low?.text).toMatch(/[1١] صنف/); // الكنافة الصفر بس، مش ١٠ تشغيلات
    expect(low?.meta).toContain("كنافة");
  });
  it("خطة بكرة ما تظهرش قبل جاهزية البيانات، وسببها بيظهر بدلها", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base();
    d.ops.ready = false; d.ops.activeDays = 3;
    d.ops.forecast = [{ productId: "p1", productName: "بسبوسة", sellBy: "WEIGHT",
      shelfLifeDays: 3, forecastQtyMilli: 10000, dailyAvgQtyMilli: 9000, trendPct: 0,
      stockQtyMilli: 0, coverDays: 0, recipeId: "r1", suggestedBatches: 2,
      learnedWasteBps: null, expectedWasteBps: null, wasteRuns: 0, branchNeed: [] }];
    const ids = ea(d).map(a => a.id);
    expect(ids).not.toContain("plan");
    expect(ids).toContain("forecast-thin");
  });
  it("مفيش رقم تميّز: ملخص طابور صادق بدل أوزان مخترعة", async () => {
    const { erxExcellence: ex, erxQueueSummary: qs } = await import("./erx");
    const d = base(); const now = Date.now();
    d.ops.wapePct = 5;
    expect(ex(d, now).score).toBeNull();
    expect(ex(d, now).drivers).toEqual([]);
    expect(qs(d, now).total).toBe(0);
    d.deadLetters = [{ id: "d1", error: "x", attempts: 1, userName: "ك",
      branchName: "المطافي", firstSeenAt: new Date(now).toISOString(), totalPiasters: 50000 }];
    d.growth.payroll.totalDuePiasters = 500000;
    d.growth.eta.failed = 2;
    const r = ex(d, now);
    expect(r.score).toBeNull();
    expect(r.drivers.every((x) => x.delta === 0)).toBe(true);
    expect(r.summary.measuredImpactPiasters).toBe(550000); // dead ٥٠٠ + مرتبات ٥٠٠٠، ETA غير مقاس
  });
  it("كاشير من غير وردية ومصنع بهالك عالي بيبانوا في الطابور", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base();
    d.user = { id: "u2", name: "كاشير", role: "CASHIER", branchId: "b1" };
    expect(ea(d).map(a => a.id)).toContain("no-shift");
    const f = base();
    f.user = { id: "f1", name: "مصنع", role: "FACTORY", branchId: "factory" };
    f.owner.wastePct = 9; f.owner.monthCostPiasters = 0;
    const waste = ea(f).find(a => a.id === "waste");
    expect(waste).toBeTruthy();
    expect(Number.isFinite(waste!.score)).toBe(true);
  });
  it("أقدم تورتة متأخرة هي اللي بتتسمى مهما كان ترتيب القائمة", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); const now = Date.now();
    const mk = (id: string, code: string, hrs: number) => ({
      id, code, customerName: "x", customerPhone: "1", description: "",
      inscription: null, branchId: "b1", branchName: "المطافي",
      pickupAt: new Date(now - hrs * 3600_000).toISOString(),
      totalPiasters: 1000, depositPiasters: 0, collectedPiasters: 0,
      status: "PREP", refundPiasters: 0, cancelReason: null });
    d.cakes = [mk("c1", "NEW-LATE", 1), mk("c2", "OLD-LATE", 30)] as Snapshot["cakes"];
    expect(ea(d, now).find(a => a.id === "cakes-late")?.why).toContain("OLD-LATE");
  });
});

describe("تدقيق ERX عدائي ٢٠٢٦-١٢-٣٠ (٢) — نطاق وعدّ وترتيب", () => {
  const H = 3600_000;
  const branches = [
    { id: "b1", code: "b1", name: "المطافي", kind: "SHOP", targetPiasters: 100_000 },
    { id: "b2", code: "b2", name: "الجارحي", kind: "SHOP", targetPiasters: 0 },
    { id: "fac", code: "fac", name: "المصنع", kind: "FACTORY", targetPiasters: 0 },
  ] as Snapshot["branches"];

  it("مدير مربوط ما يشوفش إشارات عامة أو فروع تانية بالاسم", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); const now = Date.now();
    d.branches = branches;
    d.user = { id: "a1", name: "مدير", role: "ADMIN", branchId: "b1" };
    d.ops.expiryRisk = [{ productName: "كنافة", branchName: "الجارحي", qtyMilli: 9000,
      sellBy: "WEIGHT", coverDays: 9, shelfLifeDays: 3, expectedExpiredQtyMilli: 5000 }];
    d.ops.transferSuggestions = [{ productName: "بسبوسة", sellBy: "WEIGHT",
      fromBranchName: "الجارحي", toBranchName: "فرع تالت", qtyMilli: 5000 }];
    d.ops.reorder = [{ ingredientId: "i1", name: "سمنة", baseUnit: "kg", stockQtyMilli: 0,
      dailyUseQtyMilli: 1, coverDays: 1, reorderQtyMilli: 1, costPiasters: 1000 }];
    d.ops.forecast = [{ productId: "p1", productName: "بسبوسة", sellBy: "WEIGHT",
      shelfLifeDays: 3, forecastQtyMilli: 1, dailyAvgQtyMilli: 1, trendPct: 0,
      stockQtyMilli: 0, coverDays: 0, recipeId: "r1", suggestedBatches: 2,
      learnedWasteBps: null, expectedWasteBps: null, wasteRuns: 0, branchNeed: [] }];
    d.ops.supplierBalances = [{ supplierId: "s1", name: "مورد", purchasedPiasters: 9,
      paidPiasters: 0, duePiasters: 900_000 }];
    d.deadLetters = [{ id: "d1", error: "x", attempts: 1, userName: "ك",
      branchName: "الجارحي", firstSeenAt: new Date(now).toISOString(), totalPiasters: 50_000 }];
    expect(ea(d, now)).toEqual([]);
    // نفس الإشارات بفرعه هو بتظهر
    d.ops.expiryRisk[0].branchName = "المطافي";
    d.deadLetters[0].branchName = "المطافي";
    expect(ea(d, now).map(a => a.id)).toEqual(expect.arrayContaining(["expiry-risk", "dead"]));
  });

  it("قناة الرسالة هي الحكم، وتوصيل من غير branchId ما يعديش لنطاق مربوط", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); const now = Date.now();
    d.branches = branches;
    d.user = { id: "c1", name: "كاشير", role: "CASHIER", branchId: "b1" };
    d.shifts = [{ id: "s", branchId: "b1", branchName: "المطافي", userId: "c1",
      userName: "ك", status: "OPEN", openingCashPiasters: 0, expectedCashPiasters: 0,
      expectedNowPiasters: null, countedCashPiasters: 0, variancePiasters: null,
      openedAt: new Date(now).toISOString(), closedAt: null, cashSalesPiasters: 0, invoices: 0 }];
    const msg = (id: string, channel: string, branchId: string | null, title: string) => ({
      id, channel, kind: "TASK", priority: "URGENT", status: "OPEN", title, body: "",
      branchId, branchName: null, createdById: "u1", createdByName: "م",
      assigneeId: null, assigneeName: null, ackedByName: null,
      createdAt: new Date(now).toISOString() });
    d.messages = [msg("m1", "MANAGEMENT", "b1", "سر إدارة"),
      msg("m2", "FACTORY", null, "سر مصنع")] as Snapshot["messages"];
    d.growth.delivery.orders = [{ id: "o1", code: "D1", customerName: "x", phone: "1",
      address: "a", branchName: "الجارحي", status: "NEW", totalPiasters: 1000,
      deliveryFeePiasters: 0, paymentMethod: "CASH",
      createdAt: new Date(now - 5 * H).toISOString(), items: 1 }];
    expect(ea(d, now)).toEqual([]);
    d.messages = [msg("m3", "BRANCH", "b1", "لفرعك")] as Snapshot["messages"];
    d.growth.delivery.orders[0].branchName = "المطافي";
    expect(ea(d, now).map(a => a.id))
      .toEqual(expect.arrayContaining(["urgent-msg", "delivery-stale"]));
  });

  it("خامة كلها منتهية = نقص ظاهر، وصفر المصنع مش نقص، والعدد أصناف مميزة", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); const now = Date.now();
    d.branches = branches;
    d.inventory = [{ id: "i1", branchId: "fac", branchName: "المصنع", itemName: "سمنة",
      isIngredient: true, productId: null, sellBy: "WEIGHT", baseUnit: "kg",
      qtyMilli: 9000, minStockQtyMilli: 5000, unitCostPiasters: 100,
      expiresAt: new Date(now - H).toISOString(),
      producedAt: new Date(now).toISOString() }] as Snapshot["inventory"];
    expect(ea(d, now).map(a => a.id)).toEqual(expect.arrayContaining(["expired", "low-stock"]));
    const d2 = base(); d2.branches = branches;
    d2.products = [{ id: "p1", code: "p1", name: "بسبوسة", category: "x", sellBy: "WEIGHT",
      pricePiasters: 100, shelfLifeDays: 3, minStockQtyMilli: 5000, active: true,
      stockByBranch: { b1: 20000, b2: 20000, fac: 0 },
      nearestExpiryByBranch: {} }] as Snapshot["products"];
    expect(ea(d2, now).map(a => a.id)).not.toContain("low-stock");
    d2.products[0].stockByBranch = { b1: 0, b2: 0 };
    expect(ea(d2, now).find(a => a.id === "low-stock")?.text).toMatch(/[1١] صنف/);
  });

  it("فرع من غير هدف مش ضعيف، ومرتجعات الأسوأ هي اللي تتسمى", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); d.branches = branches;
    d.owner.rows = [{ branchId: "b2", branchName: "الجارحي", salesPiasters: 9_999_999,
      targetPct: 0, wastePct: 1, marginPct: 50 }];
    expect(ea(d).map(a => a.id)).not.toContain("weak-branch");
    d.owner.rows = [{ branchId: "b1", branchName: "المطافي", salesPiasters: 1000,
      targetPct: 10, wastePct: 1, marginPct: 50 }];
    expect(ea(d).map(a => a.id)).toContain("weak-branch");
    const day = (branchId: string, ret: number, count: number) => ({ branchId,
      salesPiasters: 100_000, yesterdayPiasters: 0, invoices: 9, cashPiasters: 0,
      wasteCostPiasters: 0, wastePct: 0, returnsTodayPiasters: ret, returnsTodayCount: count });
    d.branchDay = [day("b1", 9000, 5), day("b2", 60_000, 20)];
    const spike = ea(d).find(a => a.id === "returns-spike");
    expect(spike?.text).toContain("الجارحي");
    expect(spike?.impactPiasters).toBe(60_000);
  });

  it("اقتراحات التحويل: مصدرين لنفس الفرع فعلين، والتكرار ما ياكلش مكان التاني", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); d.branches = branches;
    const sug = (productName: string, fromBranchName: string) => ({ productName,
      sellBy: "WEIGHT", fromBranchName, toBranchName: "الجارحي", qtyMilli: 1000 });
    d.ops.transferSuggestions = [sug("بسبوسة", "المطافي"), sug("بسبوسة", "المصنع"),
      sug("كنافة", "المطافي")];
    const ids = ea(d).map(a => a.id).filter(id => id.startsWith("sug-"));
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it("تعادل الأثر: التحويل الأقدم الأول مش الأسبق أبجديًا", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); const now = Date.now(); d.branches = branches;
    const mk = (id: string, ageH: number) => ({ id, code: id, fromBranchId: "fac",
      toBranchId: "b1", fromName: "المصنع", toName: "المطافي", status: "PENDING",
      note: null, sentAt: null, createdAt: new Date(now - ageH * H).toISOString(),
      lines: [{ id: "l", productName: "x", sellBy: "WEIGHT", qtyMilli: 1, receivedQtyMilli: null }] });
    d.transfers = [mk("zzz-old", 72), mk("aaa-new", 1)] as Snapshot["transfers"];
    expect(ea(d, now).map(a => a.id)).toEqual(["tr-zzz-old", "tr-aaa-new"]);
  });

  it("دور مش معروف/كاشير من غير فرع: ملخص مقفول ومش «الدنيا نضيفة»", async () => {
    const { erxExcellence: ex, erxBrief } = await import("./erx");
    for (const user of [{ id: "x", name: "x", role: "HACKER", branchId: null },
                        { id: "x", name: "x", role: "CASHIER", branchId: null }]) {
      const d = base(); d.user = user;
      expect(ex(d).score).toBeNull();
      expect(ex(d).summary.blocked).toBe(true);
      expect(erxBrief(d).headline).not.toContain("نضيفة");
    }
  });

  it("طابور طويل: الملخص بيعدّ الفعلات من غير رقم مخترع", async () => {
    const { erxExcellence: ex } = await import("./erx");
    const d = base(); const now = Date.now(); d.branches = branches;
    d.transfers = Array.from({ length: 120 }, (_, i) => ({ id: `t${i}`, code: `T${i}`,
      fromBranchId: "fac", toBranchId: "b1", fromName: "المصنع", toName: "المطافي",
      status: "PENDING", note: null, sentAt: null,
      createdAt: new Date(now).toISOString(),
      lines: [{ id: "l", productName: "x", sellBy: "WEIGHT", qtyMilli: 1, receivedQtyMilli: null }] })) as Snapshot["transfers"];
    const r = ex(d, now);
    expect(r.score).toBeNull();
    expect(r.summary.total).toBe(120);
    expect(r.summary.unmeasuredCount).toBe(120); // سطور تحويل من غير سعر معروف
  });

  it("تورتة جاهزة مدفوعة كلها أثرها صفر، وETA جاهزة واقفة بتظهر، وفرق درج مستقبلي لا", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); const now = Date.now(); d.branches = branches;
    d.cakes = [{ id: "c1", code: "C1", customerName: "x", customerPhone: "1",
      description: "", inscription: null, branchId: "b1", branchName: "المطافي",
      pickupAt: new Date(now + H).toISOString(), totalPiasters: 500_000,
      depositPiasters: 200_000, collectedPiasters: 300_000, status: "READY",
      refundPiasters: 0, cancelReason: null }] as Snapshot["cakes"];
    expect(ea(d, now).find(a => a.id === "cakes-ready")?.impactPiasters).toBe(0);
    d.cakes = [];
    d.growth.eta.ready = 1;
    d.growth.eta.documents = [{ id: "e1", code: "E1", kind: "INVOICE", status: "READY",
      totalPiasters: 1000, createdAt: new Date(now - 72 * H).toISOString(), error: null }];
    expect(ea(d, now).map(a => a.id)).toContain("eta-old");
    d.growth.eta.documents = [];
    d.shifts = [{ id: "s1", branchId: "b1", branchName: "المطافي", userId: "u9",
      userName: "ك", status: "CLOSED", openingCashPiasters: 0, expectedCashPiasters: 0,
      expectedNowPiasters: null, countedCashPiasters: 0, variancePiasters: -50_000,
      openedAt: new Date(now).toISOString(),
      closedAt: new Date(now + 24 * H).toISOString(),
      cashSalesPiasters: 0, invoices: 0 }] as Snapshot["shifts"];
    expect(ea(d, now).map(a => a.id)).not.toContain("shift-variance");
  });

  it("NaN في التوقع/التغطية ما يطلعش في نص الفعل", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); d.branches = branches;
    d.ops.wapePct = NaN;
    d.ops.forecast = [{ productId: "p1", productName: "بسبوسة", sellBy: "WEIGHT",
      shelfLifeDays: 3, forecastQtyMilli: 1, dailyAvgQtyMilli: 1, trendPct: 0,
      stockQtyMilli: 0, coverDays: 0, recipeId: "r1", suggestedBatches: 1,
      learnedWasteBps: null, expectedWasteBps: null, wasteRuns: 0, branchNeed: [] }];
    d.ops.expiryRisk = [{ productName: "كنافة", branchName: "المطافي", qtyMilli: 1,
      sellBy: "WEIGHT", coverDays: NaN, shelfLifeDays: 3, expectedExpiredQtyMilli: 10 }];
    for (const a of ea(d)) {
      expect(a.text + a.meta + a.why).not.toContain("NaN");
      expect(Number.isFinite(a.score)).toBe(true);
    }
  });
});

describe("تدقيق ERX عدائي ٢٠٢٦-١٢-٣٠ (٣) — قفل نطاق وتكرار وأثر", () => {
  const H = 3600_000;
  const branches = [
    { id: "b1", code: "b1", name: "المطافي", kind: "SHOP", targetPiasters: 1_000_000 },
    { id: "b2", code: "b2", name: "الجارحي", kind: "SHOP", targetPiasters: 1_000_000 },
    { id: "fac", code: "fac", name: "المصنع", kind: "FACTORY", targetPiasters: 0 },
  ] as Snapshot["branches"];
  const cake = (now: number, o: Record<string, unknown> = {}) => ({
    id: "c1", code: "C1", customerName: "x", customerPhone: "1", description: "",
    inscription: null, branchId: "b1", branchName: "المطافي",
    pickupAt: new Date(now - H).toISOString(), totalPiasters: 100_000,
    depositPiasters: 0, collectedPiasters: 0, status: "PREP",
    refundPiasters: 0, cancelReason: null, ...o });

  it("غياب branchId واسم فرع مكرر وفرع فاضي: قفل مش تسريب", async () => {
    const { erxActions: ea, erxExcellence: ex } = await import("./erx");
    const d = base(); const now = Date.now(); d.branches = branches;
    d.user = { id: "a1", name: "مدير", role: "ADMIN", branchId: "b1" };
    d.cakes = [cake(now, { branchId: null, branchName: "فرع سري" })] as Snapshot["cakes"];
    d.heldInvoices = [{ id: "h1", code: "H1", label: "سري", branchId: null,
      discountBps: 0, createdAt: new Date(now - 5 * H).toISOString(), items: 1, cart: {} }] as unknown as Snapshot["heldInvoices"];
    d.transfers = [{ id: "t1", code: "T1", fromBranchId: null, toBranchId: "b2",
      fromName: "سري", toName: "الجارحي", status: "PENDING", note: null, sentAt: null,
      createdAt: new Date(now).toISOString(),
      lines: [{ id: "l", productName: "x", sellBy: "WEIGHT", qtyMilli: 1, receivedQtyMilli: null }] }] as unknown as Snapshot["transfers"];
    expect(ea(d, now)).toEqual([]);
    // اسم مكرر على فرعين: إشارة بالاسم ما تثبتش إنها فرع المدير
    d.cakes = []; d.heldInvoices = []; d.transfers = [];
    d.branches = [...branches, { id: "b3", code: "b3", name: "المطافي", kind: "SHOP", targetPiasters: 0 }] as Snapshot["branches"];
    d.ops.expiryRisk = [{ productName: "كنافة", branchName: "المطافي", qtyMilli: 9000,
      sellBy: "WEIGHT", coverDays: 9, shelfLifeDays: 3, expectedExpiredQtyMilli: 5000 }];
    expect(ea(d, now)).toEqual([]);
    // ADMIN بفرع فاضي مش مدير عام
    const g = base(); g.branches = branches;
    g.user = { id: "a2", name: "مدير", role: "ADMIN", branchId: "" };
    g.ops.supplierBalances = [{ supplierId: "s1", name: "مورد", purchasedPiasters: 9,
      paidPiasters: 0, duePiasters: 900_000 }];
    expect(ea(g, now)).toEqual([]);
    expect(ex(g, now).summary.blocked).toBe(true);
  });

  it("إشارات الشركة العامة ما توصلش لمدير مربوط بفرع", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); d.branches = branches;
    d.user = { id: "a1", name: "مدير", role: "ADMIN", branchId: "b1" };
    d.growth.payroll.totalDuePiasters = 9_000_000;
    d.growth.payroll.unmarkedToday = 17;
    d.growth.eta.failed = 4;
    d.owner.netProfitPiasters = -5_000_000;
    d.owner.wastePct = 9;
    d.ops.ready = false; d.ops.activeDays = 2;
    expect(ea(d)).toEqual([]);
    d.user = { id: "u1", name: "مالك", role: "OWNER", branchId: null };
    const ownerActions = ea(d);
    // نفس الجذر اتجمع: مرتبات+حضور فعل واحد، وهالك+صافي سالب فعل واحد
    const allIds = ownerActions.flatMap((a) => [a.id, ...a.mergedIds]);
    expect(allIds).toEqual(expect.arrayContaining(
      ["payroll", "attendance", "eta-failed", "net-negative", "waste", "forecast-thin"]));
    expect(ownerActions).toHaveLength(4);
  });

  it("تكرار السجل ما يضاعفش عدّ ولا يغطي نقص خامة", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); const now = Date.now(); d.branches = branches;
    const c = cake(now);
    d.cakes = [c, { ...c }] as Snapshot["cakes"];
    const late = ea(d, now).find(a => a.id === "cakes-late");
    expect(late?.text).toMatch(/[1١] طلب/);
    expect(late?.impactPiasters).toBe(100_000);
    const inv = { id: "i1", branchId: "fac", branchName: "المصنع", itemName: "سمنة",
      isIngredient: true, productId: null, sellBy: "WEIGHT", baseUnit: "kg",
      qtyMilli: 4000, minStockQtyMilli: 5000, unitCostPiasters: 100,
      expiresAt: null, producedAt: new Date(now).toISOString() };
    d.cakes = []; d.inventory = [inv, { ...inv }] as Snapshot["inventory"];
    expect(ea(d, now).map(a => a.id)).toContain("low-stock");
  });

  it("حالة ملغية/مجهولة وسجل مستقبلي ما يدخلوش الطابور", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); const now = Date.now(); d.branches = branches;
    d.cakes = [cake(now, { status: "REFUNDED" }),
      cake(now, { id: "c2", code: "C2", status: "VOID" })] as Snapshot["cakes"];
    const msg = { id: "m1", channel: "ALL", kind: "TASK", priority: "URGENT",
      status: "CANCELLED", title: "ملغية", body: "", branchId: null, branchName: null,
      createdById: "u9", createdByName: "x", assigneeId: null, assigneeName: null,
      ackedByName: null, createdAt: new Date(now).toISOString() };
    d.messages = [msg, { ...msg, id: "m2", status: "OPEN", title: "مستقبلية",
      createdAt: new Date(now + 48 * H).toISOString() }] as Snapshot["messages"];
    d.growth.delivery.orders = [{ id: "o1", code: "D1", customerName: "x", phone: "1",
      address: "a", branchId: "b1", branchName: "المطافي", status: "NEW",
      totalPiasters: 1000, deliveryFeePiasters: 0, paymentMethod: "CASH",
      createdAt: new Date(now + 24 * H).toISOString(), items: 1 }];
    d.deadLetters = [{ id: "d1", error: "x", attempts: 1, userName: "ك",
      branchName: "المطافي", firstSeenAt: new Date(now + 24 * H).toISOString(),
      totalPiasters: 1000 }];
    expect(ea(d, now)).toEqual([]);
  });

  it("سالب بند ما يخصمش من أثر بند سليم، وعربون سالب ما يزودش الباقي", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); const now = Date.now(); d.branches = branches;
    d.cakes = [cake(now, { totalPiasters: 600_000 }),
      cake(now, { id: "c2", code: "C2", totalPiasters: -500_000 })] as Snapshot["cakes"];
    expect(ea(d, now).find(a => a.id === "cakes-late")?.impactPiasters).toBe(600_000);
    d.cakes = [cake(now, { status: "READY", totalPiasters: 100_000,
      depositPiasters: -50_000, pickupAt: new Date(now + H).toISOString() })] as Snapshot["cakes"];
    expect(ea(d, now).find(a => a.id === "cakes-ready")?.impactPiasters).toBe(100_000);
  });

  it("أثر الفرع الضعيف عجز الهدف، والهالك الزيادة فوق المسموح بس", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); d.branches = branches;
    d.owner.rows = [{ branchId: "b1", branchName: "المطافي", salesPiasters: 590_000,
      targetPct: 59, wastePct: NaN, marginPct: Infinity }];
    const weak = ea(d).find(a => a.id === "weak-branch");
    expect(weak?.impactPiasters).toBe(410_000); // 1,000,000 - 590,000
    expect(weak?.why).not.toMatch(/NaN|Infinity/);
    const w = base(); w.branches = branches;
    w.owner.wastePct = 9; w.owner.monthCostPiasters = 1_000_000;
    expect(ea(w).find(a => a.id === "waste")?.impactPiasters).toBe(60_000);
    w.wasteLimitBps = -500; w.owner.wastePct = 1;
    expect(ea(w).map(a => a.id)).not.toContain("waste");
  });

  it("نص صادق: أيام NaN واحتمال ١٥٠٪ وWAPE سالب وتغطية كسرية", async () => {
    const { erxActions: ea, erxExcellence: ex } = await import("./erx");
    const d = base(); d.branches = branches;
    d.ops.ready = false; d.ops.activeDays = NaN;
    expect(ea(d).find(a => a.id === "forecast-thin")?.meta).not.toContain("NaN");
    const r = base(); r.branches = branches;
    r.ops.reorder = [{ ingredientId: "i1", name: "سمنة", baseUnit: "kg",
      stockQtyMilli: 0, dailyUseQtyMilli: 1, coverDays: 4.6, reorderQtyMilli: 1,
      costPiasters: 1000, stockoutBeforeArrivalPct: 150 },
      { ingredientId: "i2", name: "دقيق", baseUnit: "kg", stockQtyMilli: 0,
        dailyUseQtyMilli: 1, coverDays: 4.9, reorderQtyMilli: 1, costPiasters: 1000 }];
    const reorder = ea(r).find(a => a.id === "reorder");
    expect(reorder?.text).toMatch(/يكفي [4٤] أيام/);
    expect(reorder?.why).toMatch(/[1١][0٠][0٠]٪/);
    expect(reorder?.why).toMatch(/ولسه [1١] خامة/);
    expect(reorder?.dueAt).toBeTruthy();
    const e = base(); e.branches = branches; e.ops.wapePct = -50;
    e.deadLetters = [{ id: "d1", error: "x", attempts: 1, userName: "ك",
      branchName: "المطافي", firstSeenAt: new Date().toISOString(), totalPiasters: 1000 }];
    expect(ex(e).drivers.map(x => x.label)).not.toContain("توقّع بكرة دقيق");
  });

  it("اقتراح صفر يتشال والأكبر منعًا للهالك يتقدم، وباقي الموردين يتقال", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); d.branches = branches;
    d.ops.transferSuggestions = [
      { productName: "أ", sellBy: "WEIGHT", fromBranchName: "المطافي", toBranchName: "الجارحي", qtyMilli: 0 },
      { productName: "ب", sellBy: "WEIGHT", fromBranchName: "المطافي", toBranchName: "الجارحي", qtyMilli: 1000 },
      { productName: "ج", sellBy: "WEIGHT", fromBranchName: "المطافي", toBranchName: "الجارحي", qtyMilli: 999_000, expiryAvoidedQtyMilli: 999_000 }];
    expect(ea(d).map(a => a.id).filter(id => id.startsWith("sug-")))
      .toEqual(["sug-ج-المطافي-الجارحي", "sug-ب-المطافي-الجارحي"]);
    d.ops.transferSuggestions = [];
    d.ops.supplierBalances = [
      { supplierId: "s1", name: "أ", purchasedPiasters: 0, paidPiasters: 0, duePiasters: 9_000_000 },
      { supplierId: "s2", name: "ب", purchasedPiasters: 0, paidPiasters: 0, duePiasters: 8_000_000 }];
    expect(ea(d).find(a => a.id === "supplier-due")?.why).toMatch(/ولسه [1١] مورد/);
  });

  it("وردية فرع تاني/مستقبلية/قديمة مش وردية كاشير شغالة", async () => {
    const { erxActions: ea } = await import("./erx");
    const now = Date.now();
    for (const sh of [{ branchId: "b2", openedAt: new Date(now - H).toISOString() },
                      { branchId: "b1", openedAt: new Date(now + 24 * H).toISOString() },
                      { branchId: "b1", openedAt: new Date(now - 30 * 24 * H).toISOString() }]) {
      const d = base(); d.branches = branches;
      d.user = { id: "c1", name: "كاشير", role: "CASHIER", branchId: "b1" };
      d.shifts = [{ id: "s", branchName: "x", userId: "c1", userName: "ك",
        status: "OPEN", openingCashPiasters: 0, expectedCashPiasters: 0,
        expectedNowPiasters: null, countedCashPiasters: null, variancePiasters: null,
        closedAt: null, cashSalesPiasters: 0, invoices: 0, ...sh }] as Snapshot["shifts"];
      expect(ea(d, now).map(a => a.id)).toContain("no-shift");
    }
  });

  it("وحدات مختلفة ما تتجمعش، وفرع شبح ما يخلقش نقص، وتاريخ بايظ بيظهر", async () => {
    const { erxActions: ea, erxExcellence: ex } = await import("./erx");
    const d = base(); const now = Date.now(); d.branches = branches;
    const inv = (id: string, baseUnit: string, sellBy: string) => ({
      id, branchId: "fac", branchName: "المصنع", itemName: "سكر", isIngredient: true,
      productId: null, sellBy, baseUnit, qtyMilli: 4000, minStockQtyMilli: 5000,
      unitCostPiasters: 1, expiresAt: null, producedAt: new Date(now).toISOString() });
    d.inventory = [inv("i1", "kg", "WEIGHT"), inv("i2", "piece", "PIECE")] as Snapshot["inventory"];
    expect(ea(d, now).map(a => a.id)).toContain("low-stock");
    const g = base(); g.branches = branches;
    g.products = [{ id: "p1", code: "p1", name: "بسبوسة", category: "x",
      sellBy: "WEIGHT", pricePiasters: 1, shelfLifeDays: 1, minStockQtyMilli: 5000,
      active: true, stockByBranch: { ghost: 0 }, nearestExpiryByBranch: {} }] as Snapshot["products"];
    expect(ea(g, now).map(a => a.id)).not.toContain("low-stock");
    const u = base(); u.branches = branches;
    u.cakes = [cake(now, { pickupAt: "not-a-date" })] as Snapshot["cakes"];
    expect(ea(u, now).map(a => a.id)).toContain("undated");
    expect(ex(u, now).summary.total).toBeGreaterThan(0);
  });

  it("تحويل فارغ حوكمة بشرية من غير زر تنفيذ، والملخص بيحترم الأفق", async () => {
    const { erxActions: ea, erxBrief, erxVerify } = await import("./erx");
    const d = base(); const now = Date.now(); d.branches = branches;
    d.user = { id: "a1", name: "مدير", role: "ADMIN", branchId: "b1" };
    d.transfers = [{ id: "t1", code: "T1", fromBranchId: "b2", toBranchId: "b1",
      fromName: "الجارحي", toName: "المطافي", status: "PENDING", note: null,
      sentAt: null, createdAt: new Date(now).toISOString(), lines: [] }] as Snapshot["transfers"];
    const tr = ea(d, now).find(a => a.id === "tr-t1");
    expect(tr?.tier).toBe("human");
    expect(tr?.transferId).toBeUndefined();
    const p = base(); p.branches = branches;
    p.ops.supplierBalances = [{ supplierId: "s1", name: "مورد", purchasedPiasters: 0,
      paidPiasters: 0, duePiasters: 1000 }];
    expect(erxBrief(p, now).headline).toContain("أهم حاجة في الخطة");
    const before = ea(p, now);
    const after = before.map(a => ({ ...a, impactPiasters: a.impactPiasters / 10 }));
    expect(erxVerify(before, after).improved).toEqual(["supplier-due"]);
    expect(erxVerify(after, before).worsened).toEqual(["supplier-due"]);
  });

  it("أقدم رسالة عاجلة بالزمن الفعلي مش ترتيب النص", async () => {
    const { erxActions: ea } = await import("./erx");
    const d = base(); d.branches = branches;
    const msg = (id: string, title: string, createdAt: string) => ({
      id, channel: "ALL", kind: "TASK", priority: "URGENT", status: "OPEN",
      title, body: "", branchId: null, branchName: null, createdById: "u9",
      createdByName: "x", assigneeId: null, assigneeName: null,
      ackedByName: null, createdAt });
    d.messages = [msg("m1", "الأقدم فعليًا", "2026-12-30T10:00:00+02:00"),
      msg("m2", "الأحدث فعليًا", "2026-12-30T09:00:00Z")] as Snapshot["messages"];
    const fixed = new Date("2026-12-30T12:00:00Z").getTime();
    expect(ea(d, fixed).find(a => a.id === "urgent-msg")?.meta)
      .toContain("الأقدم فعليًا");
  });
});

describe("تدقيق ERX ٩٧ — أثر مخترع وlane وعدّ مزدوج وتميّز", () => {
  const H = 3600_000;
  const branches = [
    { id: "b1", code: "b1", name: "المطافي", kind: "SHOP", targetPiasters: 100_000 },
    { id: "fac", code: "fac", name: "المصنع", kind: "FACTORY", targetPiasters: 0 },
  ] as Snapshot["branches"];

  it("أثر ثابت مخترع اتشال: من غير قيمة في البيانات تقديري بصفر جنيهات", () => {
    const d = base(); const now = Date.now(); d.branches = branches;
    d.transfers = [{ id: "t1", code: "T1", fromBranchId: "fac", toBranchId: "b1",
      fromName: "المصنع", toName: "المطافي", status: "PENDING", note: null,
      sentAt: null, createdAt: new Date(now).toISOString(),
      lines: [{ id: "l", productName: "صنف مجهول", sellBy: "WEIGHT", qtyMilli: 5000, receivedQtyMilli: null }] }] as Snapshot["transfers"];
    d.messages = [{ id: "m1", channel: "ALL", kind: "TASK", priority: "URGENT",
      status: "OPEN", title: "عاجلة", body: "", branchId: null, branchName: null,
      createdById: "u9", createdByName: "x", assigneeId: null, assigneeName: null,
      ackedByName: null, createdAt: new Date(now).toISOString() }] as Snapshot["messages"];
    const a = erxActions(d, now);
    // القديم: تحويل ٢٠٠٠ج ورسالة ٤٠٠ج مخترعين
    for (const x of a) {
      expect(x.impactBasis).toBe("estimated");
      expect(x.impactPiasters).toBe(0);
    }
    expect(erxQueueSummary(d, now).measuredImpactPiasters).toBe(0);
    expect(erxQueueSummary(d, now).unmeasuredCount).toBe(a.length);
  });

  it("الأثر من بيانات الفعل: تحويل بسعر الصنف وخطر انتهاء بتكلفته", () => {
    const d = base(); const now = Date.now(); d.branches = branches;
    d.products = [{ id: "p1", code: "p1", name: "بسبوسة", category: "x", sellBy: "WEIGHT",
      pricePiasters: 20000, shelfLifeDays: 3, minStockQtyMilli: 0, active: true,
      stockByBranch: {}, nearestExpiryByBranch: {} }] as Snapshot["products"];
    d.transfers = [{ id: "t1", code: "T1", fromBranchId: "fac", toBranchId: "b1",
      fromName: "المصنع", toName: "المطافي", status: "PENDING", note: null,
      sentAt: null, createdAt: new Date(now).toISOString(),
      lines: [{ id: "l", productName: "بسبوسة", sellBy: "WEIGHT", qtyMilli: 10000, receivedQtyMilli: null }] }] as Snapshot["transfers"];
    const tr = erxActions(d, now).find((x) => x.id === "tr-t1")!;
    expect(tr.impactBasis).toBe("measured");
    expect(tr.impactPiasters).toBe(200_000); // ١٠ وحدات × ٢٠٠ج من البيانات
    const d2 = base(); d2.branches = branches;
    d2.inventory = [{ id: "i1", branchId: "b1", branchName: "المطافي", itemName: "كنافة",
      isIngredient: false, productId: "p2", sellBy: "WEIGHT", baseUnit: null,
      qtyMilli: 20000, minStockQtyMilli: 0, unitCostPiasters: 5000,
      expiresAt: new Date(now + 72 * H).toISOString(), producedAt: new Date(now).toISOString() }] as Snapshot["inventory"];
    d2.ops.expiryRisk = [{ productName: "كنافة", branchName: "المطافي", qtyMilli: 20000,
      sellBy: "WEIGHT", coverDays: 9, shelfLifeDays: 3, expectedExpiredQtyMilli: 10000 }];
    const risk = erxActions(d2, now).find((x) => x.id === "expiry-risk")!;
    expect(risk.impactBasis).toBe("measured");
    expect(risk.impactPiasters).toBe(50_000); // ١٠ وحدات هالك متوقع × ٥٠ج تكلفة، مش ٩٠٠ج ثابتة
  });

  it("lane ما بيدوسش فرق أثر مرتبتين", () => {
    const d = base(); const now = Date.now(); d.branches = branches;
    // منتهي صغير دلوقتي (١٠٠ج) مقابل مستحق مورد ضخم في الخطة (١٠٠ ألف ج)
    d.inventory = [{ id: "i1", branchId: "b1", branchName: "المطافي", itemName: "كنافة",
      isIngredient: false, productId: null, sellBy: "WEIGHT", baseUnit: null,
      qtyMilli: 1000, minStockQtyMilli: 0, unitCostPiasters: 10000,
      expiresAt: new Date(now - H).toISOString(), producedAt: new Date(now).toISOString() }] as Snapshot["inventory"];
    d.ops.supplierBalances = [{ supplierId: "s1", name: "مورد", purchasedPiasters: 0,
      paidPiasters: 0, duePiasters: 10_000_000 }];
    const a = erxActions(d, now);
    expect(a[0].id).toBe("supplier-due"); // القديم: lane now بيكسب دايمًا
    expect(a.find((x) => x.id === "expired")?.lane).toBe("now");
  });

  it("نفس جذر الانتهاء فعل واحد بأثر الأكبر مش مجموع التلاتة", () => {
    const d = base(); const now = Date.now(); d.branches = branches;
    const inv = (id: string, expiresInH: number) => ({
      id, branchId: "b1", branchName: "المطافي", itemName: "كنافة",
      isIngredient: false, productId: null, sellBy: "WEIGHT", baseUnit: null,
      qtyMilli: 10000, minStockQtyMilli: 0, unitCostPiasters: 5000,
      expiresAt: new Date(now + expiresInH * H).toISOString(),
      producedAt: new Date(now).toISOString() });
    d.inventory = [inv("i1", -1), inv("i2", 5)] as Snapshot["inventory"];
    d.ops.expiryRisk = [{ productName: "كنافة", branchName: "المطافي", qtyMilli: 20000,
      sellBy: "WEIGHT", coverDays: 9, shelfLifeDays: 3, expectedExpiredQtyMilli: 10000 }];
    const a = erxActions(d, now);
    const expiry = a.filter((x) => x.rootCause === "expiry-stock");
    expect(expiry).toHaveLength(1);
    expect(expiry[0].id).toBe("expired");
    expect(expiry[0].mergedIds).toEqual(expect.arrayContaining(["exp-soon", "expiry-risk"]));
    // كل إشارة ٥٠٠ج: المجموع القديم ١٥٠٠ج لنفس المخزون، دلوقتي ٥٠٠
    expect(expiry[0].impactPiasters).toBe(50_000);
    expect(erxQueueSummary(d, now).measuredImpactPiasters).toBe(50_000);
  });

  it("رقم التميّز اتشال والبديل ملخص بأرقام حقيقية", async () => {
    const { erxBrief } = await import("./erx");
    const d = base(); const now = Date.now(); d.branches = branches;
    d.ops.supplierBalances = [{ supplierId: "s1", name: "مورد", purchasedPiasters: 0,
      paidPiasters: 0, duePiasters: 123_456 }];
    const brief = erxBrief(d, now);
    expect(brief.excellence).toBeNull();
    expect(brief.summary).toMatchObject({ total: 1, measuredCount: 1,
      unmeasuredCount: 0, measuredImpactPiasters: 123_456 });
    expect(erxExcellence(d, now).score).toBeNull();
  });
});
