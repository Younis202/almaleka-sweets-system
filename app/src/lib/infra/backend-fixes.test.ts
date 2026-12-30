import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { cairoDateKey } from "@/lib/domain/growth";

/** إصلاحات الباك إند: إلغاء توصيل، إنشاء تشغيلي، ولاء/رصيد، ETA،
 *  تسويات وخامات، ورديات، مرتجعات بتخصيص، حدود كاشير، وتسريبات snapshot. */
const DB_PATH = `${process.env.TMPDIR ?? process.env.TEMP ?? "/tmp"}/almaleka-backend-fixes-test-${process.pid}.db`;
process.env.DATABASE_URL = `file:${DB_PATH}`;
let db: PrismaClient;
let svc: typeof import("./services");
let queries: typeof import("./queries");
let branchId = "", otherBranchId = "", factoryId = "", productId = "", ingredientId = "";
const owner = { id: "", role: "OWNER", branchId: null as string | null };
const admin = { id: "", role: "ADMIN", branchId: null as string | null };
const cashier = { id: "", role: "CASHIER", branchId: "" };
const factoryActor = { id: "", role: "FACTORY", branchId: "" };
let seq = 0;
const key = (p: string) => `${p}-${++seq}`;
const stockOf = async (bId: string, pId: string) =>
  (await db.inventoryBatch.aggregate({ where: { branchId: bId, productId: pId }, _sum: { qtyMilli: true } }))._sum.qtyMilli ?? 0;
const journalBalanced = async (sourceId: string, source?: string) => {
  const rows = await db.journalEntry.findMany({
    where: { sourceId, ...(source ? { source } : {}) }, include: { lines: true } });
  for (const j of rows)
    expect(j.lines.reduce((a, l) => a + l.debitPiasters - l.creditPiasters, 0)).toBe(0);
  return rows;
};

beforeAll(async () => {
  rmSync(DB_PATH, { force: true });
  execSync(`"${process.execPath}" node_modules/prisma/build/index.js db push`, { cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: `file:${DB_PATH}`, CHECKPOINT_DISABLE: "1" }, stdio: "pipe" });
  const { makeClient } = await import("./db");
  db = makeClient(`file:${DB_PATH}`);
  svc = await import("./services");
  queries = await import("./queries");
  const branch = await db.branch.create({ data: { code: "matafi", name: "المطافي" } });
  const other = await db.branch.create({ data: { code: "jarhi", name: "الجارحي" } });
  const factory = await db.branch.create({ data: { code: "factory", name: "المصنع", kind: "FACTORY" } });
  branchId = branch.id; otherBranchId = other.id; factoryId = factory.id;
  const mk = async (name: string, role: string, bId?: string) =>
    db.user.create({ data: { name, role, branchId: bId ?? null, pinHash: "x" } });
  owner.id = (await mk("المالك", "OWNER")).id;
  admin.id = (await mk("مدير", "ADMIN")).id;
  const c = await mk("كاشير", "CASHIER", branchId);
  cashier.id = c.id; cashier.branchId = branchId;
  const f = await mk("مصنع", "FACTORY", factoryId);
  factoryActor.id = f.id; factoryActor.branchId = factoryId;
  const cat = await db.category.create({ data: { name: "شرقي" } });
  const product = await db.product.create({ data: { code: "basbousa", name: "بسبوسة",
    categoryId: cat.id, sellBy: "WEIGHT", pricePiasters: 20000, shelfLifeDays: 4 } });
  productId = product.id;
  const ing = await db.ingredient.create({ data: { code: "sugar", name: "سكر",
    baseUnit: "KG", costPiastersPerUnit: 3800 } });
  ingredientId = ing.id;
  await db.inventoryBatch.createMany({ data: [
    { branchId, productId, qtyMilli: 200000, unitCostPiasters: 12000, expiresAt: new Date(Date.now() + 3 * 86400_000) },
    { branchId: factoryId, ingredientId, qtyMilli: 100000, unitCostPiasters: 3800 },
    { branchId, ingredientId, qtyMilli: 50000, unitCostPiasters: 3800 },
  ] });
  await svc.openShift(db, cashier, { branchId, openingCashPiasters: 0 });
});
afterAll(async () => { await db.$disconnect(); rmSync(DB_PATH, { force: true }); });

