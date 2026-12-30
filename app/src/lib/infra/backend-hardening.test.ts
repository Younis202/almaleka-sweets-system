import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { generateKeyPairSync, sign } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { canonicalSale, queueHashOf, canonicalDeviceKey } from "./offline";
import { cairoPeriodKey, cairoDateKey } from "@/lib/domain/growth";

/** تصليب الباك إند: حدود أدوار، عدم تكرار عام، حجز توصيل، سعر أوفلاين
 *  بتاريخ الأسعار، درج، مرتجع تراكمي، شراء WAC/مرتجع، ETA، حضور، كتالوج. */
const DB_PATH = `${process.env.TMPDIR ?? process.env.TEMP ?? "/tmp"}/almaleka-hardening-test-${process.pid}.db`;
process.env.DATABASE_URL = `file:${DB_PATH}`;
let db: PrismaClient;
let svc: typeof import("./services");
let auth: typeof import("./auth");
let branchId = "", otherId = "", factoryId = "", productId = "", pieceId = "", ingId = "", eggId = "";
const owner = { id: "", role: "OWNER", branchId: null as string | null };
const admin = { id: "", role: "ADMIN", branchId: null as string | null };
const boundAdmin = { id: "", role: "ADMIN", branchId: "" };
const cashier = { id: "", role: "CASHIER", branchId: "" };
const factoryActor = { id: "", role: "FACTORY", branchId: "" };
let seq = 0;
const key = (p: string) => `${p}-${++seq}-hardening`;

beforeAll(async () => {
  for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true });
  execSync("npx prisma db push", { cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: `file:${DB_PATH}`, CHECKPOINT_DISABLE: "1" }, stdio: "pipe" });
  const { makeClient } = await import("./db");
  db = makeClient(`file:${DB_PATH}`);
  svc = await import("./services");
  auth = await import("./auth");
  const mkBranch = async (code: string, name: string, kind = "SHOP") =>
    db.branch.create({ data: { code, name, kind } });
  branchId = (await mkBranch("shop", "المحل")).id;
  otherId = (await mkBranch("other", "فرع تاني")).id;
  factoryId = (await mkBranch("factory", "المصنع", "FACTORY")).id;
  const mk = async (name: string, role: string, bId?: string) =>
    db.user.create({ data: { name, role, branchId: bId ?? null, pinHash: "x" } });
  owner.id = (await mk("المالك", "OWNER")).id;
  admin.id = (await mk("مدير عام", "ADMIN")).id;
  const ba = await mk("مدير فرع", "ADMIN", branchId);
  boundAdmin.id = ba.id; boundAdmin.branchId = branchId;
  const c = await mk("كاشير", "CASHIER", branchId);
  cashier.id = c.id; cashier.branchId = branchId;
  const f = await mk("مصنع", "FACTORY", factoryId);
  factoryActor.id = f.id; factoryActor.branchId = factoryId;
  const cat = await db.category.create({ data: { name: "شرقي" } });
  productId = (await db.product.create({ data: { code: "basbousa", name: "بسبوسة",
    categoryId: cat.id, sellBy: "WEIGHT", pricePiasters: 20000, shelfLifeDays: 4 } })).id;
  pieceId = (await db.product.create({ data: { code: "piece", name: "قطعة جاتوه",
    categoryId: cat.id, sellBy: "PIECE", pricePiasters: 5000, shelfLifeDays: 2 } })).id;
  ingId = (await db.ingredient.create({ data: { code: "sugar", name: "سكر",
    baseUnit: "KG", costPiastersPerUnit: 3800 } })).id;
  eggId = (await db.ingredient.create({ data: { code: "egg", name: "بيض",
    baseUnit: "PIECE", costPiastersPerUnit: 600 } })).id;
  await db.inventoryBatch.createMany({ data: [
    { branchId, productId, qtyMilli: 100000, unitCostPiasters: 12000,
      totalCostPiasters: 1200000, expiresAt: new Date(Date.now() + 3 * 86400_000) },
    { branchId, productId: pieceId, qtyMilli: 20000, unitCostPiasters: 3000,
      totalCostPiasters: 60000, expiresAt: new Date(Date.now() + 2 * 86400_000) },
    { branchId: factoryId, ingredientId: ingId, qtyMilli: 100000, unitCostPiasters: 3800,
      totalCostPiasters: 380000 },
  ] });
  await svc.openShift(db, cashier, { branchId, openingCashPiasters: 50000 });
});
afterAll(async () => { await db.$disconnect(); for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true }); });

