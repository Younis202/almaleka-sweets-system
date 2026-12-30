import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { payrollFromRecords, cairoPeriodKey } from "@/lib/domain/growth";
import { canonicalSaleText } from "@/lib/domain/core";

/** إصلاحات مراجعة ٢٠٢٦-١٢-٣٠: مرتب الشاشة = مرتب الصرف، مرتجع شراء
 *  مكرر، إعادة إرسال بعد نجاح، ولاء بعد الاستبدال، إشعار ETA لتوصيل،
 *  نقدية الورديات، متوقع الدرج من الدفتر، ربط خصم المدير، نطاق الفرع. */
const DB_PATH = `${process.env.TMPDIR ?? process.env.TEMP ?? "/tmp"}/almaleka-audit-fixes-test-${process.pid}.db`;
process.env.DATABASE_URL = `file:${DB_PATH}`;
let db: PrismaClient;
let svc: typeof import("./services");
let auth: typeof import("./auth");
let queries: typeof import("./queries");
let branchId = "", otherId = "", factoryId = "", productId = "", ingId = "";
const owner = { id: "", role: "OWNER", branchId: null as string | null };
const boundAdmin = { id: "", role: "ADMIN", branchId: "" };
const cashier = { id: "", role: "CASHIER", branchId: "" };
let seq = 0;
const key = (p: string) => `${p}-${++seq}-audit`;

beforeAll(async () => {
  for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true });
  execSync("npx prisma db push", { cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: `file:${DB_PATH}`, CHECKPOINT_DISABLE: "1" }, stdio: "pipe" });
  const { makeClient } = await import("./db");
  db = makeClient(`file:${DB_PATH}`);
  svc = await import("./services");
  auth = await import("./auth");
  queries = await import("./queries");
  const mkBranch = async (code: string, name: string, kind = "SHOP") =>
    db.branch.create({ data: { code, name, kind } });
  branchId = (await mkBranch("shop", "المحل")).id;
  otherId = (await mkBranch("other", "فرع تاني")).id;
  factoryId = (await mkBranch("factory", "المصنع", "FACTORY")).id;
  const mk = async (name: string, role: string, bId?: string) =>
    db.user.create({ data: { name, role, branchId: bId ?? null, pinHash: "x" } });
  owner.id = (await mk("المالك", "OWNER")).id;
  const ba = await mk("مدير فرع", "ADMIN", branchId);
  boundAdmin.id = ba.id; boundAdmin.branchId = branchId;
  const c = await mk("كاشير", "CASHIER", branchId);
  cashier.id = c.id; cashier.branchId = branchId;
  const cat = await db.category.create({ data: { name: "شرقي" } });
  productId = (await db.product.create({ data: { code: "basbousa", name: "بسبوسة",
    categoryId: cat.id, sellBy: "WEIGHT", pricePiasters: 20000, shelfLifeDays: 4 } })).id;
  ingId = (await db.ingredient.create({ data: { code: "sugar", name: "سكر",
    baseUnit: "KG", costPiastersPerUnit: 3800 } })).id;
  await db.inventoryBatch.createMany({ data: [
    { branchId, productId, qtyMilli: 500000, unitCostPiasters: 12000,
      totalCostPiasters: 6000000, expiresAt: new Date(Date.now() + 3 * 86400_000) },
    { branchId: otherId, productId, qtyMilli: 100000, unitCostPiasters: 12000,
      totalCostPiasters: 1200000, expiresAt: new Date(Date.now() + 3 * 86400_000) },
    { branchId: factoryId, ingredientId: ingId, qtyMilli: 100000, unitCostPiasters: 3800,
      totalCostPiasters: 380000 },
  ] });
});
afterAll(async () => { await db.$disconnect(); for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true }); });