describe("إلغاء توصيل", () => {
  it("قبل الخروج: حالة بس من غير قيد ولا حركة مخزون", async () => {
    const before = await stockOf(branchId, productId);
    const r = await svc.createDeliveryOrder(db, cashier, { branchId, customerName: "زبون إلغاء",
      phone: "01011111111", address: "شارع الجمهورية ٥", lines: [{ productId, qtyMilli: 1000 }],
      idempotencyKey: key("del-cancel-new") });
    const cancelled = await svc.cancelDeliveryOrder(db, cashier, r.order.id, "غيّر رأيه");
    expect(cancelled.status).toBe("CANCELLED");
    expect(await stockOf(branchId, productId)).toBe(before);
    expect(await db.journalEntry.count({ where: { sourceId: r.order.id } })).toBe(0);
    await expect(svc.cancelDeliveryOrder(db, cashier, r.order.id)).rejects.toThrow("ملغي أصلًا");
  });
  it("بعد الخروج: المخزون يرجع لتشغيلته وقيد الخروج يتعكس", async () => {
    const r = await svc.createDeliveryOrder(db, cashier, { branchId, customerName: "زبون خروج",
      phone: "01022222222", address: "شارع الجمهورية ٦", lines: [{ productId, qtyMilli: 2000 }],
      idempotencyKey: key("del-cancel-out") });
    await svc.advanceDeliveryOrder(db, cashier, r.order.id);
    const before = await stockOf(branchId, productId);
    await svc.advanceDeliveryOrder(db, cashier, r.order.id); // OUT
    expect(await stockOf(branchId, productId)).toBe(before - 2000);
    const cancelled = await svc.cancelDeliveryOrder(db, cashier, r.order.id, "الزبون مش بيرد");
    expect(cancelled.status).toBe("CANCELLED");
    expect(await stockOf(branchId, productId)).toBe(before);
    const journals = await journalBalanced(r.order.id);
    expect(journals.map((j) => j.source).sort()).toEqual(["delivery-cancel", "delivery-dispatch"]);
    const audit = await db.auditEvent.findFirst({ where: { action: "delivery.cancel", entityId: r.order.id } });
    expect(audit).toBeTruthy();
  });
  it("المتسلّم ما بيتلغيش", async () => {
    const r = await svc.createDeliveryOrder(db, cashier, { branchId, customerName: "زبون تسليم",
      phone: "01033333333", address: "شارع الجمهورية ٧", lines: [{ productId, qtyMilli: 1000 }],
      idempotencyKey: key("del-delivered") });
    await svc.advanceDeliveryOrder(db, cashier, r.order.id);
    await svc.advanceDeliveryOrder(db, cashier, r.order.id);
    await svc.advanceDeliveryOrder(db, cashier, r.order.id);
    await expect(svc.cancelDeliveryOrder(db, cashier, r.order.id)).rejects.toThrow("اتسلّم");
  });
});

describe("إنشاء تشغيلي", () => {
  it("موظف وسلفة وخامة وعميل بصلاحيات وتدقيق، والمكرر والزيادة بيترفضوا", async () => {
    const emp = await svc.createEmployee(db, admin, { name: "سائق جديد", role: "سائق توصيل",
      branchId, monthlyPiasters: 600000, restWeekday: 5, phone: "01044444444" });
    expect(emp.code).toContain("موظف");
    await expect(svc.createEmployee(db, admin, { name: "سائق جديد", role: "سائق",
      branchId, monthlyPiasters: 1 })).rejects.toThrow("بنفس الاسم");
    await expect(svc.createEmployee(db, cashier, { name: "x", role: "y",
      monthlyPiasters: 1000 })).rejects.toThrow("صلاحياتك");
    const adv = await svc.createPayrollAdvance(db, admin,
      { employeeId: emp.id, amountPiasters: 100000 });
    expect(adv.amountPiasters).toBe(100000);
    await journalBalanced(adv.id, "payroll-advance");
    await expect(svc.createPayrollAdvance(db, admin,
      { employeeId: emp.id, amountPiasters: 600000 })).rejects.toThrow("هتعدي المرتب");
    await expect(svc.createPayrollAdvance(db, cashier,
      { employeeId: emp.id, amountPiasters: 1000 })).rejects.toThrow("صلاحياتك");

    const ing = await svc.createIngredient(db, factoryActor,
      { name: "فستق حلبي", baseUnit: "KG", costPiastersPerUnit: 90000, minStockQtyMilli: 5000 });
    expect(ing.name).toBe("فستق حلبي");
    await expect(svc.createIngredient(db, cashier,
      { name: "زبدة", baseUnit: "KG", costPiastersPerUnit: 1000 })).rejects.toThrow("صلاحياتك");
    await expect(svc.createIngredient(db, admin,
      { name: "فستق حلبي", baseUnit: "KG", costPiastersPerUnit: 1 })).rejects.toThrow("بنفس الاسم");

    const cust = await svc.createCustomer(db, cashier,
      { name: "عميل فرع", phone: "٠١٠٥٥٥٥٥٥٥٥", branchId: otherBranchId });
    expect(cust.branchId).toBe(branchId); // الكاشير يسجل عميل فرعه هو
    await expect(svc.createCustomer(db, cashier,
      { name: "عميل فرع", phone: "01055555555" })).rejects.toThrow("مسجل أصلًا");
    const audits = await db.auditEvent.count({ where: { action: { in:
      ["employee.create", "payroll.advance", "ingredient.create", "customer.create"] } } });
    expect(audits).toBeGreaterThanOrEqual(4);
  });
});