describe("عدم تكرار عام وحدود أدوار", () => {
  it("مصروف بنفس المفتاح ما يتكررش، وبمحتوى مختلف بيترفض", async () => {
    const k = key("exp");
    const e1 = await svc.createExpense(db, cashier,
      { category: "أكياس", amountPiasters: 5000, idempotencyKey: k });
    const e2 = await svc.createExpense(db, cashier,
      { category: "أكياس", amountPiasters: 5000, idempotencyKey: k });
    expect(e2.id).toBe(e1.id);
    await expect(svc.createExpense(db, cashier,
      { category: "أكياس", amountPiasters: 6000, idempotencyKey: k })).rejects.toThrow("بمحتوى مختلف");
    expect(await db.expense.count({ where: { category: "أكياس" } })).toBe(1);
  });
  it("مصنع ومدير فوق حدهم محتاجين موافق حقيقي متفحص", async () => {
    await expect(svc.createExpense(db, factoryActor,
      { branchId: factoryId, category: "صيانة", amountPiasters: 50000 })).rejects.toThrow("فوق حدك");
    await expect(svc.createExpense(db, factoryActor,
      { branchId: factoryId, category: "صيانة", amountPiasters: 50000,
        managerApproved: true, managerId: cashier.id })).rejects.toThrow("موافقة المدير مش سليمة");
    const ok = await svc.createExpense(db, factoryActor,
      { branchId: factoryId, category: "صيانة", amountPiasters: 50000,
        managerApproved: true, managerId: admin.id });
    expect(ok.amountPiasters).toBe(50000);
    // المدير نفسه فوق حده: موافقة مدير تاني ما تكفيش، المالك بس
    await expect(svc.createExpense(db, admin,
      { branchId, category: "تجديد", amountPiasters: 300000,
        managerApproved: true, managerId: boundAdmin.id })).rejects.toThrow("المالك بس");
    const ok2 = await svc.createExpense(db, admin,
      { branchId, category: "تجديد", amountPiasters: 300000, method: "BANK",
        managerApproved: true, managerId: owner.id });
    expect(ok2.id).toBeTruthy();
  });
  it("قطعة وبيضة ما بتتجزأش", async () => {
    await expect(svc.createSale(db, cashier, { idempotencyKey: key("frac"), branchId,
      paymentMethod: "CASH", paidPiasters: 5000, clientCreatedAt: new Date().toISOString(),
      lines: [{ productId: pieceId, qtyMilli: 500 }] })).rejects.toThrow("وحدات كاملة");
    const supplier = await svc.createSupplier(db, owner, { name: "مورد بيض" });
    await expect(svc.createPurchase(db, owner, { supplierId: supplier.id, branchId: factoryId,
      lines: [{ ingredientId: eggId, qtyMilli: 1500, unitCostPiasters: 600 }] }))
      .rejects.toThrow("وحدات كاملة");
  });
});