describe("مرتب: الشاشة والصرف رقم واحد", () => {
  it("شغل يوم الراحة بيوم ونص، وإجازة/غياب يوم الراحة ما بيغيروش", () => {
    const periodKey = "2026-12"; // ٢٠٢٦-١٢-٠٤ جمعة
    const base = { monthlyPiasters: 260000, restWeekday: 5, periodKey, advancesPiasters: 0 };
    const worked = payrollFromRecords({ ...base,
      records: [{ date: "2026-12-04", status: "PRESENT", lateMinutes: 0, overtimeMinutes: 0 }] });
    const leave = payrollFromRecords({ ...base,
      records: [{ date: "2026-12-04", status: "LEAVE", lateMinutes: 0, overtimeMinutes: 0 }] });
    const absent = payrollFromRecords({ ...base,
      records: [{ date: "2026-12-04", status: "ABSENT", lateMinutes: 0, overtimeMinutes: 0 }] });
    expect(worked.restWorkedDays).toBe(1);
    expect(worked.netPiasters).toBeGreaterThan(leave.netPiasters);
    expect(leave.netPiasters).toBe(0);
    expect(absent.netPiasters).toBe(0);
  });
  it("مستحق زر القرار في الـsnapshot هو اللي بيتصرف فعلًا", async () => {
    const now = new Date();
    const periodKey = cairoPeriodKey(now);
    // يوم فات في الشهر الحالي نشتغل عليه كيوم راحة
    const day = Math.max(1, now.getUTCDate() - 1);
    const date = `${periodKey}-${String(day).padStart(2, "0")}`;
    const restWeekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    const emp = await svc.createEmployee(db, owner,
      { name: "موظف راحة", role: "كاشير", branchId, monthlyPiasters: 260000, restWeekday,
        hiredAt: new Date(Date.now() - 40 * 86400_000) });
    await db.attendanceRecord.create({ data: { employeeId: emp.id, branchId,
      date, status: "PRESENT", markedById: owner.id } });
    const snap = await queries.loadSnapshot(
      { id: owner.id, name: "المالك", role: "OWNER", branchId: null, mustChangePin: false });
    const row = snap.growth.payroll.employees.find((e) => e.id === emp.id)!;
    const due = Math.max(0, row.netPiasters - row.paidPiasters);
    expect(due).toBeGreaterThan(0);
    const paid = await svc.payPayroll(db, owner,
      { employeeId: emp.id, method: "BANK", idempotencyKey: key("pay") });
    expect(paid.payment.amountPiasters).toBe(due);
    expect(paid.remainingPiasters).toBe(0);
  });
});

describe("مرتجع شراء: مكرر ومتكرر", () => {
  it("سطرين مكررين ما يعدوش المشترى، والمرتجع التاني بيخصم الأول", async () => {
    const supplier = await svc.createSupplier(db, owner, { name: "مورد سكر" });
    const purchase = await svc.createPurchase(db, owner, { supplierId: supplier.id,
      branchId: factoryId,
      lines: [{ ingredientId: ingId, qtyMilli: 10000, unitCostPiasters: 3800 }] });
    await expect(svc.returnPurchase(db, owner, { purchaseId: purchase.id,
      lines: [{ ingredientId: ingId, qtyMilli: 10000 },
        { ingredientId: ingId, qtyMilli: 10000 }] }))
      .rejects.toThrow("أكبر من اللي اتشرى");
    await svc.returnPurchase(db, owner, { purchaseId: purchase.id,
      lines: [{ ingredientId: ingId, qtyMilli: 6000 }], idempotencyKey: key("pret") });
    await expect(svc.returnPurchase(db, owner, { purchaseId: purchase.id,
      lines: [{ ingredientId: ingId, qtyMilli: 6000 }] }))
      .rejects.toThrow("أكبر من اللي اتشرى");
    const done = await svc.cancelPurchase(db, owner, purchase.id);
    expect(done.status).toBe("CANCELLED");
  });
});