describe("ولاء ورصيد عميل في البيع", () => {
  it("كسب نقاط على بيع POS، استبدال لرصيد، وصرف الرصيد CREDIT بقيد", async () => {
    const cust = await svc.createCustomer(db, cashier, { name: "عميل ولاء", phone: "01066666666" });
    const sale = await svc.createSale(db, cashier, { idempotencyKey: key("loyal-sale"), branchId,
      paymentMethod: "CASH", paidPiasters: 40000, customerId: cust.id,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 2000 }] });
    expect(sale.sale.customerId).toBe(cust.id);
    let row = await db.customer.findUniqueOrThrow({ where: { id: cust.id } });
    expect(row.points).toBe(40); // ٤٠٠ جنيه ÷ ١٠
    expect(row.visits).toBe(1);
    const redeemed = await svc.redeemLoyalty(db, cashier, { customerId: cust.id, points: 40 });
    expect(redeemed.valuePiasters).toBe(2000);
    row = await db.customer.findUniqueOrThrow({ where: { id: cust.id } });
    expect(row.creditPiasters).toBe(2000); // رصيد قابل للصرف فعلًا
    // صرف الرصيد كله + باقي كاش في دفع مقسم
    const sale2 = await svc.createSale(db, cashier, { idempotencyKey: key("credit-sale"), branchId,
      paymentMethod: "SPLIT", paidPiasters: 20000, customerId: cust.id,
      payments: [{ method: "CREDIT", amountPiasters: 2000 }, { method: "CASH", amountPiasters: 18000 }],
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 1000 }] });
    row = await db.customer.findUniqueOrThrow({ where: { id: cust.id } });
    expect(row.creditPiasters).toBe(0);
    expect(row.points).toBe(18); // نقاط على المدفوع فعليًا بس
    const journals = await journalBalanced(sale2.sale.id, "sale");
    expect(journals[0].lines.some((l) => l.account.includes("أرصدة عملاء") && l.debitPiasters === 2000)).toBe(true);
    // رصيد مش كفاية / من غير عميل بيترفض
    await expect(svc.createSale(db, cashier, { idempotencyKey: key("credit-over"), branchId,
      paymentMethod: "CREDIT", paidPiasters: 0, customerId: cust.id,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 1000 }] }))
      .rejects.toThrow("أقل من دفعة الرصيد");
    await expect(svc.createSale(db, cashier, { idempotencyKey: key("credit-nocust"), branchId,
      paymentMethod: "CREDIT", paidPiasters: 0,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 1000 }] }))
      .rejects.toThrow("محتاج عميل");
  });
});

describe("ETA: إشعار دائن وطابور أقدم أولًا", () => {
  it("مرتجع فاتورة ليها مستند بيولّد إشعار دائن في نفس العملية", async () => {
    const sale = await svc.createSale(db, cashier, { idempotencyKey: key("eta-sale"), branchId,
      paymentMethod: "CASH", paidPiasters: 20000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 1000 }] });
    const doc = await svc.queueEtaDocument(db, owner, { saleId: sale.sale.id });
    expect(doc.document.kind).toBe("RECEIPT");
    const line = await db.saleLine.findFirstOrThrow({ where: { saleId: sale.sale.id } });
    const ret = await svc.createSaleReturn(db, cashier, { saleId: sale.sale.id, reason: "باردة",
      refundMethod: "CASH", idempotencyKey: key("eta-ret"),
      lines: [{ saleLineId: line.id, qtyMilli: 500 }] });
    const credit = await db.etaDocument.findUnique({ where: { saleReturnId: ret.saleReturn.id } });
    expect(credit?.kind).toBe("CREDIT_NOTE");
    expect(credit?.totalPiasters).toBe(10000);
    expect(credit?.internalId).toContain("-CN-");
    // إعادة تجهيز الإشعار نفسه بتشتغل من المرتجع
    const retried = await svc.retryEtaDocument(db, owner, credit!.id);
    expect(retried.totalPiasters).toBe(10000);
  });
  it("backlog بيجهز الأقدم الأول، وretry QUEUED جماعي", async () => {
    const oldestSale = await db.sale.findFirst({
      where: { etaDocuments: { none: { kind: { not: "CREDIT_NOTE" } } } },
      orderBy: { createdAt: "asc" } });
    const oldestOrder = await db.deliveryOrder.findFirst({
      where: { etaDocuments: { none: {} }, status: "DELIVERED" },
      orderBy: { deliveredAt: "asc" } });
    expect(oldestSale || oldestOrder).toBeTruthy();
    const bulk = await svc.queueEtaBacklog(db, owner, 1);
    expect(bulk.queued).toBe(1);
    // الأقدم عبر الفواتير وطلبات التوصيل معًا هو اللي اتجهّز
    if (oldestOrder && (!oldestSale ||
        (oldestOrder.deliveredAt?.getTime() ?? 0) < oldestSale.createdAt.getTime()))
      expect(await db.etaDocument.count({ where: { deliveryOrderId: oldestOrder.id } })).toBe(1);
    else
      expect(await db.etaDocument.count({ where: { saleId: oldestSale!.id } })).toBeGreaterThan(0);
    // بيانات ETA كاملة: الطابور QUEUED بيتحول READY جماعيًا
    for (const [k, v] of [["eta.taxId", "123456789"], ["eta.branchCode", "0"],
      ["eta.activityCode", "1071"], ["eta.cert", "1"], ["eta.itemCodes", "1"]] as const)
      await db.setting.upsert({ where: { key: k }, create: { key: k, value: v }, update: { value: v } });
    const queuedBefore = await db.etaDocument.count({ where: { status: "QUEUED" } });
    const r = await svc.retryEtaQueue(db, owner, 200, true); // إعادة يدوية فورية
    expect(r.retried).toBe(queuedBefore);
    expect(r.ready).toBeGreaterThan(0);
    expect(await db.etaDocument.count({ where: { status: "SUBMITTED" } })).toBe(0);
  });
});

