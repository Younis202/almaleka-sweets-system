import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { advanceCarry, buildEtaPayload, payrollNet, validateEtaDocument } from "@/lib/domain/growth";
import { arFor } from "@/lib/format";

/** انحدارات تدقيق ما بعد RAG (بحث ٥٧): كل فئة عيب ليها اختبار. */
const DB_PATH = `${process.env.TMPDIR ?? process.env.TEMP ?? "/tmp"}/almaleka-deeper-rag-test-${process.pid}.db`;
process.env.DATABASE_URL = `file:${DB_PATH}`;
let db: PrismaClient;
let svc: typeof import("./services");
let queries: typeof import("./queries");
let auth: typeof import("./auth");
let branchId = "", otherId = "", factoryId = "", catId = "";
const owner = { id: "", role: "OWNER", branchId: null as string | null };
const boundAdmin = { id: "", role: "ADMIN", branchId: "" };
const cashier = { id: "", role: "CASHIER", branchId: "" };
const cashier2 = { id: "", role: "CASHIER", branchId: "" };
const factoryUser = { id: "", role: "FACTORY", branchId: "" };
let seq = 0;
const key = (p: string) => `${p}-${++seq}-rag57`;
const userOf = (a: typeof owner) => ({
  id: a.id, name: "x", role: a.role as never, branchId: a.branchId, mustChangePin: false,
});
async function mkProduct(name: string, sellBy = "PIECE", pricePiasters = 20000) {
  return (await db.product.create({ data: {
    code: `p-${++seq}`, name, categoryId: catId, sellBy, pricePiasters, shelfLifeDays: 4,
  } })).id;
}
async function stock(productId: string, qtyMilli: number, unitCostPiasters = 5000,
  branch = branchId, expiresInDays: number | null = 2) {
  return db.inventoryBatch.create({ data: { branchId: branch, productId, qtyMilli,
    unitCostPiasters, totalCostPiasters: Math.round(qtyMilli / 1000 * unitCostPiasters),
    expiresAt: expiresInDays === null ? null : new Date(Date.now() + expiresInDays * 86400_000) } });
}
const sell = (actor: typeof cashier, productId: string, qtyMilli = 1000, extra = {}) =>
  svc.createSale(db, actor, { idempotencyKey: key("sale"), branchId,
    paymentMethod: "CASH", paidPiasters: 100000, clientCreatedAt: new Date().toISOString(),
    lines: [{ productId, qtyMilli }], ...extra });

beforeAll(async () => {
  for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true });
  execSync(`"${process.execPath}" node_modules/prisma/build/index.js db push`,
    { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: `file:${DB_PATH}`, CHECKPOINT_DISABLE: "1" }, stdio: "pipe" });
  const { makeClient } = await import("./db");
  db = makeClient(`file:${DB_PATH}`);
  svc = await import("./services");
  queries = await import("./queries");
  auth = await import("./auth");
  branchId = (await db.branch.create({ data: { code: "shop", name: "المحل" } })).id;
  otherId = (await db.branch.create({ data: { code: "other", name: "فرع تاني" } })).id;
  factoryId = (await db.branch.create({ data: { code: "factory", name: "المصنع", kind: "FACTORY" } })).id;
  const mk = async (name: string, role: string, bId?: string) =>
    db.user.create({ data: { name, role, branchId: bId ?? null, pinHash: "x" } });
  owner.id = (await mk("المالك", "OWNER")).id;
  boundAdmin.id = (await mk("مدير فرع", "ADMIN", branchId)).id; boundAdmin.branchId = branchId;
  cashier.id = (await mk("كاشير", "CASHIER", branchId)).id; cashier.branchId = branchId;
  cashier2.id = (await mk("كاشير تاني", "CASHIER", branchId)).id; cashier2.branchId = branchId;
  factoryUser.id = (await mk("مصنع", "FACTORY", factoryId)).id; factoryUser.branchId = factoryId;
  catId = (await db.category.create({ data: { name: "شرقي" } })).id;
  await svc.openShift(db, cashier, { branchId, openingCashPiasters: 100000 });
});
afterAll(async () => { await db.$disconnect(); for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true }); });

