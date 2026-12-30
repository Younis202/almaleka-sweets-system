import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { productionPlan } from "@/lib/domain/ops";
import { parseScaleLine } from "@/lib/domain/devices";
import { customerSafe } from "@/lib/domain/voice";

/** تدقيق أعمق: تكلفة تحويل بالقرش، مرتجع شراء بسعر الشراء، حجز تورت،
 *  رد توصيل بنفس الطريقة، نطاق مدير مربوط، معلقة منتهية، OR. */
const DB_PATH = `${process.env.TMPDIR ?? process.env.TEMP ?? "/tmp"}/almaleka-deeper-test-${process.pid}.db`;
process.env.DATABASE_URL = `file:${DB_PATH}`;
let db: PrismaClient;
let svc: typeof import("./services");
let queries: typeof import("./queries");
let branchId = "", otherId = "", factoryId = "", productId = "", ingId = "", supplierId = "";
const owner = { id: "", role: "OWNER", branchId: null as string | null };
const boundAdmin = { id: "", role: "ADMIN", branchId: "" };
const cashier = { id: "", role: "CASHIER", branchId: "" };
const otherCashier = { id: "", role: "CASHIER", branchId: "" };
let seq = 0;
const key = (p: string) => `${p}-${++seq}-deeper`;

beforeAll(async () => {
  for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true });
  execSync(`"${process.execPath}" node_modules/prisma/build/index.js db push`,
    { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: `file:${DB_PATH}`, CHECKPOINT_DISABLE: "1" }, stdio: "pipe" });
  const { makeClient } = await import("./db");
  db = makeClient(`file:${DB_PATH}`);
  svc = await import("./services");
  queries = await import("./queries");
  branchId = (await db.branch.create({ data: { code: "shop", name: "المحل" } })).id;
  otherId = (await db.branch.create({ data: { code: "other", name: "فرع تاني" } })).id;
  factoryId = (await db.branch.create({ data: { code: "factory", name: "المصنع", kind: "FACTORY" } })).id;
  const mk = async (name: string, role: string, bId?: string) =>
    db.user.create({ data: { name, role, branchId: bId ?? null, pinHash: "x" } });
  owner.id = (await mk("المالك", "OWNER")).id;
  const ba = await mk("مدير فرع", "ADMIN", branchId);
  boundAdmin.id = ba.id; boundAdmin.branchId = branchId;
  const c = await mk("كاشير", "CASHIER", branchId);
  cashier.id = c.id; cashier.branchId = branchId;
  const oc = await mk("كاشير تاني", "CASHIER", otherId);
  otherCashier.id = oc.id; otherCashier.branchId = otherId;
  const cat = await db.category.create({ data: { name: "شرقي" } });
  productId = (await db.product.create({ data: { code: "basbousa", name: "بسبوسة",
    categoryId: cat.id, sellBy: "WEIGHT", pricePiasters: 20000, shelfLifeDays: 4 } })).id;
  ingId = (await db.ingredient.create({ data: { code: "sugar", name: "سكر",
    baseUnit: "KG", costPiastersPerUnit: 5000 } })).id;
  supplierId = (await db.supplier.create({ data: { name: "مورد السكر" } })).id;
  await svc.openShift(db, cashier, { branchId, openingCashPiasters: 100000 });
  await svc.openShift(db, otherCashier, { branchId: otherId, openingCashPiasters: 100000 });
});
afterAll(async () => { await db.$disconnect(); for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true }); });