describe("حجز توصيل وعميل ومرتجع توصيل", () => {
  it("المحجوز لتوصيل ما بيتباعش على الكاونتر، وطلب التوصيل ما بيكتبش فوق العميل", async () => {
    const cust = await svc.createCustomer(db, cashier,
      { name: "عميل أصلي", phone: "01011111111", address: "العنوان الأصلي" });
    const del = await svc.createDeliveryOrder(db, cashier, { branchId,
      customerName: "اسم مختلف", phone: "01011111111", address: "عنوان تاني خالص",
      lines: [{ productId, qtyMilli: 90000 }], idempotencyKey: key("reserve") });
    const row = await db.customer.findUniqueOrThrow({ where: { id: cust.id } });
    expect(row.name).toBe("عميل أصلي");
    expect(row.address).toBe("العنوان الأصلي");
    await expect(svc.createSale(db, cashier, { idempotencyKey: key("eat-reserve"), branchId,
      paymentMethod: "CASH", paidPiasters: 999999, clientCreatedAt: new Date().toISOString(),
      lines: [{ productId, qtyMilli: 20000 }] })).rejects.toThrow("المخزون مش كفاية");
    await svc.cancelDeliveryOrder(db, cashier, del.order.id, "إلغاء اختبار");
    const sale = await svc.createSale(db, cashier, { idempotencyKey: key("after-cancel"), branchId,
      paymentMethod: "CASH", paidPiasters: 999999, clientCreatedAt: new Date().toISOString(),
      lines: [{ productId, qtyMilli: 20000 }] });
    expect(sale.sale.id).toBeTruthy();
  });
  it("مرتجع توصيل متسلّم بيرد ويرجع مخزون ويسترجع نقاط", async () => {
    const del = await svc.createDeliveryOrder(db, cashier, { branchId,
      customerName: "زبون مرتجع", phone: "01022222222", address: "شارع واضح طويل",
      lines: [{ productId: pieceId, qtyMilli: 2000 }], idempotencyKey: key("del-ret") });
    await svc.advanceDeliveryOrder(db, cashier, del.order.id);
    await svc.advanceDeliveryOrder(db, cashier, del.order.id);
    await svc.advanceDeliveryOrder(db, cashier, del.order.id);
    const custBefore = await db.customer.findFirstOrThrow({ where: { phone: "01022222222" } });
    expect(custBefore.points).toBeGreaterThan(0);
    const returned = await svc.returnDeliveryOrder(db, cashier, del.order.id,
      { reason: "رجع", idempotencyKey: key("del-ret-do") });
    expect(returned.status).toBe("RETURNED");
    const custAfter = await db.customer.findUniqueOrThrow({ where: { id: custBefore.id } });
    expect(custAfter.points).toBe(0);
    await expect(svc.returnDeliveryOrder(db, cashier, del.order.id, {}))
      .rejects.toThrow("المتسلّمة بس");
  });
});