describe("١-٢ أفضل مبيعًا ومرتجع بالتشغيلة", () => {
  it("صنف اتوقف بعد بيع آخر ١٤ يوم ما بيوقعش snapshot الكاشير/المصنع", async () => {
    const pid = await mkProduct("هيتوقف");
    await stock(pid, 5000);
    await sell(cashier, pid);
    await db.product.update({ where: { id: pid }, data: { active: false } });
    const snap = await queries.loadSnapshot(userOf(cashier));
    expect(snap.ops.bestSellers.some((b) => b.productId === pid)).toBe(false);
    const snapF = await queries.loadSnapshot(userOf(factoryUser));
    expect(snapF.ops.bestSellers).toEqual([]);
  });

  it("مرتجع بياخد تكلفة تشغيلته الأصلية ومفيش consumedCost سالب", async () => {
    const pid = await mkProduct("تشغيلتين");
    const cheap = await stock(pid, 2000, 100, branchId, 1);
    const dear = await stock(pid, 2000, 10000, branchId, 3);
    const { sale } = await sell(cashier, pid, 3000);
    const line = await db.saleLine.findFirstOrThrow({ where: { saleId: sale.id } });
    await svc.createSaleReturn(db, cashier, { saleId: sale.id, reason: "رجوع",
      idempotencyKey: key("ret"), lines: [{ saleLineId: line.id, qtyMilli: 2000 }] });
    const cheapAfter = await db.inventoryBatch.findUniqueOrThrow({ where: { id: cheap.id } });
    const dearAfter = await db.inventoryBatch.findUniqueOrThrow({ where: { id: dear.id } });
    expect(cheapAfter.consumedCostPiasters).toBe(0);
    expect(dearAfter.consumedCostPiasters).toBe(10000);
    const allocs = await db.saleReturnAllocation.findMany({
      where: { returnLine: { saleReturn: { saleId: sale.id } } } });
    expect(allocs.reduce((a, x) => a + x.costPiasters, 0)).toBe(200);
    await svc.createSaleReturn(db, cashier, { saleId: sale.id, reason: "رجوع",
      idempotencyKey: key("ret"), lines: [{ saleLineId: line.id, qtyMilli: 1000 }] });
    expect((await db.inventoryBatch.findUniqueOrThrow({ where: { id: dear.id } }))
      .consumedCostPiasters).toBe(0);
  });
});

describe("٣ دفتر الدرج وحساب كاش الفرع", () => {
  it("مصروف إدارة كاش ما بيتلزقش في وردية الكاشير وبيتحسب في حساب الفرع", async () => {
    const shift = await db.shift.findFirstOrThrow({ where: { userId: cashier.id, status: "OPEN" } });
    const before = await db.cashMovement.aggregate({ where: { shiftId: shift.id },
      _sum: { amountPiasters: true } });
    await svc.createExpense(db, owner, { branchId, category: "نقل",
      amountPiasters: 7000, method: "CASH", idempotencyKey: key("exp") });
    const after = await db.cashMovement.aggregate({ where: { shiftId: shift.id },
      _sum: { amountPiasters: true } });
    expect(after._sum.amountPiasters).toBe(before._sum.amountPiasters);
    const orphan = await db.cashMovement.findFirstOrThrow({
      where: { kind: "EXPENSE", branchId }, orderBy: { createdAt: "desc" } });
    expect(orphan.shiftId).toBeNull();
    const snap = await queries.loadSnapshot(userOf(owner));
    expect(snap.owner.branchCashPiasters).toBeLessThanOrEqual(-7000);
    expect(snap.owner.drawerCashPiasters).toBeGreaterThan(0);
  });
});

