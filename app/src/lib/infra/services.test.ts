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
const DB_PATH = "/tmp/almaleka-test.db";
let db: PrismaClient;
let branchId = "", factoryId = "", productId = "", recipeId = "";
const owner = { id: "", role: "OWNER" };
const cashier = { id: "", role: "CASHIER", branchId: "" };

beforeAll(async () => {
  rmSync(DB_PATH, { force: true });
  execSync("npx prisma db push", {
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
});

afterAll(async () => { await db.$disconnect(); rmSync(DB_PATH, { force: true }); });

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
    const results = await svc.syncOfflineSales(db, cashier, [saleInput(), signed]);
    expect(results).toContainEqual({ idempotencyKey: "test-key-1", ok: true, duplicate: true });
    expect(results).toContainEqual({ idempotencyKey: "test-key-2", ok: true, duplicate: false });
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
  it("وردية: قفل بعدّ أعمى وفرق محسوب من المبيعات النقدية", async () => {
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
    await expect(svc.createSale(db, cashier, {
      idempotencyKey: "expired-sale", branchId, paymentMethod: "CASH", paidPiasters: 1000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId: prod.id, qtyMilli: 1000 }],
    })).rejects.toThrow("المخزون مش كفاية");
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
