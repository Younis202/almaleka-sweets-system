import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { makeClient } from "./db";
import * as svc from "./services";
import { verifyAuditChain } from "@/lib/domain/core";
import { generateKeyPairSync, sign } from "node:crypto";
import { canonicalSale, queueHashOf } from "./offline";

/** اختبار تكامل على قاعدة SQLite مؤقتة حقيقية — نفس طريق التشغيل. */
const DB_PATH = `${process.env.TMPDIR ?? process.env.TEMP ?? "/tmp"}/almaleka-test-${process.pid}.db`;
let db: PrismaClient;
let branchId = "", factoryId = "", productId = "", recipeId = "";
const owner = { id: "", role: "OWNER" };
const cashier = { id: "", role: "CASHIER", branchId: "" };

beforeAll(async () => {
  for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true });
  execSync(`"${process.execPath}" node_modules/prisma/build/index.js db push`, {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: `file:${DB_PATH}`, CHECKPOINT_DISABLE: "1" },
    stdio: "pipe",
  });
  db = makeClient(`file:${DB_PATH}`);
  const branch = await db.branch.create({ data: { code: "matafi", name: "ميدان المطافي" } });
  const factory = await db.branch.create({ data: { code: "factory", name: "المصنع", kind: "FACTORY" } });
  branchId = branch.id; factoryId = factory.id;
  const o = await db.user.create({ data: { name: "المالك", role: "OWNER", pinHash: "x" } });
  const c = await db.user.create({ data: { name: "كاشير", role: "CASHIER", branchId, pinHash: "x" } });
  owner.id = o.id; cashier.id = c.id; cashier.branchId = branchId;
  const cat = await db.category.create({ data: { name: "شرقي" } });
  const product = await db.product.create({
    data: { code: "basbousa", name: "بسبوسة", categoryId: cat.id, sellBy: "WEIGHT", pricePiasters: 22000, shelfLifeDays: 4 },
  });
  productId = product.id;
  const sugar = await db.ingredient.create({
    data: { code: "sugar", name: "سكر", baseUnit: "KG", costPiastersPerUnit: 3800 },
  });
  const recipe = await db.recipe.create({
    data: {
      productId, batchLabel: "صاج", yieldQtyMilli: 4200,
      labourPiasters: 8500, packagingPiasters: 3600, overheadPiasters: 4400,
      lines: { create: [{ ingredientId: sugar.id, qtyMilli: 900 }] },
    },
  });
  recipeId = recipe.id;
  // تشغيلتين: القديمة تنتهي الأول (FEFO) + سكر في المصنع
  await db.inventoryBatch.createMany({
    data: [
      { branchId, productId, qtyMilli: 1000, unitCostPiasters: 14000, expiresAt: new Date(Date.now() + 86400_000) },
      { branchId, productId, qtyMilli: 5000, unitCostPiasters: 15000, expiresAt: new Date(Date.now() + 3 * 86400_000) },
      { branchId: factoryId, ingredientId: sugar.id, qtyMilli: 100000, unitCostPiasters: 3800 },
    ],
  });
  // الكاشير ما يبيعش من غير وردية مفتوحة في فرعه
  await svc.openShift(db, cashier, { branchId, openingCashPiasters: 0 });
});

afterAll(async () => { await db.$disconnect(); for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true }); });