describe("٤ المعلقة عند الاستهلاك", () => {
  it("صاحب/انتهاء/سلة معدلة/خصم/سعر متغير كلها بتترفض، والسليمة بتعدي مرة", async () => {
    const pid = await mkProduct("معلقة");
    await stock(pid, 20000);
    const held = await svc.holdInvoice(db, cashier,
      { branchId, cart: { [pid]: 1000 }, idempotencyKey: key("hold") });
    // درج واحد وردية واحدة: الكاشير التاني بييجي بعد قفل وردية الأول
    const shift1 = await db.shift.findFirstOrThrow({ where: { userId: cashier.id, status: "OPEN" } });
    const expected = (await db.cashMovement.aggregate({ where: { shiftId: shift1.id },
      _sum: { amountPiasters: true } }))._sum.amountPiasters ?? 0;
    await svc.closeShift(db, cashier, { shiftId: shift1.id, countedCashPiasters: expected });
    await svc.openShift(db, cashier2, { branchId, openingCashPiasters: expected });
    await expect(sell(cashier2, pid, 1000, { heldInvoiceId: held.id }))
      .rejects.toThrow("كاشير تاني");
    const shift2 = await db.shift.findFirstOrThrow({ where: { userId: cashier2.id, status: "OPEN" } });
    await svc.closeShift(db, cashier2, { shiftId: shift2.id, countedCashPiasters: expected });
    await svc.openShift(db, cashier, { branchId, openingCashPiasters: expected });
    await expect(sell(cashier, pid, 2000, { heldInvoiceId: held.id }))
      .rejects.toThrow("اتعدلت");
    await expect(sell(cashier, pid, 1000, { heldInvoiceId: held.id, discountBps: 500 }))
      .rejects.toThrow("اتعدلت");
    await db.product.update({ where: { id: pid }, data: { pricePiasters: 21000 } });
    await expect(sell(cashier, pid, 1000, { heldInvoiceId: held.id }))
      .rejects.toThrow("اتغيّر");
    await db.product.update({ where: { id: pid }, data: { pricePiasters: 20000 } });
    const ok = await sell(cashier, pid, 1000, { heldInvoiceId: held.id });
    expect(ok.sale.totalPiasters).toBe(20000);
    await expect(sell(cashier, pid, 1000, { heldInvoiceId: held.id }))
      .rejects.toThrow("اتستهلكت");
    const held2 = await svc.holdInvoice(db, cashier,
      { branchId, cart: { [pid]: 1000 }, idempotencyKey: key("hold") });
    await db.heldInvoice.update({ where: { id: held2.id },
      data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(sell(cashier, pid, 1000, { heldInvoiceId: held2.id }))
      .rejects.toThrow("انتهت");
  });
});

describe("٥ نطاق المدير المربوط", () => {
  it("ولاء/رسايل/تدقيق/محاسبة/مستخدمين ما بتتسربش من فرع تاني", async () => {
    await db.customer.create({ data: { name: "عميل فرعنا", phone: "01000000001", branchId } });
    await db.customer.create({ data: { name: "عميل الفرع التاني", phone: "01000000002", branchId: otherId } });
    await db.workMessage.create({ data: { channel: "BRANCH", kind: "NOTE", title: "رسالة فرعنا",
      body: "x", branchId, createdById: owner.id } });
    await db.workMessage.create({ data: { channel: "BRANCH", kind: "NOTE", title: "رسالة سرية تانية",
      body: "x", branchId: otherId, createdById: owner.id } });
    const snap = await queries.loadSnapshot(userOf(boundAdmin));
    expect(snap.growth.loyalty.customers.some((c) => c.name === "عميل الفرع التاني")).toBe(false);
    expect(snap.messages.some((m) => m.title === "رسالة سرية تانية")).toBe(false);
    expect(snap.audit).toEqual([]);
    expect(snap.accounting.trial).toEqual([]);
    expect(snap.owner.netProfitPiasters).toBeNull();
    await expect(queries.loadSnapshotSection(userOf(boundAdmin), "audit"))
      .rejects.toThrow("العام");
    await expect(queries.loadSnapshotSection(userOf(boundAdmin), "journals"))
      .rejects.toThrow("العامة");
  });
});

describe("٦ ولاء ورصيد في البيع", () => {
  it("استبدال ثم دفع CREDIT وكسب نقاط، والناقص بيترفض", async () => {
    const pid = await mkProduct("ولاء");
    await stock(pid, 20000);
    const customer = await db.customer.create({ data: {
      name: "عميل ولاء", phone: "01000000003", branchId, points: 100 } });
    const redeemed = await svc.redeemLoyalty(db, cashier,
      { customerId: customer.id, points: 100, idempotencyKey: key("redeem") });
    expect(redeemed.valuePiasters).toBe(5000);
    await expect(svc.createSale(db, cashier, { idempotencyKey: key("sale"), branchId,
      paymentMethod: "CREDIT", customerId: customer.id, paidPiasters: 20000, clientCreatedAt: new Date().toISOString(),
      lines: [{ productId: pid, qtyMilli: 1000 }] })).rejects.toThrow("رصيد");
    const { sale } = await svc.createSale(db, cashier, { idempotencyKey: key("sale"), branchId,
      paymentMethod: "SPLIT", customerId: customer.id, paidPiasters: 15000, clientCreatedAt: new Date().toISOString(),
      payments: [{ method: "CREDIT", amountPiasters: 5000 },
        { method: "CASH", amountPiasters: 15000 }],
      lines: [{ productId: pid, qtyMilli: 1000 }] });
    expect(sale.totalPiasters).toBe(20000);
    const after = await db.customer.findUniqueOrThrow({ where: { id: customer.id } });
    expect(after.creditPiasters).toBe(0);
    expect(after.points).toBe(15); // على الجزء غير الرصيدي
  });
});

describe("٨-٩ طلب OR وصافي حقيقي", () => {
  it("توصيل وتورتة مربوطة بيبانوا في الطلب/الأكثر مبيعًا", async () => {
    const pid = await mkProduct("توصيل بس");
    await stock(pid, 20000);
    const { order } = await svc.createDeliveryOrder(db, cashier, { branchId,
      customerName: "زبون توصيل", phone: "01000000004", address: "شارع طويل كفاية",
      lines: [{ productId: pid, qtyMilli: 10000 }], idempotencyKey: key("del") });
    await svc.advanceDeliveryOrder(db, cashier, order.id);
    await svc.advanceDeliveryOrder(db, cashier, order.id);
    await svc.advanceDeliveryOrder(db, cashier, order.id);
    const cakePid = await mkProduct("تورتة جاهزة");
    await stock(cakePid, 10000);
    const cake = await svc.createCakeOrder(db, cashier, { customerName: "زبون تورتة",
      customerPhone: "01000000005", description: "تورتة", branchId,
      pickupAt: new Date(Date.now() + 86400_000), totalPiasters: 500000,
      depositPiasters: 10000, productId: cakePid, qtyMilli: 1000,
      idempotencyKey: key("cake") });
    await svc.advanceCakeOrder(db, cashier, cake.id);
    await svc.advanceCakeOrder(db, cashier, cake.id);
    await svc.collectCakeBalance(db, cashier, cake.id, undefined,
      { idempotencyKey: key("collect") });
    // نافذة OR أيام كاملة لحد امبارح — التسليم بيتحسب في يومه
    const yesterday = new Date(Date.now() - 86400_000);
    await db.deliveryOrder.update({ where: { id: order.id }, data: { deliveredAt: yesterday } });
    await db.cakeOrder.update({ where: { id: cake.id }, data: { deliveredAt: yesterday } });
    const snap = await queries.loadSnapshot(userOf(owner));
    expect(snap.ops.bestSellers.some((b) => b.productId === pid)).toBe(true);
    expect(snap.ops.bestSellers.some((b) => b.productId === cakePid)).toBe(true);
    expect(snap.owner.netProfitPiasters).not.toBeNull();
  });
});

describe("١٠ سلفة ومرتب وموظف", () => {
  const period = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }).slice(0, 7);
  async function attendance(employeeId: string, days: number) {
    const [y, m] = period.split("-").map(Number);
    const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
    let made = 0;
    for (let d = 1; d <= total && made < days; d++) {
      const date = `${period}-${String(d).padStart(2, "0")}`;
      if (new Date(`${date}T12:00:00Z`).getUTCDay() === 5) continue;
      await db.attendanceRecord.create({ data: { employeeId, branchId, date,
        status: "PRESENT", markedById: owner.id } });
      made++;
    }
    return made;
  }
  it("سلفة المرتب كله بتتسوى بصفر كاش وبتقفل الالتزام", async () => {
    const emp = await svc.createEmployee(db, owner, { name: "موظف كامل", role: "كاشير",
      branchId, monthlyPiasters: 100000, idempotencyKey: key("emp"),
      hiredAt: new Date(Date.now() - 40 * 86400_000) });
    const scheduled = await attendance(emp.id, 31);
    expect(scheduled).toBeGreaterThan(20);
    await svc.createPayrollAdvance(db, owner, { employeeId: emp.id,
      amountPiasters: 100000, periodKey: period, idempotencyKey: key("adv") });
    const r = await svc.payPayroll(db, owner, { employeeId: emp.id, amountPiasters: 0,
      periodKey: period, idempotencyKey: key("pay") });
    expect(r.payment.amountPiasters).toBe(0);
    expect(r.payment.advanceClearPiasters).toBe(100000);
    const journal = await db.journalEntry.findFirstOrThrow({
      where: { source: "payroll-pay", sourceId: r.payment.id }, include: { lines: true } });
    expect(journal.lines.find((l) => l.account.includes("مرتبات"))?.debitPiasters).toBe(100000);
  });
  it("فائض سلفة فوق المستحق بيترحل للفترة الجاية", async () => {
    const emp = await svc.createEmployee(db, owner, { name: "موظف فائض", role: "عامل",
      branchId, monthlyPiasters: 100000, idempotencyKey: key("emp"),
      hiredAt: new Date(Date.now() - 40 * 86400_000) });
    await attendance(emp.id, 5);
    await svc.createPayrollAdvance(db, owner, { employeeId: emp.id,
      amountPiasters: 100000, periodKey: period, idempotencyKey: key("adv") });
    const sum = await svc.payrollSummary(db as never, emp, period);
    expect(sum.advanceExcessPiasters).toBeGreaterThan(50000);
    const [y, m] = period.split("-").map(Number);
    const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
    const nextSum = await svc.payrollSummary(db as never, emp, next);
    expect(nextSum.carriedPiasters).toBe(sum.advanceExcessPiasters);
    expect(payrollNet({ monthlyPiasters: 100000, paidDays: 5, absentDays: 0,
      lateMinutes: 0, overtimeMinutes: 0, advancesPiasters: 100000,
      scheduledDays: 26 }).advanceExcessPiasters).toBeGreaterThan(0);
    expect(advanceCarry([{ periodKey: "2026-01", advancesPiasters: 100,
      clearedPiasters: 0, grossPiasters: 40 }], "2026-02").carriedPiasters).toBe(60);
  });
  it("تعديل موظف وإعادة تفعيله بنطاق الفرع", async () => {
    const emp = await svc.createEmployee(db, owner, { name: "موظف تعديل", role: "عامل",
      branchId, monthlyPiasters: 80000, idempotencyKey: key("emp") });
    const edited = await svc.updateEmployee(db, boundAdmin, emp.id,
      { monthlyPiasters: 90000, role: "مشرف" });
    expect(edited.monthlyPiasters).toBe(90000);
    await expect(svc.updateEmployee(db, boundAdmin, emp.id, { branchId: otherId }))
      .rejects.toThrow();
    await svc.terminateEmployee(db, owner, emp.id);
    const back = await svc.updateEmployee(db, owner, emp.id, { active: true });
    expect(back.active).toBe(true);
  });
});