describe("تسوية وخامات وشراء بصلاحية", () => {
  it("تسوية موجبة من غير مخزون محتاجة تكلفة، وليها قيد", async () => {
    const prod = await svc.createProduct(db, owner, { name: "صنف تسوية", category: "شرقي",
      sellBy: "PIECE", pricePiasters: 5000, shelfLifeDays: 2, minStockQtyMilli: 0 });
    await expect(svc.adjustInventory(db, owner, { branchId, productId: prod.id,
      deltaQtyMilli: 10000, reason: "جرد" })).rejects.toThrow("تكلفة الوحدة");
    await svc.adjustInventory(db, owner, { branchId, productId: prod.id,
      deltaQtyMilli: 10000, reason: "جرد", unitCostPiasters: 3000 });
    expect(await stockOf(branchId, prod.id)).toBe(10000);
    const journals = await journalBalanced(prod.id, "inventory-adjust");
    expect(journals[0].lines.reduce((a, l) => a + l.debitPiasters, 0)).toBe(30000);
  });
  it("هالك وتسوية وإعدام خامة، وشراء بصلاحية بيدخل التشغيلة", async () => {
    const waste = await svc.wasteInventory(db, factoryActor, { branchId: factoryId,
      ingredientId, qtyMilli: 1000, reason: "انسكاب" });
    expect(waste.costPiasters).toBe(3800);
    const j = await journalBalanced(ingredientId, "waste");
    expect(j.at(-1)!.lines.some((l) => l.account.includes("خامات"))).toBe(true);
    await svc.disposeIngredient(db, factoryActor, { branchId: factoryId,
      ingredientId, qtyMilli: 1000, reason: "منتهي" });
    await svc.adjustInventory(db, factoryActor, { branchId: factoryId, ingredientId,
      deltaQtyMilli: 2000, reason: "جرد خامات", unitCostPiasters: 3800 });
    const supplier = await svc.createSupplier(db, owner, { name: "مورد صلاحية" });
    const expiresAt = new Date(Date.now() + 30 * 86400_000);
    const purchase = await svc.createPurchase(db, owner, { supplierId: supplier.id,
      branchId: factoryId, lines: [{ ingredientId, qtyMilli: 5000,
        unitCostPiasters: 4000, expiresAt }] });
    const line = await db.purchaseLine.findFirstOrThrow({ where: { purchaseId: purchase.id } });
    expect(line.expiresAt?.getTime()).toBe(expiresAt.getTime());
    const batch = await db.inventoryBatch.findFirstOrThrow({
      where: { branchId: factoryId, ingredientId, unitCostPiasters: 4000 } });
    expect(batch.expiresAt?.getTime()).toBe(expiresAt.getTime());
  });
  it("تكلفة تحويل الإنتاج مستحقة داخليًا مش دين مورد", async () => {
    const prod = await svc.createProduct(db, owner, { name: "صنف إنتاج", category: "شرقي",
      sellBy: "PIECE", pricePiasters: 9000, shelfLifeDays: 2, minStockQtyMilli: 0 });
    const recipe = await svc.createRecipe(db, owner, { productId: prod.id, batchLabel: "صاج",
      yieldQtyMilli: 10000, labourPiasters: 5000, packagingPiasters: 1000, overheadPiasters: 1000,
      expectedWasteBps: 0, lines: [{ ingredientId, qtyMilli: 1000 }] });
    const batch = await svc.createProductionBatch(db, factoryActor, { recipeId: recipe.id,
      branchId: factoryId, batchCount: 1, actualQtyMilli: 10000 });
    const journals = await journalBalanced(batch.id, "production");
    const accounts = journals[0].lines.map((l) => l.account);
    expect(accounts.some((a) => a.includes("موردون"))).toBe(false);
    expect(accounts.some((a) => a.includes("تكاليف إنتاج مستحقة"))).toBe(true);
  });
});