describe("تكلفة ومرتجعات بالقرش", () => {
  it("تحويل كامل بيرد تكلفة التشغيلة الفعلية مش تقريب سعر الوحدة", async () => {
    // تشغيلة ٣ كجم بتكلفة كلية ١٠٠ جنيه وسعر وحدة مقرب ٣٣٫٣٣
    await db.inventoryBatch.create({ data: { branchId, productId, qtyMilli: 3000,
      unitCostPiasters: 3333, totalCostPiasters: 10000,
      expiresAt: new Date(Date.now() + 2 * 86400_000) } });
    const tr = await svc.createTransfer(db, owner, { fromBranchId: branchId,
      toBranchId: otherId, lines: [{ productId, qtyMilli: 3000 }], idempotencyKey: key("tr") });
    await svc.approveTransfer(db, boundAdmin, tr.id);
    const alloc = await db.transferLineAllocation.findFirstOrThrow();
    expect(alloc.costPiasters).toBe(10000);
    await expect(svc.receiveTransfer(db, otherCashier, tr.id,
      [{ lineId: "مش-سطر", receivedQtyMilli: 3000 }])).rejects.toThrow("مش مطابقة");
    await svc.receiveTransfer(db, otherCashier, tr.id);
    const dest = await db.inventoryBatch.findFirstOrThrow({
      where: { branchId: otherId, productId, qtyMilli: 3000 } });
    expect(dest.totalCostPiasters).toBe(10000);
  });

  it("مرتجع شراء بيقلل المستحق بسعر الشراء حتى لو FEFO خصم تشغيلة أرخص", async () => {
    // تشغيلة قديمة رخيصة بتنتهي الأول + شراء غالي بعدها
    await db.inventoryBatch.create({ data: { branchId: factoryId, ingredientId: ingId,
      qtyMilli: 10000, unitCostPiasters: 5000, totalCostPiasters: 50000,
      expiresAt: new Date(Date.now() + 86400_000) } });
    const purchase = await svc.createPurchase(db, owner, { supplierId, branchId: factoryId,
      idempotencyKey: key("pur"),
      lines: [{ ingredientId: ingId, qtyMilli: 10000, unitCostPiasters: 10000,
        expiresAt: new Date(Date.now() + 30 * 86400_000) }] });
    const updated = await svc.returnPurchase(db, owner, { purchaseId: purchase.id,
      lines: [{ ingredientId: ingId, qtyMilli: 5000 }], idempotencyKey: key("pret") });
    // نص الكمية بسعر الشراء = ٥٠٠ جنيه، مش تكلفة الرخيصة ٢٥٠
    expect(updated.returnedPiasters).toBe(50000);
    const journal = await db.journalEntry.findFirstOrThrow({
      where: { source: "purchase-return", sourceId: purchase.id },
      include: { lines: true }, orderBy: { createdAt: "desc" } });
    const debit = journal.lines.reduce((a, l) => a + l.debitPiasters, 0);
    const credit = journal.lines.reduce((a, l) => a + l.creditPiasters, 0);
    expect(debit).toBe(credit);
    expect(journal.lines.find((l) => l.account.includes("موردون"))?.debitPiasters).toBe(50000);
  });

  it("مرتجع بيع صغير من غير نقاط بينقص مصروف العميل برضه", async () => {
    await db.inventoryBatch.create({ data: { branchId, productId, qtyMilli: 10000,
      unitCostPiasters: 10000, totalCostPiasters: 100000,
      expiresAt: new Date(Date.now() + 2 * 86400_000) } });
    const customer = await svc.createCustomer(db, cashier,
      { name: "زبون صغير", phone: "01001234567", idempotencyKey: key("cust") });
    const { sale } = await svc.createSale(db, cashier, { idempotencyKey: key("sale"),
      branchId, paymentMethod: "CASH", paidPiasters: 500, customerId: customer.id,
      clientCreatedAt: new Date().toISOString(),
      lines: [{ productId, qtyMilli: 25 }] }); // ٢٥ جم × ٢٠٠ج/كجم = ٥ جنيه، صفر نقاط
    expect(sale.totalPiasters).toBe(500);
    expect((await db.customer.findUniqueOrThrow({ where: { id: customer.id } })).spentPiasters).toBe(500);
    const line = await db.saleLine.findFirstOrThrow({ where: { saleId: sale.id } });
    await svc.createSaleReturn(db, cashier, { saleId: sale.id, reason: "غلط",
      idempotencyKey: key("ret"), lines: [{ saleLineId: line.id, qtyMilli: 25 }] });
    expect((await db.customer.findUniqueOrThrow({ where: { id: customer.id } })).spentPiasters).toBe(0);
  });
});