describe("١١ ETA", () => {
  it("مرتجع توصيل قبل تجهيز المستند بيطلع أصلي وإشعار دائن", async () => {
    const pid = await mkProduct("eta توصيل");
    await stock(pid, 10000);
    const { order } = await svc.createDeliveryOrder(db, cashier, { branchId,
      customerName: "زبون eta", phone: "01000000006", address: "عنوان طويل كفاية",
      lines: [{ productId: pid, qtyMilli: 1000 }], idempotencyKey: key("del") });
    await svc.advanceDeliveryOrder(db, cashier, order.id);
    await svc.advanceDeliveryOrder(db, cashier, order.id);
    await svc.advanceDeliveryOrder(db, cashier, order.id);
    await svc.returnDeliveryOrder(db, owner, order.id,
      { reason: "رجع", idempotencyKey: key("dret") });
    const docs = await db.etaDocument.findMany({ where: { deliveryOrderId: order.id } });
    expect(docs.some((d) => d.kind !== "CREDIT_NOTE")).toBe(true);
    expect(docs.some((d) => d.kind === "CREDIT_NOTE")).toBe(true);
  });
  it("المحافظة من الإعدادات وتاريخ أوفلاين هو تاريخ الإصدار", async () => {
    const cfg = { taxId: "123456789", branchCode: "0", activityCode: "1234",
      certificateReady: true, itemCodesRegistered: true,
      governate: null, regionCity: null };
    const doc = { kind: "RECEIPT", internalId: "x1", issuedAt: new Date(),
      totalPiasters: 1000, lines: [{ description: "صنف", itemCode: "a1",
        unitType: "EA", qtyMilli: 1000, unitPricePiasters: 1000, lineTotalPiasters: 1000 }] };
    expect(validateEtaDocument(cfg, doc).error).toContain("محافظة");
    const payload = buildEtaPayload({ ...cfg, governate: "Giza", regionCity: "Dokki" }, doc);
    expect(payload.issuer.address.governate).toBe("Giza");
    const pid = await mkProduct("eta أوفلاين");
    await stock(pid, 5000);
    const yesterday = new Date(Date.now() - 86400_000);
    const { sale } = await sell(cashier, pid, 1000);
    await db.sale.update({ where: { id: sale.id }, data: { clientCreatedAt: yesterday } });
    const { document } = await svc.queueEtaDocument(db, owner, { saleId: sale.id });
    const parsed = JSON.parse(document.payloadJson) as { dateTimeIssued: string };
    expect(parsed.dateTimeIssued.slice(0, 10)).toBe(yesterday.toISOString().slice(0, 10));
  });
});