describe("البيع: FEFO وعدم التكرار", () => {
  const saleInput = () => ({
    idempotencyKey: "test-key-1", branchId, paymentMethod: "CASH", paidPiasters: 50000,
    clientCreatedAt: new Date().toISOString(),
    lines: [{ productId, qtyMilli: 1500 }],
  });
  it("بيبيع وبيخصم الأقرب انتهاءً الأول", async () => {
    const r = await svc.createSale(db, cashier, saleInput());
    expect(r.duplicate).toBe(false);
    expect(r.sale.totalPiasters).toBe(33000);
    expect(r.sale.changePiasters).toBe(17000);
    const batches = await db.inventoryBatch.findMany({
      where: { branchId, productId }, orderBy: { expiresAt: "asc" },
    });
    expect(batches[0].qtyMilli).toBe(0);       // القديمة خلصت الأول
    expect(batches[1].qtyMilli).toBe(4500);    // واتاخد ٥٠٠ من الجديدة
    expect(r.sale.costPiasters).toBe(14000 + 7500);
  });
  it("إعادة نفس المفتاح ما بتكررش البيع ولا الخصم", async () => {
    const r = await svc.createSale(db, cashier, saleInput());
    expect(r.duplicate).toBe(true);
    expect(await db.sale.count()).toBe(1);
    const batches = await db.inventoryBatch.findMany({ where: { branchId, productId } });
    expect(batches.reduce((a, b) => a + b.qtyMilli, 0)).toBe(4500);
  });
  it("مزامنة أوفلاين موقعة، والمكررة بتتبلع بأمان", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const key = await db.deviceKey.create({ data: { userId: cashier.id, publicJwk: JSON.stringify(publicKey.export({ format: "jwk" })) } });
    const raw = {
      idempotencyKey: "test-key-2", branchId, paymentMethod: "CARD", paidPiasters: 11000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 500 }],
      deviceKeyId: key.id, prevHash: "GENESIS",
    };
    const signature = sign("sha256", Buffer.from(canonicalSale(raw)), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64");
    const signed = { ...raw, signature, queueHash: queueHashOf({ ...raw, signature }) };
    // غير الموقعة بتترفض
    const unsigned = await svc.syncOfflineSales(db, cashier, [{ ...raw, idempotencyKey: "test-key-unsigned" }]);
    expect(unsigned[0].ok).toBe(false);
    // مكررة من غير توقيع ما بتتبلعش — التوقيع والسلسلة يتحققوا حتى في التكرار
    const results = await svc.syncOfflineSales(db, cashier, [saleInput(), signed]);
    expect(results.find((r) => r.idempotencyKey === "test-key-1")?.ok).toBe(false);
    expect(results).toContainEqual({ idempotencyKey: "test-key-2", ok: true, duplicate: false });
    // إعادة إرسال الموقعة نفسها = مكررة آمنة
    const again = await svc.syncOfflineSales(db, cashier, [signed]);
    expect(again[0]).toEqual({ idempotencyKey: "test-key-2", ok: true, duplicate: true });
    // سعر أوفلاين ملعوب فيه (قرش) بيترفض حتى لو موقع
    const tamperedRaw = { ...raw, idempotencyKey: "test-key-tamper", prevHash: signed.queueHash,
      lines: [{ productId, qtyMilli: 500, unitPricePiasters: 1 }] };
    const tamperSig = sign("sha256", Buffer.from(canonicalSale(tamperedRaw)), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64");
    const tampered = { ...tamperedRaw, signature: tamperSig, queueHash: queueHashOf({ ...tamperedRaw, signature: tamperSig }) };
    const tamperRes = await svc.syncOfflineSales(db, cashier, [tampered]);
    expect(tamperRes[0].ok).toBe(false);
    const offlineSale = await db.sale.findUnique({ where: { idempotencyKey: "test-key-2" } });
    expect(offlineSale?.offline).toBe(true);
  });
  it("بيع أكبر من المخزون بيترفض من غير ما يسيب أثر", async () => {
    await expect(svc.createSale(db, cashier, {
      idempotencyKey: "test-key-3", branchId, paymentMethod: "CASH", paidPiasters: 99999900,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 999000 }],
    })).rejects.toThrow();
    expect(await db.sale.findUnique({ where: { idempotencyKey: "test-key-3" } })).toBeNull();
  });
});