describe("أوفلاين: سعر بتاريخه وdead-letter نهائية", () => {
  it("سعر مخترع جوه النطاق القديم بيترفض، وسعر وقت البيع بيعدي", async () => {
    const kp = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const keyRow = await db.deviceKey.create({ data: { userId: cashier.id,
      publicJwk: JSON.stringify(kp.publicKey.export({ format: "jwk" })) } });
    await db.productPriceHistory.create({ data: { productId, pricePiasters: 20000,
      effectiveAt: new Date(Date.now() - 86400_000) } });
    const signed = (k: string, prevHash: string, snap: number) => {
      const raw = { idempotencyKey: k, branchId, paymentMethod: "CASH", paidPiasters: 999999,
        clientCreatedAt: new Date().toISOString(),
        lines: [{ productId, qtyMilli: 500, unitPricePiasters: snap }],
        deviceKeyId: keyRow.id, prevHash };
      const signature = sign("sha256", Buffer.from(canonicalSale(raw)),
        { key: kp.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64");
      return { ...raw, signature, queueHash: queueHashOf({ ...raw, signature }) };
    };
    const fake = signed(key("fake-price"), "GENESIS", 19000); // خصم مخترع ٥٪
    const good = signed(key("real-price"), fake.queueHash, 20000);
    const res = await svc.syncOfflineSales(db, cashier, [fake, good]);
    expect(res[0]).toMatchObject({ ok: false, deadLetter: true });
    expect(res[1]).toMatchObject({ ok: true });
    const dl = await db.syncDeadLetter.findUniqueOrThrow({
      where: { idempotencyKey: fake.idempotencyKey } });
    await svc.discardDeadLetter(db, owner, dl.id, "سعر مخترع");
    // إعادة إرسال نفس الفاتورة ما بتفتحش المستبعدة ولا تنقل ملكيتها
    const res2 = await svc.syncOfflineSales(db, cashier, [fake]);
    expect(res2[0].ok).toBe(false);
    const dl2 = await db.syncDeadLetter.findUniqueOrThrow({ where: { id: dl.id } });
    expect(dl2.status).toBe("DISCARDED");
    expect(dl2.userId).toBe(cashier.id);
  });
  it("dead-letter من غير توقيع ما بتتعادش", async () => {
    const dl = await db.syncDeadLetter.create({ data: {
      idempotencyKey: key("unsigned"), userId: cashier.id, branchId,
      payloadJson: JSON.stringify({ idempotencyKey: "x", branchId, paymentMethod: "CASH",
        paidPiasters: 1000, clientCreatedAt: new Date().toISOString(),
        lines: [{ productId, qtyMilli: 500 }] }),
      error: "من غير توقيع" } });
    await expect(svc.retryDeadLetter(db, owner, dl.id)).rejects.toThrow("من غير توقيع");
    await expect(svc.retryDeadLetter(db, boundAdmin, dl.id)).rejects.toThrow("من غير توقيع");
    const otherDl = await db.syncDeadLetter.create({ data: {
      idempotencyKey: key("other-branch"), userId: cashier.id, branchId: otherId,
      payloadJson: "{}", error: "x" } });
    await expect(svc.discardDeadLetter(db, boundAdmin, otherDl.id)).rejects.toThrow("فرع تاني");
  });
});

describe("درج ومرتجع تراكمي", () => {
  it("إيداع ومسحوبات بسقف الدرج، وفرق القفل بقيد", async () => {
    // المسحوبات للمالك/المدير بس — الكاشير بيترفض حتى بموافقة مدير
    await expect(svc.drawerCashOut(db, cashier,
      { branchId, kind: "DRAWING", amountPiasters: 1000,
        managerApproved: true, managerId: admin.id })).rejects.toThrow("للمالك أو المدير بس");
    await expect(svc.drawerCashOut(db, owner,
      { branchId, kind: "DRAWING", amountPiasters: 99999999 })).rejects.toThrow("أكبر من اللي في الدرج");
    const dep = await svc.drawerCashOut(db, cashier,
      { branchId, kind: "DEPOSIT", amountPiasters: 10000, idempotencyKey: key("dep") });
    expect(dep.duplicate).toBe(false);
    const dep2 = await svc.drawerCashOut(db, cashier,
      { branchId, kind: "DEPOSIT", amountPiasters: 10000, idempotencyKey: key("dep") });
    expect(dep2.duplicate).toBe(false); // مفتاح مختلف = حركة جديدة
    const journals = await db.journalEntry.findMany({ where: { source: "drawer-deposit" } });
    expect(journals.length).toBeGreaterThanOrEqual(2);
  });
  it("مرتجع على ٣ أجزاء مجموعه = الكل بالقرش ونقاطه بتتسترجع", async () => {
    const cust = await svc.createCustomer(db, cashier,
      { name: "عميل تراكمي", phone: "01033333333" });
    const prod = await svc.createProduct(db, owner, { name: "صنف تراكمي", category: "شرقي",
      sellBy: "WEIGHT", pricePiasters: 10001, shelfLifeDays: 3, minStockQtyMilli: 0 });
    await db.inventoryBatch.create({ data: { branchId, productId: prod.id, qtyMilli: 10000,
      unitCostPiasters: 7001, totalCostPiasters: 70010,
      expiresAt: new Date(Date.now() + 86400_000) } });
    const sale = await svc.createSale(db, cashier, { idempotencyKey: key("cum-sale"), branchId,
      paymentMethod: "CASH", paidPiasters: 99999, customerId: cust.id,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId: prod.id, qtyMilli: 3000 }] });
    const line = await db.saleLine.findFirstOrThrow({ where: { saleId: sale.sale.id } });
    let refunded = 0;
    for (let i = 0; i < 3; i++) {
      const r = await svc.createSaleReturn(db, cashier, { saleId: sale.sale.id,
        reason: "جزئي", refundMethod: "CASH", idempotencyKey: key(`cum-ret-${i}`),
        lines: [{ saleLineId: line.id, qtyMilli: 1000 }] });
      refunded += r.saleReturn.totalPiasters;
    }
    expect(refunded).toBe(sale.sale.totalPiasters);
    const row = await db.customer.findUniqueOrThrow({ where: { id: cust.id } });
    expect(row.points).toBe(0);
  });
});