describe("١٢ كسور وصلاحية فاضية", () => {
  it("نص قطعة في مرتجع بيع وشراء واستلام تحويل بيترفض", async () => {
    const pid = await mkProduct("قطع");
    await stock(pid, 10000);
    const { sale } = await sell(cashier, pid, 2000);
    const line = await db.saleLine.findFirstOrThrow({ where: { saleId: sale.id } });
    await expect(svc.createSaleReturn(db, cashier, { saleId: sale.id, reason: "x",
      idempotencyKey: key("ret"), lines: [{ saleLineId: line.id, qtyMilli: 500 }] }))
      .rejects.toThrow();
    const ing = await db.ingredient.create({ data: { code: `ing-${++seq}`,
      name: "بيض", baseUnit: "PIECE", costPiastersPerUnit: 500 } });
    const supplier = await db.supplier.create({ data: { name: "مورد بيض" } });
    const purchase = await svc.createPurchase(db, owner, { supplierId: supplier.id,
      branchId: factoryId, idempotencyKey: key("pur"),
      lines: [{ ingredientId: ing.id, qtyMilli: 10000, unitCostPiasters: 500 }] });
    await expect(svc.returnPurchase(db, owner, { purchaseId: purchase.id,
      lines: [{ ingredientId: ing.id, qtyMilli: 500 }], idempotencyKey: key("pret") }))
      .rejects.toThrow();
    const tr = await svc.createTransfer(db, owner, { fromBranchId: branchId,
      toBranchId: otherId, lines: [{ productId: pid, qtyMilli: 2000 }],
      idempotencyKey: key("tr") });
    await svc.approveTransfer(db, boundAdmin, tr.id);
    const tline = await db.transferLine.findFirstOrThrow({ where: { transferId: tr.id } });
    const otherCashier = { id: cashier2.id, role: "ADMIN", branchId: otherId };
    await expect(svc.receiveTransfer(db, otherCashier, tr.id,
      [{ lineId: tline.id, receivedQtyMilli: 500 }])).rejects.toThrow();
  });
  it("استلام جزئي بياخد الأقرب انتهاء قبل اللي من غير صلاحية", async () => {
    const pid = await mkProduct("صلاحية");
    await stock(pid, 1000, 5000, branchId, null);
    await stock(pid, 1000, 5000, branchId, 1);
    const tr = await svc.createTransfer(db, owner, { fromBranchId: branchId,
      toBranchId: otherId, lines: [{ productId: pid, qtyMilli: 2000 }],
      idempotencyKey: key("tr") });
    await svc.approveTransfer(db, boundAdmin, tr.id);
    const tline = await db.transferLine.findFirstOrThrow({ where: { transferId: tr.id } });
    await svc.receiveTransfer(db, { id: owner.id, role: "OWNER", branchId: null }, tr.id,
      [{ lineId: tline.id, receivedQtyMilli: 1000 }]);
    const dest = await db.inventoryBatch.findMany({
      where: { branchId: otherId, productId: pid, qtyMilli: { gt: 0 } } });
    expect(dest).toHaveLength(1);
    expect(dest[0].expiresAt).not.toBeNull();
  });
});