describe("الإنتاج والتورت والوردية", () => {
  it("تشغيلة بتستهلك خامة وتدخل منتج وبتحسب هالك", async () => {
    const batch = await svc.createProductionBatch(db, owner, {
      recipeId, branchId: factoryId, batchCount: 2, actualQtyMilli: 8000, wasteReason: "حواف صاج",
    });
    expect(batch.expectedQtyMilli).toBe(8400);
    expect(batch.wasteQtyMilli).toBe(400);
    const sugarLeft = await db.inventoryBatch.findFirst({ where: { branchId: factoryId, ingredientId: { not: null } } });
    expect(sugarLeft?.qtyMilli).toBe(100000 - 1800);
    const produced = await db.inventoryBatch.findFirst({ where: { productionBatchId: batch.id } });
    expect(produced?.qtyMilli).toBe(8000);
    expect(produced?.expiresAt).not.toBeNull();
  });
  it("هالك من غير سبب بيترفض", async () => {
    await expect(svc.createProductionBatch(db, owner, {
      recipeId, branchId: factoryId, batchCount: 1, actualQtyMilli: 3000,
    })).rejects.toThrow("سبب الهالك");
  });
  it("طلب تورتة: عربون ثم تسليم وقبض باقي", async () => {
    const order = await svc.createCakeOrder(db, cashier, {
      customerName: "أم يوسف", customerPhone: "٠١٠٠", description: "شوكولاتة وسط",
      branchId, pickupAt: new Date(Date.now() + 86400_000),
      totalPiasters: 85000, depositPiasters: 40000,
    });
    await svc.advanceCakeOrder(db, owner, order.id);
    const ready = await svc.advanceCakeOrder(db, owner, order.id);
    expect(ready.status).toBe("READY");
    const delivered = await svc.collectCakeBalance(db, cashier, order.id);
    expect(delivered.status).toBe("DELIVERED");
    expect(delivered.collectedPiasters).toBe(45000);
    const cakeJournals = await db.journalEntry.findMany({ where: { sourceId: order.id }, include: { lines: true } });
    expect(cakeJournals.map((j) => j.source).sort()).toEqual(["cake-delivery", "cake-deposit"]);
    for (const j of cakeJournals) expect(j.lines.reduce((a, l) => a + l.debitPiasters - l.creditPiasters, 0)).toBe(0);
  });
  it("المصنع يقدّم تورتة فرع تاني للتحضير، وما يقبضش الباقي", async () => {
    const fu = await db.user.create({ data: { name: "مسؤول المصنع", role: "FACTORY", branchId: factoryId, pinHash: "x" } });
    const factoryActor = { id: fu.id, role: "FACTORY", branchId: factoryId };
    const order = await svc.createCakeOrder(db, cashier, {
      customerName: "أم نور", customerPhone: "٠١٠٠", description: "لوتس صغيرة",
      branchId, pickupAt: new Date(Date.now() + 86400_000),
      totalPiasters: 65000, depositPiasters: 30000,
    });
    const prep = await svc.advanceCakeOrder(db, factoryActor, order.id);
    expect(prep.status).toBe("PREP");
    const ready = await svc.advanceCakeOrder(db, factoryActor, order.id);
    expect(ready.status).toBe("READY");
    await expect(svc.collectCakeBalance(db, factoryActor, order.id)).rejects.toThrow("صلاحياتك");
  });
  it("وردية: قفل بعدّ أعمى وفرق محسوب من المبيعات النقدية", async () => {
    const prior = await db.shift.findFirst({ where: { branchId, userId: cashier.id, status: "OPEN" } });
    if (prior) await svc.closeShift(db, cashier, { shiftId: prior.id, countedCashPiasters: 0 });
    const shift = await svc.openShift(db, cashier, { branchId, openingCashPiasters: 100000 });
    await svc.createSale(db, cashier, {
      idempotencyKey: "shift-sale", branchId, paymentMethod: "CASH", paidPiasters: 22000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 1000 }],
    });
    const closed = await svc.closeShift(db, cashier, { shiftId: shift.id, countedCashPiasters: 121000 });
    expect(closed.expectedCashPiasters).toBe(122000);
    expect(closed.variancePiasters).toBe(-1000);
  });
});

