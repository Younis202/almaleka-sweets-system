import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { cairoDateKey, cairoPeriodKey, etaPayloadHash } from "@/lib/domain/growth";

/** نمو: حضور ومرتبات وتوصيل وولاء وETA على قاعدة مؤقتة حقيقية. */
const DB_PATH = `${process.env.TMPDIR ?? process.env.TEMP ?? "/tmp"}/almaleka-growth-test-${process.pid}.db`;
process.env.DATABASE_URL = `file:${DB_PATH}`;
let db: PrismaClient;
let svc: typeof import("./services");
let queries: typeof import("./queries");
let branchId = "", otherBranchId = "", productId = "", employeeId = "";
const owner = { id: "", role: "OWNER", branchId: null as string | null };
const cashier = { id: "", role: "CASHIER", branchId: "" };
const period = cairoPeriodKey(new Date());

beforeAll(async () => {
  for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true });
  execSync(`"${process.execPath}" node_modules/prisma/build/index.js db push`, { cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: `file:${DB_PATH}`, CHECKPOINT_DISABLE: "1" }, stdio: "pipe" });
  const { makeClient } = await import("./db");
  db = makeClient(`file:${DB_PATH}`);
  svc = await import("./services");
  queries = await import("./queries");
  const branch = await db.branch.create({ data: { code: "matafi", name: "ميدان المطافي" } });
  const other = await db.branch.create({ data: { code: "jarhi", name: "سيراميك الجارحي" } });
  branchId = branch.id; otherBranchId = other.id;
  const o = await db.user.create({ data: { name: "المالك", role: "OWNER", pinHash: "x" } });
  const c = await db.user.create({ data: { name: "كاشير", role: "CASHIER", branchId, pinHash: "x" } });
  owner.id = o.id; cashier.id = c.id; cashier.branchId = branchId;
  const cat = await db.category.create({ data: { name: "شرقي" } });
  const product = await db.product.create({ data: { code: "basbousa", name: "بسبوسة",
    categoryId: cat.id, sellBy: "WEIGHT", pricePiasters: 24000, shelfLifeDays: 4 } });
  productId = product.id;
  await db.inventoryBatch.create({ data: { branchId, productId, qtyMilli: 20000,
    unitCostPiasters: 14000, expiresAt: new Date(Date.now() + 3 * 86400_000) } });
  const emp = await db.employee.create({ data: { code: "emp-1", name: "محمود س.", role: "كاشير",
    branchId, userId: c.id, monthlyPiasters: 900000, restWeekday: 5,
    hiredAt: new Date(Date.now() - 40 * 86400_000) } });
  employeeId = emp.id;
  await svc.openShift(db, cashier, { branchId, openingCashPiasters: 0 });
});
afterAll(async () => { await db.$disconnect(); for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true }); });