describe("١٣ تورتة: رد وحجز", () => {
  it("رد عربون فيزا كاش بيترفض، والمحجوز ما بيتباعش مرتين", async () => {
    const cake = await svc.createCakeOrder(db, cashier, { customerName: "زبون فيزا",
      customerPhone: "01000000007", description: "تورتة", branchId,
      pickupAt: new Date(Date.now() + 86400_000), totalPiasters: 20000,
      depositPiasters: 10000, depositMethod: "CARD", idempotencyKey: key("cake") });
    await expect(svc.cancelCakeOrder(db, owner, cake.id, { refundPiasters: 10000,
      reason: "لغى", refundMethod: "CASH", idempotencyKey: key("cancel") }))
      .rejects.toThrow("نفس طريقة");
    const pid = await mkProduct("محجوز");
    await stock(pid, 1000);
    const mk = () => svc.createCakeOrder(db, cashier, { customerName: "زبون حجز",
      customerPhone: "01000000008", description: "تورتة جاهزة", branchId,
      pickupAt: new Date(Date.now() + 86400_000), totalPiasters: 20000,
      depositPiasters: 0, productId: pid, qtyMilli: 1000, idempotencyKey: key("cake") });
    const first = await mk(); const second = await mk();
    for (const c of [first, second]) {
      await svc.advanceCakeOrder(db, cashier, c.id);
      await svc.advanceCakeOrder(db, cashier, c.id);
    }
    await expect(svc.collectCakeBalance(db, cashier, first.id, undefined,
      { idempotencyKey: key("collect") })).rejects.toThrow("محجوز");
  });
});