describe("الصلاحيات وسلسلة التدقيق", () => {
  it("الكاشير ما يقدرش يعتمد تحويل أو يسجل إنتاج", async () => {
    await expect(svc.approveTransfer(db, cashier, "x")).rejects.toThrow("صلاحياتك");
    await expect(svc.createProductionBatch(db, cashier, {
      recipeId, branchId: factoryId, batchCount: 1, actualQtyMilli: 4200,
    })).rejects.toThrow("صلاحياتك");
  });
  it("المدير يقفل فرق تحويل بقيد هالك، والكاشير ما يقدرش", async () => {
    const admin = await db.user.create({ data: { name: "مدير", role: "ADMIN", pinHash: "x" } });
    const t = await db.transfer.create({ data: {
      code: "تح-فرق", fromBranchId: factoryId, toBranchId: branchId, status: "RECEIVED_DIFF",
      lines: { create: [{ productId, qtyMilli: 5000, receivedQtyMilli: 3000, unitCostPiasters: 10000 }] },
    } });
    await expect(svc.resolveTransferDiff(db, cashier, t.id)).rejects.toThrow("صلاحياتك");
    const done = await svc.resolveTransferDiff(db, { id: admin.id, role: "ADMIN" }, t.id);
    expect(done.status).toBe("RECEIVED");
    const j = await db.journalEntry.findFirst({ where: { sourceId: t.id }, include: { lines: true } });
    expect(j?.lines.reduce((a, l) => a + l.debitPiasters, 0)).toBe(20000);
    await expect(svc.resolveTransferDiff(db, { id: admin.id, role: "ADMIN" }, t.id)).rejects.toThrow("مش واصل بفرق");
  });
  it("كل العمليات اللي فاتت في سلسلة تدقيق سليمة", async () => {
    const events = await db.auditEvent.findMany({ orderBy: { seq: "asc" } });
    expect(events.length).toBeGreaterThan(5);
    const verdict = verifyAuditChain(events);
    expect(verdict.ok).toBe(true);
    expect(verdict.verified).toBe(events.length);
  });
});

describe("تدقيق ٢٠٢٦: منتهي ومرتجع مكرر", () => {
  it("المخزون المنتهي ما يتباعش", async () => {
    const cat = await db.category.findFirstOrThrow();
    const prod = await db.product.create({ data: { code: "expired-x", name: "منتهي", categoryId: cat.id, sellBy: "PIECE", pricePiasters: 1000, shelfLifeDays: 1 } });
    await db.inventoryBatch.create({ data: { branchId, productId: prod.id, qtyMilli: 5000, unitCostPiasters: 500, expiresAt: new Date(Date.now() - 86400_000) } });
    const shift = await svc.openShift(db, cashier, { branchId, openingCashPiasters: 0 });
    await expect(svc.createSale(db, cashier, {
      idempotencyKey: "expired-sale", branchId, paymentMethod: "CASH", paidPiasters: 1000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId: prod.id, qtyMilli: 1000 }],
    })).rejects.toThrow("المخزون مش كفاية");
    await svc.closeShift(db, cashier, { shiftId: shift.id, countedCashPiasters: 0 });
  });
  it("مرتجع بنفس البند مرتين ما يعديش اللي اتباع", async () => {
    const sale = await db.sale.findUniqueOrThrow({ where: { idempotencyKey: "test-key-1" }, include: { lines: true } });
    const line = sale.lines[0];
    await expect(svc.createSaleReturn(db, cashier, {
      saleId: sale.id, reason: "اختبار", refundMethod: "CASH", idempotencyKey: "ret-dup-lines",
      lines: [{ saleLineId: line.id, qtyMilli: line.qtyMilli }, { saleLineId: line.id, qtyMilli: line.qtyMilli }],
    })).rejects.toThrow("أكبر من اللي اتباع");
  });
});