describe("إعادة إرسال بعد نجاح = مكررة مش خطأ حالة", () => {
  it("تسليم تورتة وإلغاء تورتة ومرتجع توصيل بنفس المفتاح", async () => {
    await svc.openShift(db, cashier, { branchId, openingCashPiasters: 100000 });
    const cake = await svc.createCakeOrder(db, cashier, { customerName: "زبون",
      customerPhone: "01000000000", description: "تورتة", branchId,
      pickupAt: new Date(Date.now() + 86400_000), totalPiasters: 50000,
      depositPiasters: 20000, idempotencyKey: key("cake") });
    await svc.advanceCakeOrder(db, cashier, cake.id);
    await svc.advanceCakeOrder(db, cashier, cake.id);
    const collectKey = key("collect");
    const delivered = await svc.collectCakeBalance(db, cashier, cake.id,
      undefined, { idempotencyKey: collectKey });
    const again = await svc.collectCakeBalance(db, cashier, cake.id,
      undefined, { idempotencyKey: collectKey });
    expect(again.id).toBe(delivered.id);
    expect(again.status).toBe("DELIVERED");

    const cake2 = await svc.createCakeOrder(db, cashier, { customerName: "زبون تاني",
      customerPhone: "01000000001", description: "تورتة", branchId,
      pickupAt: new Date(Date.now() + 86400_000), totalPiasters: 40000,
      depositPiasters: 10000, idempotencyKey: key("cake2") });
    const cancelKey = key("cancel");
    await svc.cancelCakeOrder(db, cashier, cake2.id,
      { refundPiasters: 10000, reason: "لغى", idempotencyKey: cancelKey });
    const cancelledAgain = await svc.cancelCakeOrder(db, cashier, cake2.id,
      { refundPiasters: 10000, reason: "لغى", idempotencyKey: cancelKey });
    expect(cancelledAgain.status).toBe("CANCELLED");
    expect(await db.cashMovement.count({
      where: { kind: "CAKE_REFUND", refId: cake2.id } })).toBe(1);
  });
});

describe("ولاء وتوصيل وETA", () => {
  it("النقط المستبدلة بتتخصم من رصيد العميل عند مرتجع البيع", async () => {
    const cust = await svc.createCustomer(db, cashier,
      { name: "عميل ولاء", phone: "01022222222" });
    const sale = await svc.createSale(db, cashier, { idempotencyKey: key("sale"),
      branchId, paymentMethod: "CASH", paidPiasters: 100000, customerId: cust.id,
      clientCreatedAt: new Date().toISOString(),
      lines: [{ productId, qtyMilli: 5000 }] }); // ١٠٠٠ ج = ١٠٠ نقطة
    let row = await db.customer.findUniqueOrThrow({ where: { id: cust.id } });
    expect(row.points).toBe(100);
    await svc.redeemLoyalty(db, cashier,
      { customerId: cust.id, points: 100, idempotencyKey: key("redeem") });
    row = await db.customer.findUniqueOrThrow({ where: { id: cust.id } });
    expect(row.creditPiasters).toBe(5000);
    const line = await db.saleLine.findFirstOrThrow({ where: { saleId: sale.sale.id } });
    await svc.createSaleReturn(db, owner, { saleId: sale.sale.id, reason: "رجع",
      refundMethod: "CASH", idempotencyKey: key("ret"),
      lines: [{ saleLineId: line.id, qtyMilli: 5000 }] });
    row = await db.customer.findUniqueOrThrow({ where: { id: cust.id } });
    expect(row.points).toBe(0);
    expect(row.creditPiasters).toBe(0);
  });
  it("مرتجع توصيل ليه مستند ETA بيولّد إشعار دائن، وإعادته مكررة", async () => {
    const del = await svc.createDeliveryOrder(db, cashier, { branchId,
      customerName: "زبون توصيل", phone: "01033333333", address: "شارع الجمهورية",
      lines: [{ productId, qtyMilli: 1000 }], idempotencyKey: key("del") });
    await svc.advanceDeliveryOrder(db, cashier, del.order.id);
    await svc.advanceDeliveryOrder(db, cashier, del.order.id);
    await svc.advanceDeliveryOrder(db, cashier, del.order.id);
    await svc.queueEtaDocument(db, owner, { deliveryOrderId: del.order.id });
    const retKey = key("delret");
    const returned = await svc.returnDeliveryOrder(db, owner, del.order.id,
      { reason: "رجع", refundMethod: "CASH", idempotencyKey: retKey });
    expect(returned.status).toBe("RETURNED");
    const again = await svc.returnDeliveryOrder(db, owner, del.order.id,
      { reason: "رجع", refundMethod: "CASH", idempotencyKey: retKey });
    expect(again.status).toBe("RETURNED");
    const credit = await db.etaDocument.findFirst({
      where: { deliveryOrderId: del.order.id, kind: "CREDIT_NOTE" } });
    expect(credit).toBeTruthy();
    expect(credit!.totalPiasters).toBe(del.order.totalPiasters);
  });
});