describe("١٤ تصاريح الرقم", () => {
  it("فشل العملية بيرجع التصريح، وإعادة نفس المفتاح والتوكن مكررة آمنة", async () => {
    const token = await auth.createStepUpGrant(owner.id, "payroll", undefined,
      { entityId: "emp-x" });
    await auth.withGrantScope(async () => {
      auth.setGrantOperationKey("op-1");
      expect(await auth.consumeStepUpGrant(owner.id, "payroll", token,
        { entityId: "emp-x" })).toBe(true);
      await auth.restoreTrackedGrants();
      expect(await auth.consumeStepUpGrant(owner.id, "payroll", token,
        { entityId: "emp-x" })).toBe(true);
      // إعادة نفس العملية بنفس التوكن بعد نجاحها
      expect(await auth.consumeStepUpGrant(owner.id, "payroll", token,
        { entityId: "emp-x" })).toBe(true);
      auth.setGrantOperationKey("op-2");
      expect(await auth.consumeStepUpGrant(owner.id, "payroll", token,
        { entityId: "emp-x" })).toBe(false);
    });
  });
});

describe("١٥ توصيل مقدم وناقص", () => {
  it("مقدم وقبض جزئي وناقص مستحق، والمرتجع بيرد المدفوع بس", async () => {
    const pid = await mkProduct("ناقص قبض");
    await stock(pid, 10000);
    const { order } = await svc.createDeliveryOrder(db, cashier, { branchId,
      customerName: "زبون ناقص", phone: "01000000009", address: "عنوان طويل كفاية",
      lines: [{ productId: pid, qtyMilli: 1000 }], prepaidPiasters: 4000,
      idempotencyKey: key("del") });
    expect(order.paidPiasters).toBe(4000);
    await svc.advanceDeliveryOrder(db, cashier, order.id);
    await svc.advanceDeliveryOrder(db, cashier, order.id);
    const delivered = await svc.advanceDeliveryOrder(db, cashier, order.id,
      { collectedPiasters: 13000 });
    expect(delivered.paidPiasters).toBe(17000);
    expect(delivered.shortPiasters).toBe(3000);
    const cash = await db.cashMovement.aggregate({
      where: { refId: order.id, kind: "DELIVERY" }, _sum: { amountPiasters: true } });
    expect(cash._sum.amountPiasters).toBe(13000);
    const journal = await db.journalEntry.findFirstOrThrow({
      where: { source: "delivery-delivered", sourceId: order.id }, include: { lines: true } });
    expect(journal.lines.find((l) => l.account.includes("مستحق عند عملاء"))
      ?.debitPiasters).toBe(3000);
    await svc.returnDeliveryOrder(db, owner, order.id,
      { reason: "رجع", idempotencyKey: key("dret") });
    const refundCash = await db.cashMovement.aggregate({
      where: { refId: order.id, kind: "RETURN" }, _sum: { amountPiasters: true } });
    expect(refundCash._sum.amountPiasters).toBe(-17000);
  });
});

describe("١٦ وصفة متوقفة وhydration", () => {
  it("إنشاء وصفة فوق متوقفة بيفعّلها بدل خطأ فريد", async () => {
    const pid = await mkProduct("وصفة");
    const ing = await db.ingredient.create({ data: { code: `ing-${++seq}`,
      name: "دقيق", baseUnit: "KG", costPiastersPerUnit: 3000 } });
    const recipe = await svc.createRecipe(db, owner, { productId: pid,
      batchLabel: "صاج", yieldQtyMilli: 10000, labourPiasters: 0,
      packagingPiasters: 0, overheadPiasters: 0, expectedWasteBps: 300,
      lines: [{ ingredientId: ing.id, qtyMilli: 2000 }], idempotencyKey: key("rec") });
    await svc.updateRecipe(db, owner, recipe.id, { active: false });
    const again = await svc.createRecipe(db, owner, { productId: pid,
      batchLabel: "صاج جديد", yieldQtyMilli: 12000, labourPiasters: 100,
      packagingPiasters: 0, overheadPiasters: 0, expectedWasteBps: 300,
      lines: [{ ingredientId: ing.id, qtyMilli: 2500 }], idempotencyKey: key("rec") });
    expect(again.id).toBe(recipe.id);
    expect(again.active).toBe(true);
    expect(again.yieldQtyMilli).toBe(12000);
  });
  it("أرقام الدخول بلغة صريحة ثابتة بين الخادم والعميل", () => {
    expect(arFor("en", 5)).toBe("5");
    expect(arFor("en", 0)).toBe("0");
    expect(arFor("ar", 5)).toBe("٥");
  });
});