describe("وردية ودرج", () => {
  it("كاشير من غير وردية ما يبيعش، والمالك معفي، وفتحة مكررة بتترفض", async () => {
    const c2 = await db.user.create({ data: { name: "كاشير بلا وردية", role: "CASHIER",
      branchId: otherBranchId, pinHash: "x" } });
    const actor2 = { id: c2.id, role: "CASHIER", branchId: otherBranchId };
    await db.inventoryBatch.create({ data: { branchId: otherBranchId, productId,
      qtyMilli: 10000, unitCostPiasters: 12000, expiresAt: new Date(Date.now() + 86400_000) } });
    await expect(svc.createSale(db, actor2, { idempotencyKey: key("no-shift"),
      branchId: otherBranchId, paymentMethod: "CASH", paidPiasters: 20000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 1000 }] }))
      .rejects.toThrow("افتح وردية");
    const ownerSale = await svc.createSale(db, owner, { idempotencyKey: key("owner-sale"),
      branchId: otherBranchId, paymentMethod: "CASH", paidPiasters: 20000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 1000 }] });
    expect(ownerSale.sale.shiftId).toBeNull();
    await expect(svc.openShift(db, cashier, { branchId, openingCashPiasters: 0 }))
      .rejects.toThrow("مفتوحة أصلًا");
  });
  it("درج واحد مفتوح لكل فرع، وكاش التوصيل في درج صاحبه، والدفتر بيحاسب", async () => {
    const b3 = await db.branch.create({ data: { code: "branch3", name: "فرع تالت" } });
    const mkCashier = async (name: string) => {
      const u = await db.user.create({ data: { name, role: "CASHIER", branchId: b3.id, pinHash: "x" } });
      return { id: u.id, role: "CASHIER", branchId: b3.id };
    };
    const a = await mkCashier("كاشير أ"), b = await mkCashier("كاشير ب");
    await db.inventoryBatch.create({ data: { branchId: b3.id, productId,
      qtyMilli: 50000, unitCostPiasters: 12000, expiresAt: new Date(Date.now() + 2 * 86400_000) } });
    const shiftA = await svc.openShift(db, a, { branchId: b3.id, openingCashPiasters: 10000 });
    // درج واحد: كاشير تاني ما يفتحش على نفس الفرع قبل القفل
    await expect(svc.openShift(db, b, { branchId: b3.id, openingCashPiasters: 10000 }))
      .rejects.toThrow("وردية مفتوحة أصلًا");
    await svc.createCakeOrder(db, a, { customerName: "زبون", customerPhone: "01077777777",
      description: "تورتة", branchId: b3.id, pickupAt: new Date(Date.now() + 86400_000),
      totalPiasters: 50000, depositPiasters: 20000 });
    const del = await svc.createDeliveryOrder(db, a, { branchId: b3.id, customerName: "زبون توصيل",
      phone: "01088888888", address: "شارع طويل واضح", lines: [{ productId, qtyMilli: 1000 }],
      deliveryFeePiasters: 1000, paymentMethod: "CASH", idempotencyKey: key("shift-del") });
    await svc.advanceDeliveryOrder(db, a, del.order.id);
    await svc.advanceDeliveryOrder(db, a, del.order.id);
    const delivered = await svc.advanceDeliveryOrder(db, a, del.order.id);
    expect(delivered.shiftId).toBe(shiftA.id);
    const closedA = await svc.closeShift(db, a, { shiftId: shiftA.id, countedCashPiasters: 51000 });
    // عهدة ١٠٠ + عربون ٢٠٠ + توصيل ٢١٠ = ٥١٠ من دفتر الدرج
    expect(closedA.expectedCashPiasters).toBe(51000);
    expect(closedA.variancePiasters).toBe(0);
    const shiftB = await svc.openShift(db, b, { branchId: b3.id, openingCashPiasters: 10000 });
    await svc.createExpense(db, b, { category: "أكياس", amountPiasters: 5000 });
    const closedB = await svc.closeShift(db, b, { shiftId: shiftB.id, countedCashPiasters: 0 });
    // عهدة ١٠٠ − مصروف ٥٠ = ٥٠، وحركة أ مش محسوبة عليه
    expect(closedB.expectedCashPiasters).toBe(5000);
    await expect(svc.closeShift(db, b, { shiftId: shiftB.id, countedCashPiasters: 0 }))
      .rejects.toThrow("مش مفتوحة");
  });
});