describe("حجز ورد توصيل ونطاق", () => {
  it("تورتة مربوطة بصنف بتحجز كميتها من البيع والهالك", async () => {
    await db.inventoryBatch.deleteMany({ where: { branchId, productId } });
    await db.inventoryBatch.create({ data: { branchId, productId, qtyMilli: 5000,
      unitCostPiasters: 10000, totalCostPiasters: 50000,
      expiresAt: new Date(Date.now() + 2 * 86400_000) } });
    await svc.createCakeOrder(db, cashier, { customerName: "زبونة",
      customerPhone: "01009998877", description: "تورتة", branchId,
      pickupAt: new Date(Date.now() + 86400_000), totalPiasters: 100000,
      depositPiasters: 0, productId, qtyMilli: 5000, idempotencyKey: key("cake") });
    await expect(svc.createSale(db, cashier, { idempotencyKey: key("sale2"),
      branchId, paymentMethod: "CASH", paidPiasters: 20000,
      clientCreatedAt: new Date().toISOString(),
      lines: [{ productId, qtyMilli: 1000 }] })).rejects.toThrow("محجوز");
    await expect(svc.wasteInventory(db, cashier, { branchId, productId,
      qtyMilli: 1000, reason: "تالف", idempotencyKey: key("waste") }))
      .rejects.toThrow("محجوز");
  });

  it("رد مرتجع التوصيل بنفس طريقة الدفع الأصلية بس", async () => {
    await db.cakeOrder.updateMany({ data: { status: "CANCELLED" } });
    const { order } = await svc.createDeliveryOrder(db, cashier, { branchId,
      customerName: "زبون توصيل", phone: "01001112233", address: "شارع الجمهورية ٥",
      lines: [{ productId, qtyMilli: 1000 }], paymentMethod: "CARD",
      idempotencyKey: key("del") });
    await svc.advanceDeliveryOrder(db, cashier, order.id);
    await svc.advanceDeliveryOrder(db, cashier, order.id);
    await svc.advanceDeliveryOrder(db, cashier, order.id);
    await expect(svc.returnDeliveryOrder(db, cashier, order.id,
      { refundMethod: "CASH", idempotencyKey: key("dret") }))
      .rejects.toThrow("نفس طريقة الدفع");
    const returned = await svc.returnDeliveryOrder(db, cashier, order.id,
      { idempotencyKey: key("dret2") });
    expect(returned.status).toBe("RETURNED");
    const cashOut = await db.cashMovement.findFirst({
      where: { refType: "DeliveryOrder", refId: order.id, kind: "RETURN" } });
    expect(cashOut).toBeNull(); // الرد كارت — الدرج ما اتحركش
  });

  it("مدير مربوط: ما يخلقش خامة عامة، وموظفه بيتربط بفرعه", async () => {
    await expect(svc.createIngredient(db, boundAdmin, { name: "دقيق",
      baseUnit: "KG", costPiastersPerUnit: 3000, idempotencyKey: key("ing") }))
      .rejects.toThrow("ما يديرش");
    const emp = await svc.createEmployee(db, boundAdmin, { name: "عامل فرع",
      role: "بائع", monthlyPiasters: 500000, idempotencyKey: key("emp") });
    expect(emp.branchId).toBe(branchId);
  });

  it("حركة على فرع متوقف بتترفض (هالك/إنتاج)", async () => {
    const dead = await db.branch.create({ data: { code: "dead", name: "فرع مقفول", active: false } });
    await expect(svc.wasteInventory(db, owner, { branchId: dead.id, productId,
      qtyMilli: 1000, reason: "تالف", idempotencyKey: key("waste2") }))
      .rejects.toThrow("متوقف");
  });

  it("معلقة منتهية: الاستدعاء بيقفلها EXPIRED فعلًا مش rollback", async () => {
    const held = await svc.holdInvoice(db, cashier, { branchId,
      cart: { [productId]: 1000 }, idempotencyKey: key("hold") });
    await db.heldInvoice.update({ where: { id: held.id },
      data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(svc.recallInvoice(db, cashier, held.id)).rejects.toThrow("انتهت");
    expect((await db.heldInvoice.findUniqueOrThrow({ where: { id: held.id } })).status)
      .toBe("EXPIRED");
  });

  it("snapshot المدير المربوط: تورت ومخزون فرعه بس، ومستحق مورد من غير الملغي", async () => {
    await svc.createCakeOrder(db, otherCashier, { customerName: "زبونة فرع تاني",
      customerPhone: "01005554433", description: "تورتة", branchId: otherId,
      pickupAt: new Date(Date.now() + 86400_000), totalPiasters: 50000,
      depositPiasters: 10000, idempotencyKey: key("cake2") });
    const snap = await queries.loadSnapshot(
      { id: boundAdmin.id, name: "مدير فرع", role: "ADMIN", branchId, mustChangePin: false });
    expect(snap.cakes.every((c) => c.branchId === branchId)).toBe(true);
    expect(snap.inventory.every((i) => i.branchId === branchId)).toBe(true);
    // أرصدة الموردين العامة مش لمدير مربوط بفرع (تسريب عالمي) — المالك بس
    expect(snap.ops.supplierBalances).toEqual([]);
    const ownerSnap = await queries.loadSnapshot(
      { id: owner.id, name: "المالك", role: "OWNER", branchId: null, mustChangePin: false });
    const bal = ownerSnap.ops.supplierBalances.find((b) => b.supplierId === supplierId);
    // شراء ١٠٠٠ج ناقص مرتجع ٥٠٠ = مستحق ٥٠٠ قبل أي دفع
    expect(bal?.duePiasters).toBe(50000);
  });
});

describe("OR", () => {
  it("حد أدنى تشغيلة فوق سقف صلاحية صفري بيبان تعارض", () => {
    const plan = productionPlan({ forecastQtyMilli: 1000, stockQtyMilli: 100000,
      inTransitQtyMilli: 0, yieldQtyMilli: 10000, wasteBps: 0,
      shelfLifeDays: 1, minBatches: 2 });
    // مفيش احتياج أصلًا (مخزون ضخم) — لا إنتاج ولا تعارض كاذب
    expect(plan?.batches).toBe(0);
    const plan2 = productionPlan({ forecastQtyMilli: 50000, stockQtyMilli: 49000,
      inTransitQtyMilli: 0, yieldQtyMilli: 10000, wasteBps: 0,
      shelfLifeDays: 1, minBatches: 2 });
    // احتياج صغير وسقف صلاحية بيصفّر: الحد الأدنى تعارض معلن
    expect(plan2?.minBatchExceedsShelfCap).toBe(true);
    expect(plan2?.batches).toBe(2);
  });
});

describe("أجهزة وصوت", () => {
  it("وزن ميزان غير مستقر ما يتقبلش، ومبيعات مش قدام الزبون", () => {
    expect(parseScaleLine("US,GS, 0.500 kg")).toBeNull();
    expect(parseScaleLine("ST,GS, 0.500 kg")).toBe(500);
    expect(customerSafe("sales")).toBe(false);
    expect(customerSafe("price")).toBe(true);
  });
});