describe("جولة تانية: إلغاء تورتة وموردين وكتالوج", () => {
  it("إلغاء تورتة بيرد جزء وبيقيد وبيخصم من درج الوردية", async () => {
    const shift = await svc.openShift(db, cashier, { branchId, openingCashPiasters: 0 });
    const order = await svc.createCakeOrder(db, cashier, {
      customerName: "زبون إلغاء", customerPhone: "01000000000", description: "شوكولاتة",
      branchId, pickupAt: new Date(Date.now() + 86400_000), totalPiasters: 50000, depositPiasters: 20000,
    });
    await expect(svc.cancelCakeOrder(db, cashier, order.id, { refundPiasters: 25000, reason: "غيّر رأيه" }))
      .rejects.toThrow("أكبر من العربون");
    const cancelled = await svc.cancelCakeOrder(db, cashier, order.id, { refundPiasters: 15000, reason: "غيّر رأيه" });
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.refundPiasters).toBe(15000);
    const j = await db.journalEntry.findFirst({ where: { source: "cake-cancel", sourceId: order.id }, include: { lines: true } });
    expect(j?.lines.reduce((a, l) => a + l.debitPiasters - l.creditPiasters, 0)).toBe(0);
    // درج: عربون ٢٠٠ دخل و١٥٠ اتردت = ٥٠ متوقع
    const closed = await svc.closeShift(db, cashier, { shiftId: shift.id, countedCashPiasters: 5000 });
    expect(closed.expectedCashPiasters).toBe(5000);
    await expect(svc.cancelCakeOrder(db, cashier, order.id, { refundPiasters: 0, reason: "تاني" }))
      .rejects.toThrow("ما بيتلغيش");
  });
  it("دفع مورد محكوم بالمستحق وبيتقيد، والكاشير ما يدفعش", async () => {
    const supplier = await svc.createSupplier(db, owner, { name: "مورد اختبار", phone: "01000000001" });
    const sugar = await db.ingredient.findFirstOrThrow({ where: { code: "sugar" } });
    await svc.createPurchase(db, owner, { supplierId: supplier.id, branchId: factoryId,
      lines: [{ ingredientId: sugar.id, qtyMilli: 10000, unitCostPiasters: 3800 }] });
    await expect(svc.paySupplier(db, cashier, { supplierId: supplier.id, amountPiasters: 1000, method: "CASH" }))
      .rejects.toThrow("صلاحياتك");
    await expect(svc.paySupplier(db, owner, { supplierId: supplier.id, amountPiasters: 999999, method: "CASH", branchId: factoryId }))
      .rejects.toThrow("أكبر من المستحق");
    await svc.paySupplier(db, owner, { supplierId: supplier.id, amountPiasters: 20000, method: "BANK" });
    const paid = await db.supplierPayment.aggregate({ where: { supplierId: supplier.id }, _sum: { amountPiasters: true } });
    expect(paid._sum.amountPiasters).toBe(20000);
  });
  it("إنشاء صنف ووصفة وفرع، والمكرر بيترفض", async () => {
    const product = await svc.createProduct(db, owner, { name: "أم علي اختبار", category: "شرقي",
      sellBy: "PIECE", pricePiasters: 6000, shelfLifeDays: 2, minStockQtyMilli: 10000 });
    await expect(svc.createProduct(db, owner, { name: "أم علي اختبار", category: "شرقي",
      sellBy: "PIECE", pricePiasters: 6000, shelfLifeDays: 2, minStockQtyMilli: 0 })).rejects.toThrow("بنفس الاسم");
    const sugar = await db.ingredient.findFirstOrThrow({ where: { code: "sugar" } });
    const recipe = await svc.createRecipe(db, owner, { productId: product.id, batchLabel: "تشغيلة ٢٠",
      yieldQtyMilli: 20000, labourPiasters: 5000, packagingPiasters: 2000, overheadPiasters: 1000,
      expectedWasteBps: 300, lines: [{ ingredientId: sugar.id, qtyMilli: 500 }] });
    expect(recipe.productId).toBe(product.id);
    await expect(svc.createRecipe(db, owner, { productId: product.id, batchLabel: "x",
      yieldQtyMilli: 1000, labourPiasters: 0, packagingPiasters: 0, overheadPiasters: 0,
      expectedWasteBps: 0, lines: [{ ingredientId: sugar.id, qtyMilli: 100 }] })).rejects.toThrow("عنده وصفة");
    const branch = await svc.createBranch(db, owner, { name: "فرع اختبار", dailyTargetPiasters: 1000000 });
    expect(branch.kind).toBe("SHOP");
    await expect(svc.createProduct(db, cashier, { name: "صنف كاشير", category: "شرقي",
      sellBy: "PIECE", pricePiasters: 1000, shelfLifeDays: 1, minStockQtyMilli: 0 })).rejects.toThrow("صلاحياتك");
  });
});