describe("١٧ نطاق مربوط/OR في queries", () => {
  it("bound admin: أرصدة موردين عامة فاضية، وأقرب صلاحية مستقبلية وفرعه بس", async () => {
    const supplier = await db.supplier.create({ data: { name: "مورد عام مخصوص" } });
    await db.purchase.create({ data: { code: `PUR-${++seq}`, supplierId: supplier.id,
      branchId: otherId, totalPiasters: 123000, status: "RECEIVED" } });
    const pid = await mkProduct("صلاحية مخصوصة");
    await stock(pid, 3000, 5000, branchId, -1);
    await stock(pid, 4000, 5000, branchId, 3);
    await stock(pid, 9000, 5000, otherId, 1);
    const bound = await queries.loadSnapshot(userOf(boundAdmin));
    expect(bound.ops.supplierBalances).toEqual([]);
    const prod = bound.products.find((p) => p.id === pid)!;
    expect(Object.keys(prod.stockByBranch)).not.toContain(otherId);
    const nearest = prod.nearestExpiryByBranch[branchId];
    expect(nearest).toBeTruthy();
    expect(new Date(nearest as string).getTime()).toBeGreaterThan(Date.now());
    const own = await queries.loadSnapshot(userOf(owner));
    expect(own.ops.supplierBalances.some((s) => s.name === "مورد عام مخصوص")).toBe(true);
  });

  it("رسايل FACTORY وMANAGEMENT المسندة باينة لأصحابها في snapshot", async () => {
    await db.workMessage.createMany({ data: [
      { channel: "FACTORY", kind: "TASK", title: "رسالة مصنع مخصوصة", body: "x",
        branchId: factoryId, createdById: owner.id },
      { channel: "MANAGEMENT", kind: "TASK", title: "إدارة مسندة للكاشير", body: "x",
        branchId, createdById: owner.id, assigneeId: cashier.id },
    ] });
    const fac = await queries.loadSnapshot(userOf(factoryUser));
    expect(fac.messages.some((m) => m.title === "رسالة مصنع مخصوصة")).toBe(true);
    const cash = await queries.loadSnapshot(userOf(cashier));
    expect(cash.messages.some((m) => m.title === "إدارة مسندة للكاشير")).toBe(true);
    const cash2 = await queries.loadSnapshot(userOf(cashier2));
    expect(cash2.messages.some((m) => m.title === "إدارة مسندة للكاشير")).toBe(false);
  });

  it("تحويل معلّق بيقلل احتياج المستقبل، وتوقّع غايب ما يعلنش المستقبلي هالك", async () => {
    const pid = await mkProduct("احتياج معلّق");
    await db.product.update({ where: { id: pid }, data: { minStockQtyMilli: 10000 } });
    await stock(pid, 2000, 5000, branchId, 3);
    await db.transfer.create({ data: { code: `TR-${++seq}`, fromBranchId: factoryId,
      toBranchId: branchId, status: "PENDING",
      lines: { create: [{ productId: pid, qtyMilli: 8000 }] } } });
    const snap = await queries.loadSnapshot(userOf(owner));
    const row = snap.ops.forecast.find((f) => f.productId === pid);
    expect(row).toBeTruthy();
    const need = row!.branchNeed.find((b) => b.branchId === branchId)!;
    expect(need.needQtyMilli).toBe(0);
    // مفيش مبيعات = مفيش توقّع: المخزون المستقبلي مش هالك مؤكد
    expect(row!.expectedExpiredQtyMilli ?? 0).toBe(0);
    expect(snap.ops.expiryRisk.some((r) => r.productName === "احتياج معلّق")).toBe(false);
  });
});