describe("حضور ومرتبات", () => {
  it("تسجيل حضور وتعديل نفس اليوم من غير تكرار، والكاشير ما يسجلش", async () => {
    const today = cairoDateKey(new Date());
    await svc.markAttendance(db, owner, { employeeId, status: "PRESENT", date: today });
    const late = await svc.markAttendance(db, owner,
      { employeeId, status: "LATE", date: today, lateMinutes: 30, overtimeMinutes: 60 });
    expect(late.status).toBe("LATE");
    expect(await db.attendanceRecord.count({ where: { employeeId } })).toBe(1);
    await expect(svc.markAttendance(db, cashier, { employeeId, status: "PRESENT" }))
      .rejects.toThrow("صلاحياتك");
    await expect(svc.markAttendance(db, owner,
      { employeeId, status: "PRESENT", date: "2999-01-01" })).rejects.toThrow("المستقبل");
  });
  it("دفع مرتب جزئي ثم كامل مع تقفيل سلفة وقيد متوازن، والزيادة بتترفض", async () => {
    // حضور الشهر كله تقريبًا: أيام مدفوعة = أيام العمل المجدولة
    const { scheduledDaysInMonth } = await import("@/lib/domain/growth");
    const scheduled = scheduledDaysInMonth(period, 5);
    const [y, m] = period.split("-").map(Number);
    const todayKey = cairoDateKey(new Date());
    // النهاردة متسجل LATE: بيتحسب حاضر بس لو مش يوم الراحة (الجمعة) —
    // أول الشهر/يوم راحة كان بيوقع الفيكستشر (presentDays=0) مش المنطق.
    let marked = new Date(`${todayKey}T12:00:00Z`).getUTCDay() === 5 ? 0 : 1;
    for (let d = 1; d <= 31 && marked < scheduled; d++) {
      const date = `${period}-${String(d).padStart(2, "0")}`;
      if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 5) continue;
      if (date >= todayKey) continue;
      await svc.markAttendance(db, owner, { employeeId, status: "PRESENT", date });
      marked++;
    }
    // السلفة على قد المستحق الفعلي لحد النهاردة (أول الشهر المستحق
    // صغير) — تلت الصافي بسقف ٢٠٠٠ ج، عشان الصافي يفضل موجب أي يوم.
    const before = await svc.payrollSummary(db as never,
      { id: employeeId, monthlyPiasters: 900000, restWeekday: 5 }, period);
    expect(before.presentDays).toBe(marked); // المستحق لحد النهاردة، مش الشهر كله مقدمًا
    expect(before.netPiasters).toBeGreaterThan(0);
    const advancePiasters = Math.min(200000, Math.floor(before.netPiasters / 3));
    expect(advancePiasters).toBeGreaterThan(0);
    await db.payrollAdvance.create({ data: { employeeId, periodKey: period, amountPiasters: advancePiasters } });
    const summary = await svc.payrollSummary(db as never,
      { id: employeeId, monthlyPiasters: 900000, restWeekday: 5 }, period);
    expect(summary.presentDays).toBe(marked);
    expect(summary.netPiasters).toBe(before.netPiasters - advancePiasters);
    expect(summary.netPiasters).toBeGreaterThan(0);
    await expect(svc.payPayroll(db, owner,
      { employeeId, amountPiasters: summary.netPiasters + 1 })).rejects.toThrow("أكبر من الباقي");
    const half = Math.floor(summary.netPiasters / 2);
    const first = await svc.payPayroll(db, owner, { employeeId, amountPiasters: half, method: "BANK" });
    expect(first.remainingPiasters).toBe(summary.netPiasters - half);
    const rest = await svc.payPayroll(db, owner, { employeeId });
    expect(rest.remainingPiasters).toBe(0);
    await expect(svc.payPayroll(db, owner, { employeeId })).rejects.toThrow("اتدفع كله");
    const payments = await db.payrollPayment.findMany({ where: { employeeId, periodKey: period } });
    expect(payments.reduce((a, p) => a + p.amountPiasters, 0)).toBe(summary.netPiasters);
    expect(payments.reduce((a, p) => a + p.advanceClearPiasters, 0)).toBe(advancePiasters);
    const journals = await db.journalEntry.findMany({ where: { source: "payroll-pay" }, include: { lines: true } });
    for (const j of journals)
      expect(j.lines.reduce((a, l) => a + l.debitPiasters - l.creditPiasters, 0)).toBe(0);
  });
});