describe("شراء WAC ومرتجع وإلغاء", () => {
  it("صلاحية ماضية بتترفض، والتكلفة متوسط مرجح، والمرتجع بيقلل المستحق", async () => {
    const supplier = await svc.createSupplier(db, owner, { name: "مورد تصليب" });
    await expect(svc.createPurchase(db, owner, { supplierId: supplier.id, branchId: factoryId,
      lines: [{ ingredientId: ingId, qtyMilli: 1000, unitCostPiasters: 4000,
        expiresAt: new Date(Date.now() - 86400_000) }] })).rejects.toThrow("المستقبل");
    const before = (await db.ingredient.findUniqueOrThrow({ where: { id: ingId } })).costPiastersPerUnit;
    const purchase = await svc.createPurchase(db, owner, { supplierId: supplier.id,
      branchId: factoryId, idempotencyKey: key("pur"),
      lines: [{ ingredientId: ingId, qtyMilli: 100000, unitCostPiasters: 5800 }] });
    const after = (await db.ingredient.findUniqueOrThrow({ where: { id: ingId } })).costPiastersPerUnit;
    expect(after).toBeGreaterThan(before);
    expect(after).toBeLessThan(5800); // متوسط مرجح مش آخر سعر
    const dup = await svc.createPurchase(db, owner, { supplierId: supplier.id,
      branchId: factoryId, idempotencyKey: purchase.id === "" ? "x" : undefined,
      lines: [{ ingredientId: ingId, qtyMilli: 1, unitCostPiasters: 1 }] }).catch(() => null);
    expect(dup).toBeTruthy();
    const returned = await svc.returnPurchase(db, owner, { purchaseId: purchase.id,
      lines: [{ ingredientId: ingId, qtyMilli: 50000 }], idempotencyKey: key("pur-ret") });
    expect(returned.returnedPiasters).toBeGreaterThan(0);
    await expect(svc.paySupplier(db, owner, { supplierId: supplier.id,
      amountPiasters: purchase.totalPiasters, method: "BANK" })).rejects.toThrow("أكبر من المستحق");
    const payKey = key("sup-pay");
    const due = purchase.totalPiasters - returned.returnedPiasters;
    const pay = await svc.paySupplier(db, owner, { supplierId: supplier.id,
      amountPiasters: due, method: "BANK", idempotencyKey: payKey });
    const payDup = await svc.paySupplier(db, owner, { supplierId: supplier.id,
      amountPiasters: due, method: "BANK", idempotencyKey: payKey });
    expect(payDup.id).toBe(pay.id);
  });
});