describe("مرتجع بتخصيص تشغيلات", () => {
  it("المنتهي ما يرجعش للبيع، والمرتجع التاني بياخد التشغيلة الصالحة", async () => {
    const prod = await svc.createProduct(db, owner, { name: "صنف مرتجع", category: "شرقي",
      sellBy: "PIECE", pricePiasters: 20000, shelfLifeDays: 5, minStockQtyMilli: 0 });
    const old = await db.inventoryBatch.create({ data: { branchId, productId: prod.id,
      qtyMilli: 1000, unitCostPiasters: 10000, expiresAt: new Date(Date.now() + 3600_000) } });
    const fresh = await db.inventoryBatch.create({ data: { branchId, productId: prod.id,
      qtyMilli: 1000, unitCostPiasters: 11000, expiresAt: new Date(Date.now() + 5 * 86400_000) } });
    const sale = await svc.createSale(db, owner, { idempotencyKey: key("alloc-sale"), branchId,
      paymentMethod: "CASH", paidPiasters: 40000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId: prod.id, qtyMilli: 2000 }] });
    await db.inventoryBatch.update({ where: { id: old.id },
      data: { expiresAt: new Date(Date.now() - 3600_000) } });
    const line = await db.saleLine.findFirstOrThrow({ where: { saleId: sale.sale.id } });
    const ret1 = await svc.createSaleReturn(db, owner, { saleId: sale.sale.id, reason: "رجوع",
      refundMethod: "CASH", idempotencyKey: key("alloc-ret1"),
      lines: [{ saleLineId: line.id, qtyMilli: 1000 }] });
    expect(ret1.saleReturn.restockedCostPiasters).toBe(0);
    expect((await db.inventoryBatch.findUniqueOrThrow({ where: { id: old.id } })).qtyMilli).toBe(0);
    const ret2 = await svc.createSaleReturn(db, owner, { saleId: sale.sale.id, reason: "رجوع تاني",
      refundMethod: "CASH", idempotencyKey: key("alloc-ret2"),
      lines: [{ saleLineId: line.id, qtyMilli: 1000 }] });
    expect(ret2.saleReturn.restockedCostPiasters).toBeGreaterThan(0);
    expect((await db.inventoryBatch.findUniqueOrThrow({ where: { id: fresh.id } })).qtyMilli).toBe(1000);
    const allocs = await db.saleReturnAllocation.findMany({
      where: { returnLine: { saleReturn: { saleId: sale.sale.id } } } });
    expect(allocs.map((x) => x.restocked).sort()).toEqual([false, true]);
  });
});