describe("توصيل وولاء", () => {
  let orderId = "";
  it("طلب توصيل: عميل CRM بيتعمل، والمخزون بيتحرك عند الخروج بس", async () => {
    const r = await svc.createDeliveryOrder(db, cashier, {
      branchId, customerName: "أم يوسف", phone: "٠١٠٠١٢٣٤٥٦٧", address: "شارع الجمهورية عمارة ٥",
      channel: "WHATSAPP", lines: [{ productId, qtyMilli: 1000 }],
      deliveryFeePiasters: 2500, paymentMethod: "CASH", idempotencyKey: "del-1" });
    orderId = r.order.id;
    expect(r.order.totalPiasters).toBe(24000 + 2500);
    const dup = await svc.createDeliveryOrder(db, cashier, {
      branchId, customerName: "أم يوسف", phone: "01001234567", address: "شارع الجمهورية عمارة ٥",
      channel: "WHATSAPP", lines: [{ productId, qtyMilli: 1000 }],
      deliveryFeePiasters: 2500, paymentMethod: "CASH", idempotencyKey: "del-1" });
    expect(dup.duplicate).toBe(true);
    const stock = () => db.inventoryBatch.aggregate({ where: { branchId, productId }, _sum: { qtyMilli: true } });
    expect((await stock())._sum.qtyMilli).toBe(20000); // لسه حجز
    await svc.advanceDeliveryOrder(db, cashier, orderId); // PREPARING
    expect((await stock())._sum.qtyMilli).toBe(20000);
    const out = await svc.advanceDeliveryOrder(db, cashier, orderId); // OUT
    expect(out.status).toBe("OUT_FOR_DELIVERY");
    expect(out.costPiasters).toBe(14000);
    expect((await stock())._sum.qtyMilli).toBe(19000);
    await expect(svc.createDeliveryOrder(db, cashier, {
      branchId: otherBranchId, customerName: "زبون", phone: "01009999999",
      address: "عنوان واضح هنا", lines: [{ productId, qtyMilli: 1000 }] })).rejects.toThrow("فرع تاني");
    await expect(svc.createDeliveryOrder(db, cashier, {
      branchId, customerName: "زبون", phone: "01009999999", address: "عنوان واضح هنا",
      lines: [{ productId, qtyMilli: 999000 }] })).rejects.toThrow("المخزون مش كفاية");
  });
  it("التسليم: إيراد ونقاط وزيارة، واستبدال النقاط برصيد", async () => {
    const delivered = await svc.advanceDeliveryOrder(db, cashier, orderId);
    expect(delivered.status).toBe("DELIVERED");
    expect(delivered.paidPiasters).toBe(26500);
    await expect(svc.advanceDeliveryOrder(db, cashier, orderId)).rejects.toThrow("ما بتتقدمش");
    const customer = await db.customer.findUniqueOrThrow({ where: { phone: "01001234567" } });
    expect(customer.visits).toBe(1);
    expect(customer.spentPiasters).toBe(26500);
    expect(customer.points).toBe(26); // نقطة لكل ١٠ جنيهات
    const journals = await db.journalEntry.findMany({
      where: { sourceId: orderId }, include: { lines: true } });
    expect(journals.map((j) => j.source).sort())
      .toEqual(["delivery-delivered", "delivery-dispatch", "loyalty-earn"]);
    for (const j of journals)
      expect(j.lines.reduce((a, l) => a + l.debitPiasters - l.creditPiasters, 0)).toBe(0);
    await expect(svc.redeemLoyalty(db, cashier, { customerId: customer.id, points: 27 }))
      .rejects.toThrow("أكبر من رصيد");
    const redeemed = await svc.redeemLoyalty(db, cashier, { customerId: customer.id, points: 20 });
    expect(redeemed.valuePiasters).toBe(1000);
    expect(redeemed.customer.points).toBe(6);
  });
});