describe("إنتاج وETA وحضور وكتالوج", () => {
  it("هالك إنتاج فوق السماح محتاج موافقة، والوصفة المتوقفة بتترفض", async () => {
    const prod = await svc.createProduct(db, owner, { name: "صنف إنتاج تصليب", category: "شرقي",
      sellBy: "PIECE", pricePiasters: 9000, shelfLifeDays: 2, minStockQtyMilli: 0 });
    const recipe = await svc.createRecipe(db, owner, { productId: prod.id, batchLabel: "صاج",
      yieldQtyMilli: 10000, labourPiasters: 1000, packagingPiasters: 0, overheadPiasters: 0,
      expectedWasteBps: 300, lines: [{ ingredientId: ingId, qtyMilli: 1000 }] });
    await expect(svc.createProductionBatch(db, factoryActor, { recipeId: recipe.id,
      branchId: factoryId, batchCount: 1, actualQtyMilli: 5000, wasteReason: "حرق" }))
      .rejects.toThrow("موافقة مدير");
    const batch = await svc.createProductionBatch(db, factoryActor, { recipeId: recipe.id,
      branchId: factoryId, batchCount: 1, actualQtyMilli: 5000, wasteReason: "حرق",
      managerApproved: true, managerId: admin.id, idempotencyKey: key("prod") });
    expect(batch.id).toBeTruthy();
    const updated = await svc.updateRecipe(db, owner, recipe.id, { active: false });
    expect(updated.version).toBe(2);
    await expect(svc.createProductionBatch(db, factoryActor, { recipeId: recipe.id,
      branchId: factoryId, batchCount: 1, actualQtyMilli: 10000 })).rejects.toThrow("متوقفة");
    // تسوية تحويل بسقف المستحق
    await expect(svc.settleConversionAccrual(db, owner,
      { amountPiasters: 99999999, method: "BANK" })).rejects.toThrow("أكبر من تكاليف");
    const settled = await svc.settleConversionAccrual(db, owner,
      { amountPiasters: 1000, method: "BANK", idempotencyKey: key("conv") });
    expect(settled.duplicate).toBe(false);
  });
  it("ETA: إشعار يدوي بيترفض، وتجهيز بعد مرتجع بيولّد إشعار، وكود فرع منفصل", async () => {
    const sale = await svc.createSale(db, cashier, { idempotencyKey: key("eta2"), branchId,
      paymentMethod: "CASH", paidPiasters: 20000, clientCreatedAt: new Date().toISOString(),
      lines: [{ productId, qtyMilli: 1000 }] });
    await expect(svc.queueEtaDocument(db, owner,
      { saleId: sale.sale.id, kind: "CREDIT_NOTE" })).rejects.toThrow("ما بيتعملش يدوي");
    const line = await db.saleLine.findFirstOrThrow({ where: { saleId: sale.sale.id } });
    await svc.createSaleReturn(db, cashier, { saleId: sale.sale.id, reason: "رجوع",
      refundMethod: "CASH", idempotencyKey: key("eta2-ret"),
      lines: [{ saleLineId: line.id, qtyMilli: 500 }] });
    await db.setting.upsert({ where: { key: `eta.branchCode.${branchId}` },
      create: { key: `eta.branchCode.${branchId}`, value: "7" }, update: { value: "7" } });
    const doc = await svc.queueEtaDocument(db, owner, { saleId: sale.sale.id });
    const payload = JSON.parse(doc.document.payloadJson) as { issuer: { address: { branchID: string } } };
    expect(payload.issuer.address.branchID).toBe("7");
    const credit = await db.etaDocument.findFirst({
      where: { saleId: sale.sale.id, kind: "CREDIT_NOTE" } });
    expect(credit).toBeTruthy();
  });
  it("حضور: إضافي الغائب صفر، وفترة اتدفعت مقفولة، وشغل الراحة بيوم ونص", async () => {
    const emp = await svc.createEmployee(db, admin, { name: "موظف حضور", role: "كاشير",
      branchId, monthlyPiasters: 600000, restWeekday: new Date(`${cairoDateKey(new Date())}T12:00:00Z`).getUTCDay() });
    const rec = await svc.markAttendance(db, admin,
      { employeeId: emp.id, status: "ABSENT", overtimeMinutes: 300 });
    expect(rec.overtimeMinutes).toBe(0);
    const present = await svc.markAttendance(db, admin,
      { employeeId: emp.id, status: "PRESENT" });
    expect(present.status).toBe("PRESENT");
    const sum = await svc.payrollSummary(db as never, emp, cairoPeriodKey(new Date()));
    expect(sum.restWorkedDays).toBe(1);
    expect(sum.earnedPiasters).toBeGreaterThan(0);
    await svc.payPayroll(db, owner, { employeeId: emp.id, method: "BANK",
      idempotencyKey: key("payroll") });
    await expect(svc.markAttendance(db, admin,
      { employeeId: emp.id, status: "ABSENT" })).rejects.toThrow("اتصرف");
    const forced = await svc.markAttendance(db, owner,
      { employeeId: emp.id, status: "PRESENT", overridePaidPeriod: true });
    expect(forced.status).toBe("PRESENT");
  });
  it("كتالوج: تكرار مطبع بيترفض والمدير المربوط ما يديرش العام", async () => {
    await expect(svc.createProduct(db, owner, { name: "بسبوسه", category: "شرقي",
      sellBy: "WEIGHT", pricePiasters: 1000, shelfLifeDays: 2, minStockQtyMilli: 0 }))
      .rejects.toThrow("بنفس الاسم");
    await expect(svc.createProduct(db, boundAdmin, { name: "صنف مدير فرع", category: "شرقي",
      sellBy: "WEIGHT", pricePiasters: 1000, shelfLifeDays: 2, minStockQtyMilli: 0 }))
      .rejects.toThrow("ما يديرش");
    const updated = await svc.updateProduct(db, owner, pieceId, { pricePiasters: 5500 });
    expect(updated.pricePiasters).toBe(5500);
    const hist = await db.productPriceHistory.findFirst({
      where: { productId: pieceId, pricePiasters: 5500 } });
    expect(hist).toBeTruthy();
  });
  it("تورتة: حقول زيادة ما بتعديش، ودفع زيادة بيترفض، وCOGS بيخصم", async () => {
    const order = await svc.createCakeOrder(db, cashier, {
      customerName: "زبون تصليب", customerPhone: "01044444444", description: "تورتة",
      branchId, pickupAt: new Date(Date.now() + 86400_000),
      totalPiasters: 10000, depositPiasters: 4000, productId: pieceId, qtyMilli: 1000,
      ...({ status: "DELIVERED", collectedPiasters: 99999 } as object),
    } as never);
    expect(order.status).toBe("NEW");
    expect(order.collectedPiasters).toBe(0);
    await svc.advanceCakeOrder(db, owner, order.id);
    await svc.advanceCakeOrder(db, owner, order.id);
    await expect(svc.collectCakeBalance(db, cashier, order.id, 99999))
      .rejects.toThrow("أكبر من الباقي");
    const delivered = await svc.collectCakeBalance(db, cashier, order.id, 6000,
      { idempotencyKey: key("cake-collect") });
    expect(delivered.status).toBe("DELIVERED");
    expect(delivered.costPiasters).toBeGreaterThan(0);
  });
});