describe("حدود كاشير وخصم وعدم تكرار", () => {
  it("مصروف/هالك/مرتجع فوق الحد محتاج مدير غيره، والمصروف على فرعه غصب", async () => {
    await expect(svc.createExpense(db, cashier, { branchId: otherBranchId,
      category: "صيانة", amountPiasters: 50000 })).rejects.toThrow("فوق حد الكاشير");
    await expect(svc.createExpense(db, cashier, { category: "صيانة", amountPiasters: 50000,
      managerApproved: true, managerId: cashier.id })).rejects.toThrow("فوق حد الكاشير");
    const exp = await svc.createExpense(db, cashier, { branchId: otherBranchId,
      category: "صيانة", amountPiasters: 50000, managerApproved: true, managerId: admin.id });
    expect(exp.branchId).toBe(branchId);
    await expect(svc.wasteInventory(db, cashier, { branchId, productId,
      qtyMilli: 5000, reason: "تلف" })).rejects.toThrow("فوق حد الكاشير");
    const sale = await svc.createSale(db, cashier, { idempotencyKey: key("big-ret-sale"), branchId,
      paymentMethod: "CASH", paidPiasters: 100000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 4000 }] });
    const line = await db.saleLine.findFirstOrThrow({ where: { saleId: sale.sale.id } });
    await expect(svc.createSaleReturn(db, cashier, { saleId: sale.sale.id, reason: "كبير",
      refundMethod: "CASH", idempotencyKey: key("big-ret"),
      lines: [{ saleLineId: line.id, qtyMilli: 4000 }] })).rejects.toThrow("فوق حد الكاشير");
    const ok = await svc.createSaleReturn(db, cashier, { saleId: sale.sale.id, reason: "كبير",
      refundMethod: "CASH", idempotencyKey: key("big-ret-ok"),
      managerApproved: true, managerId: admin.id,
      lines: [{ saleLineId: line.id, qtyMilli: 4000 }] });
    expect(ok.saleReturn.totalPiasters).toBe(80000);
  });
  it("خصم فوق الحد بموافقة ذاتية بيترفض وبيتسجل باسم المدير", async () => {
    const base = { branchId, paymentMethod: "CASH", paidPiasters: 50000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 1000 }],
      discountBps: 1000 };
    await expect(svc.createSale(db, cashier, { ...base, idempotencyKey: key("self-disc"),
      discountApproved: true, discountManagerId: cashier.id })).rejects.toThrow("مدير غيرك");
    const r = await svc.createSale(db, cashier, { ...base, idempotencyKey: key("mgr-disc"),
      discountApproved: true, discountManagerId: admin.id });
    expect(r.sale.discountById).toBe(admin.id);
  });
  it("نفس مفتاح عدم التكرار بمحتوى مختلف بيترفض (بيع/مرتجع/توصيل)", async () => {
    const saleKey = key("hash-sale");
    await svc.createSale(db, cashier, { idempotencyKey: saleKey, branchId,
      paymentMethod: "CASH", paidPiasters: 20000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 1000 }] });
    await expect(svc.createSale(db, cashier, { idempotencyKey: saleKey, branchId,
      paymentMethod: "CASH", paidPiasters: 40000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 2000 }] }))
      .rejects.toThrow("بمحتوى مختلف");
    const delKey = key("hash-del");
    const del = await svc.createDeliveryOrder(db, cashier, { branchId, customerName: "زبون بصمة",
      phone: "01099999999", address: "عنوان واضح طويل", lines: [{ productId, qtyMilli: 1000 }],
      idempotencyKey: delKey });
    await expect(svc.createDeliveryOrder(db, cashier, { branchId, customerName: "زبون بصمة",
      phone: "01099999999", address: "عنوان واضح طويل", lines: [{ productId, qtyMilli: 2000 }],
      idempotencyKey: delKey })).rejects.toThrow("بمحتوى مختلف");
    const sale = await db.sale.findUniqueOrThrow({ where: { idempotencyKey: saleKey },
      include: { lines: true } });
    const retKey = key("hash-ret");
    await svc.createSaleReturn(db, cashier, { saleId: sale.id, reason: "رجوع",
      refundMethod: "CASH", idempotencyKey: retKey,
      lines: [{ saleLineId: sale.lines[0].id, qtyMilli: 500 }] });
    await expect(svc.createSaleReturn(db, cashier, { saleId: sale.id, reason: "رجوع",
      refundMethod: "CASH", idempotencyKey: retKey,
      lines: [{ saleLineId: sale.lines[0].id, qtyMilli: 1000 }] }))
      .rejects.toThrow("بمحتوى مختلف");
    expect(del.order.id).toBeTruthy();
  });
  it("تحويل: صلاحيات FEFO بتسافر منفصلة للوجهة", async () => {
    const prod = await svc.createProduct(db, owner, { name: "صنف تحويل", category: "شرقي",
      sellBy: "PIECE", pricePiasters: 9000, shelfLifeDays: 5, minStockQtyMilli: 0 });
    const exp1 = new Date(Date.now() + 86400_000), exp2 = new Date(Date.now() + 4 * 86400_000);
    await db.inventoryBatch.createMany({ data: [
      { branchId: factoryId, productId: prod.id, qtyMilli: 1000, unitCostPiasters: 5000, expiresAt: exp1 },
      { branchId: factoryId, productId: prod.id, qtyMilli: 1000, unitCostPiasters: 6000, expiresAt: exp2 },
    ] });
    const transfer = await svc.createTransfer(db, factoryActor, { fromBranchId: factoryId,
      toBranchId: branchId, lines: [{ productId: prod.id, qtyMilli: 2000 }] });
    await svc.approveTransfer(db, owner, transfer.id);
    await expect(svc.approveTransfer(db, owner, transfer.id)).rejects.toThrow("مش مستني اعتماد");
    await svc.receiveTransfer(db, cashier, transfer.id);
    const dest = await db.inventoryBatch.findMany({
      where: { branchId, productId: prod.id }, orderBy: { expiresAt: "asc" } });
    expect(dest).toHaveLength(2);
    expect(dest[0].expiresAt?.getTime()).toBe(exp1.getTime());
    expect(dest[0].unitCostPiasters).toBe(5000);
    expect(dest[1].expiresAt?.getTime()).toBe(exp2.getTime());
    await expect(svc.receiveTransfer(db, cashier, transfer.id)).rejects.toThrow("مش في الطريق");
  });
  it("تسليم تورتة مرتين ودفع مورد فوق المستحق بيترفضوا", async () => {
    const order = await svc.createCakeOrder(db, cashier, { customerName: "زبون تورتة",
      customerPhone: "01012121212", description: "شوكولاتة", branchId,
      pickupAt: new Date(Date.now() + 86400_000), totalPiasters: 30000, depositPiasters: 10000 });
    await svc.advanceCakeOrder(db, owner, order.id);
    await svc.advanceCakeOrder(db, owner, order.id);
    await svc.collectCakeBalance(db, cashier, order.id);
    await expect(svc.collectCakeBalance(db, cashier, order.id)).rejects.toThrow("جاهز");
    const supplier = await svc.createSupplier(db, owner, { name: "مورد قفل" });
    await svc.createPurchase(db, owner, { supplierId: supplier.id, branchId: factoryId,
      lines: [{ ingredientId, qtyMilli: 1000, unitCostPiasters: 3800 }] });
    await svc.paySupplier(db, owner, { supplierId: supplier.id, amountPiasters: 3800, method: "BANK" });
    await expect(svc.paySupplier(db, owner, { supplierId: supplier.id,
      amountPiasters: 100, method: "BANK" })).rejects.toThrow("أكبر من المستحق");
  });
});