describe("ETA: طابور صادق", () => {
  it("تجهيز فاتورة: QUEUED من غير بيانات، وhash مطابق، ومفيش إرسال", async () => {
    const sale = await svc.createSale(db, cashier, {
      idempotencyKey: "eta-sale-1", branchId, paymentMethod: "CASH", paidPiasters: 24000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 1000 }] });
    const r = await svc.queueEtaDocument(db, owner, { saleId: sale.sale.id });
    expect(r.document.status).toBe("QUEUED");
    expect(r.document.lastError).toContain("بيانات ETA");
    expect(r.document.submittedAt).toBeNull();
    expect(r.document.etaUuid).toBeNull();
    expect(r.document.payloadHash).toBe(etaPayloadHash(JSON.parse(r.document.payloadJson)));
    const dup = await svc.queueEtaDocument(db, owner, { saleId: sale.sale.id });
    expect(dup.duplicate).toBe(true);
    await expect(svc.queueEtaDocument(db, cashier, { saleId: sale.sale.id })).rejects.toThrow("صلاحياتك");

    // بيانات كاملة + إعادة تجهيز = READY، ولسه مش SUBMITTED
    for (const [key, value] of [["eta.taxId", "123456789"], ["eta.branchCode", "0"],
      ["eta.activityCode", "1071"], ["eta.cert", "1"], ["eta.itemCodes", "1"],
      ["eta.governate", "Fayoum"], ["eta.regionCity", "Ibsheway"]] as const)
      await db.setting.create({ data: { key, value } });
    const retried = await svc.retryEtaDocument(db, owner, r.document.id);
    expect(retried.status).toBe("READY");
    expect(retried.attempts).toBe(2);
    expect(retried.submittedAt).toBeNull();

    // فاتورة شركة من غير رقم ضريبي للمستلم = FAILED
    const sale2 = await svc.createSale(db, cashier, {
      idempotencyKey: "eta-sale-2", branchId, paymentMethod: "CARD", paidPiasters: 12000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 500 }] });
    const failed = await svc.queueEtaDocument(db, owner, { saleId: sale2.sale.id, kind: "INVOICE" });
    expect(failed.document.status).toBe("FAILED");

    // تجهيز جماعي بيكمل الباقي من غير تكرار
    const bulk = await svc.queueEtaBacklog(db, owner);
    expect(bulk.queued).toBeGreaterThanOrEqual(1); // طلب التوصيل المتسلّم
    expect(await db.etaDocument.count({ where: { status: "SUBMITTED" } })).toBe(0);
  });
});

describe("عقد data.growth في الـsnapshot ونطاق الدور", () => {
  it("المالك يشوف الكل، والكاشير ما يشوفش مرتبات ولا ETA", async () => {
    const ownerSnap = await queries.loadSnapshot(
      { id: owner.id, name: "المالك", role: "OWNER", branchId: null, mustChangePin: false });
    expect(ownerSnap.growth.payroll.employees).toHaveLength(1);
    expect(ownerSnap.growth.payroll.employees[0]).toMatchObject({
      name: "محمود س.", role: "كاشير", monthlyPiasters: 900000 });
    expect(ownerSnap.growth.payroll.totalPaidPiasters)
      .toBe(ownerSnap.growth.payroll.totalNetPiasters);
    expect(ownerSnap.growth.delivery.orders[0]).toMatchObject({ status: "DELIVERED", items: 1 });
    expect(ownerSnap.growth.delivery.todayRevenuePiasters).toBe(26500);
    expect(ownerSnap.growth.loyalty.customers[0].points).toBe(6);
    expect(ownerSnap.growth.loyalty.pointsIssued).toBe(26);
    expect(ownerSnap.growth.loyalty.pointsRedeemed).toBe(20);
    expect(ownerSnap.growth.eta.submitted).toBe(0);
    expect(ownerSnap.growth.eta.ready + ownerSnap.growth.eta.failed).toBeGreaterThanOrEqual(2);

    const cashierSnap = await queries.loadSnapshot(
      { id: cashier.id, name: "كاشير", role: "CASHIER", branchId, mustChangePin: false });
    expect(cashierSnap.growth.payroll.employees).toEqual([]);
    expect(cashierSnap.growth.eta.documents).toEqual([]);
    expect(cashierSnap.growth.delivery.orders.length).toBeGreaterThan(0);
    expect(cashierSnap.growth.loyalty.customers.length).toBeGreaterThan(0);
  });
});