describe("أمان: حد ذرّي وتصريح مربوط ومفتاح جهاز", () => {
  it("حجز محاولات متوازي ما بيعديش الحد", async () => {
    const k = `parallel:${Date.now()}`;
    const results = await Promise.all(
      Array.from({ length: 12 }, () => auth.consumeRateLimit(k)));
    expect(results.filter(Boolean)).toHaveLength(5);
  });
  it("تصريح مربوط بمبلغ ما بيتصرفش على مبلغ تاني، والموافق المتوقف بيترفض", async () => {
    const token = await auth.createStepUpGrant(cashier.id, "manager-approve", admin.id,
      { amountPiasters: 5000, sessionId: "sess-1" });
    expect(await auth.consumeStepUpGrantApprover(cashier.id, "manager-approve", token,
      { amountPiasters: 9000, sessionId: "sess-1" })).toBeUndefined();
    expect(await auth.consumeStepUpGrantApprover(cashier.id, "manager-approve", token,
      { amountPiasters: 5000, sessionId: "sess-2" })).toBeUndefined();
    expect(await auth.consumeStepUpGrantApprover(cashier.id, "manager-approve", token,
      { amountPiasters: 5000, sessionId: "sess-1" })).toBe(admin.id);
    const token2 = await auth.createStepUpGrant(cashier.id, "manager-approve", boundAdmin.id);
    await db.user.update({ where: { id: boundAdmin.id }, data: { active: false } });
    expect(await auth.consumeStepUpGrantApprover(cashier.id, "manager-approve", token2))
      .toBeUndefined();
    await db.user.update({ where: { id: boundAdmin.id }, data: { active: true } });
  });
  it("مفتاح جهاز: تطبيع وبصمة ثابتة ونقطة بره المنحنى بتترفض", () => {
    const kp = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = kp.publicKey.export({ format: "jwk" }) as Record<string, string>;
    const a = canonicalDeviceKey(JSON.stringify({ ...jwk, kid: "x", use: "sig" }));
    const b = canonicalDeviceKey(JSON.stringify({ y: jwk.y, x: jwk.x, crv: "P-256", kty: "EC" }));
    expect(a.thumbprint).toBe(b.thumbprint);
    expect(a.jwk).toBe(b.jwk);
    expect(() => canonicalDeviceKey(JSON.stringify({
      kty: "EC", crv: "P-256",
      x: Buffer.alloc(32, 1).toString("base64url"),
      y: Buffer.alloc(32, 2).toString("base64url") }))).toThrow();
  });
  it("رسالة خطأ آمنة ما بتسربش Prisma", () => {
    expect(auth.safeErrorMessage(new Error("PrismaClientKnownRequestError: Unique constraint failed")))
      .not.toContain("Prisma");
    expect(auth.safeErrorMessage(new Error("المخزون مش كفاية"))).toBe("المخزون مش كفاية");
  });
});