describe("snapshot: تسريبات وإجماليات", () => {
  it("المصنع: لا إيراد لا wastePct لا عملاء لا إعدادات ضريبية", async () => {
    const snap = await queries.loadSnapshot({ id: factoryActor.id, name: "مصنع",
      role: "FACTORY", branchId: factoryId, mustChangePin: false });
    expect(snap.branchDay.every((b) => b.salesPiasters === 0 && b.wastePct === 0)).toBe(true);
    expect(snap.owner.wastePct).toBe(0);
    expect(snap.owner.monthSalesPiasters).toBe(0);
    expect(snap.ops.bestSellers).toEqual([]);
    expect(snap.recentSales).toEqual([]);
    expect(snap.growth.loyalty.customers).toEqual([]);
    expect(snap.growth.delivery.orders).toEqual([]);
    expect(snap.settings.every((x) => x.key === "wasteLimitBps")).toBe(true);
    expect(snap.shifts.every((x) => x.userId === factoryActor.id)).toBe(true);
  });
  it("الكاشير: عملاء فرعه بس ووردياته بس، وغير المربوط مقفول", async () => {
    await svc.createCustomer(db, owner, { name: "عميل فرع تاني", phone: "01034343434",
      branchId: otherBranchId });
    const snap = await queries.loadSnapshot({ id: cashier.id, name: "كاشير",
      role: "CASHIER", branchId, mustChangePin: false });
    expect(snap.growth.loyalty.customers.length).toBeGreaterThan(0);
    expect(snap.growth.loyalty.customers.every((c) => c.branchId === branchId)).toBe(true);
    expect(snap.growth.loyalty.customers.some((c) => c.phone === "01034343434")).toBe(false);
    expect(snap.shifts.length).toBeGreaterThan(0);
    expect(snap.shifts.every((x) => x.userId === cashier.id)).toBe(true);
    await expect(queries.loadSnapshot({ id: "x", name: "كاشير", role: "CASHIER",
      branchId: null, mustChangePin: false })).rejects.toThrow("مش مربوط بفرع");
    await expect(queries.loadSnapshot({ id: "x", name: "مصنع", role: "FACTORY",
      branchId: null, mustChangePin: false })).rejects.toThrow("مش مربوط بفرع");
    await expect(queries.loadSnapshotSection({ id: factoryActor.id, name: "مصنع",
      role: "FACTORY", branchId: factoryId, mustChangePin: false }, "sales"))
      .rejects.toThrow("مش للمصنع");
  });
  it("إجمالي العربون والمرتبات من تجميع كامل مش قائمة مسقوفة", async () => {
    await db.cakeOrder.createMany({ data: Array.from({ length: 65 }, (_, i) => ({
      code: `bulk-cake-${i}`, customerName: "زبون", customerPhone: "01000000000",
      description: "تورتة", branchId, pickupAt: new Date(Date.now() + 86400_000),
      totalPiasters: 10000, depositPiasters: 4000, status: "NEW" })) });
    const today = cairoDateKey(new Date());
    const emps = await Promise.all(Array.from({ length: 105 }, (_, i) =>
      db.employee.create({ data: { code: `bulk-emp-${i}`, name: `موظف جماعي ${i}`,
        role: "عامل", monthlyPiasters: 300000, restWeekday: 5 } })));
    await db.attendanceRecord.createMany({ data: emps.map((e) => ({
      employeeId: e.id, date: today, status: "PRESENT" })) });
    const snap = await queries.loadSnapshot({ id: owner.id, name: "المالك",
      role: "OWNER", branchId: null, mustChangePin: false });
    expect(snap.owner.depositLiabilityPiasters).toBeGreaterThanOrEqual(65 * 4000);
    expect(snap.growth.payroll.employees.length).toBeLessThanOrEqual(100);
    const rowsNet = snap.growth.payroll.employees.reduce((a, e) => a + e.netPiasters, 0);
    expect(snap.growth.payroll.totalNetPiasters).toBeGreaterThan(rowsNet);
  });
});

describe("أكواد تسلسلية بإزاحة مزروعة", () => {
  it("توصيل: أكواد مزروعة فوق count+1 ما تصادمش الإنشاء الجديد", async () => {
    const base = await db.deliveryOrder.count();
    // إزاحة: الكودين الجايين من count+1 محجوزين أصلًا (زي seed بيبدأ من رقم أعلى)
    await db.deliveryOrder.createMany({ data: [base + 3, base + 4].map((n) => ({
      code: `توصيل-${n}`, customerName: "مزروع", phone: "01055555555",
      address: "عنوان مزروع", branchId, totalPiasters: 1000,
      idempotencyKey: key("del-offset-seed"),
    })) });
    const r = await svc.createDeliveryOrder(db, cashier, { branchId, customerName: "زبون إزاحة",
      phone: "01066666666", address: "شارع الإزاحة ١", lines: [{ productId, qtyMilli: 1000 }],
      idempotencyKey: key("del-offset") });
    expect(r.order.code).toBe(`توصيل-${base + 5}`);
  });
  it("موظف: نفس الحماية على كيان تاني من nextCode", async () => {
    const base = await db.employee.count();
    await db.employee.create({ data: { code: `موظف-${base + 2}`, name: "موظف مزروع بإزاحة",
      role: "عامل", monthlyPiasters: 300000, restWeekday: 5 } });
    const emp = await svc.createEmployee(db, admin, { name: "موظف بعد الإزاحة", role: "عامل",
      branchId, monthlyPiasters: 300000, restWeekday: 5 });
    expect(emp.code).toBe(`موظف-${base + 3}`);
  });
});