describe("درج ومحاسبة ونطاق", () => {
  it("متوقع الدرج من دفتر الحركات، والنقدية ما بتتضخمش بين الورديات", async () => {
    const shift = await db.shift.findFirstOrThrow({
      where: { branchId, status: "OPEN" } });
    await svc.drawerCashOut(db, owner, { branchId, kind: "DEPOSIT",
      amountPiasters: 20000, idempotencyKey: key("dep") });
    const ledger = await db.cashMovement.aggregate({
      where: { shiftId: shift.id }, _sum: { amountPiasters: true } });
    const snap = await queries.loadSnapshot(
      { id: owner.id, name: "المالك", role: "OWNER", branchId: null, mustChangePin: false });
    const row = snap.shifts.find((s) => s.id === shift.id)!;
    expect(row.expectedNowPiasters).toBe(ledger._sum.amountPiasters);
    const counted = ledger._sum.amountPiasters ?? 0;
    await svc.closeShift(db, cashier, { shiftId: shift.id, countedCashPiasters: counted });
    await svc.openShift(db, cashier, { branchId, openingCashPiasters: counted });
    const cashLines = await db.journalLine.aggregate({
      where: { account: "١٠١٠ نقدية" },
      _sum: { debitPiasters: true, creditPiasters: true } });
    const cashNet = (cashLines._sum.debitPiasters ?? 0)
      - (cashLines._sum.creditPiasters ?? 0);
    // نقدية الدفاتر = عهدة الوردية المفتوحة بالظبط — القفل بيطلّع
    // المعدود والفتح بيدخّله، فما بتتضخمش كل دورة.
    expect(cashNet).toBe(counted);
    const shift2 = await db.shift.findFirstOrThrow({
      where: { branchId, status: "OPEN" } });
    await svc.closeShift(db, cashier,
      { shiftId: shift2.id, countedCashPiasters: counted });
  });
  it("مدير الفرع ما يشوفش مجاميع فرع تاني في الـsnapshot", async () => {
    await svc.openShift(db, owner, { branchId: otherId, openingCashPiasters: 0 });
    await svc.createSale(db, owner, { idempotencyKey: key("other-sale"),
      branchId: otherId, paymentMethod: "CASH", paidPiasters: 20000,
      clientCreatedAt: new Date().toISOString(),
      lines: [{ productId, qtyMilli: 1000 }] });
    const snap = await queries.loadSnapshot(
      { id: boundAdmin.id, name: "مدير فرع", role: "ADMIN",
        branchId, mustChangePin: false });
    expect(snap.branchDay.every((b) => b.branchId === branchId)).toBe(true);
    expect(snap.owner.rows.every((r) => r.branchId === branchId)).toBe(true);
    const otherShift = await db.shift.findFirstOrThrow({
      where: { branchId: otherId, status: "OPEN" } });
    await svc.closeShift(db, owner,
      { shiftId: otherShift.id, countedCashPiasters: 20000 });
  });
  it("توكن خصم المدير مربوط ببصمة الفاتورة بس", async () => {
    const sale = { idempotencyKey: "k1", branchId, paymentMethod: "CASH",
      paidPiasters: 90000, clientCreatedAt: new Date().toISOString(),
      discountBps: 1000, queuedBy: cashier.id,
      payments: [{ method: "CASH", amountPiasters: 90000 }],
      lines: [{ productId, qtyMilli: 5000, unitPricePiasters: 20000 }] };
    const hashOf = (s: typeof sale) =>
      createHash("sha256").update(canonicalSaleText(s)).digest("hex");
    const token = await auth.createStepUpGrant(cashier.id, "sale-discount",
      owner.id, { payloadHash: hashOf(sale), sessionId: "sess1" });
    const bigger = { ...sale, discountBps: 5000 };
    expect(await auth.consumeStepUpGrantApprover(cashier.id, "sale-discount",
      token, { sessionId: "sess1", payloadHash: hashOf(bigger) })).toBeUndefined();
    expect(await auth.consumeStepUpGrantApprover(cashier.id, "sale-discount",
      token, { sessionId: "sess1", payloadHash: hashOf(sale) })).toBe(owner.id);
  });
});
