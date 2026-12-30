import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { makeClient } from "./db";
import * as svc from "./services";

const DB_PATH = `${process.env.TMPDIR ?? process.env.TEMP ?? "/tmp"}/almaleka-pos-p0-test-${process.pid}.db`;
let db: PrismaClient;
let branchId = "", productId = "";
const owner = { id: "", role: "OWNER" };
const cashier = { id: "", role: "CASHIER", branchId: "" };

beforeAll(async () => {
  for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true });
  execSync(`"${process.execPath}" node_modules/prisma/build/index.js db push`, { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: `file:${DB_PATH}`, CHECKPOINT_DISABLE: "1" }, stdio: "pipe" });
  db = makeClient(`file:${DB_PATH}`);
  const branch = await db.branch.create({ data: { code: "matafi", name: "ميدان المطافي" } });
  branchId = branch.id; cashier.branchId = branch.id;
  const o = await db.user.create({ data: { name: "المالك", role: "OWNER", pinHash: "x" } });
  const c = await db.user.create({ data: { name: "كاشير", role: "CASHIER", branchId, pinHash: "x" } });
  owner.id = o.id; cashier.id = c.id;
  const cat = await db.category.create({ data: { name: "شرقي" } });
  const product = await db.product.create({ data: { code: "basbousa", name: "بسبوسة", categoryId: cat.id, sellBy: "WEIGHT", pricePiasters: 20000, shelfLifeDays: 4 } });
  productId = product.id;
  await db.inventoryBatch.create({ data: { branchId, productId, qtyMilli: 10000, unitCostPiasters: 12000, expiresAt: new Date(Date.now() + 86400_000) } });
  await svc.openShift(db, cashier, { branchId, openingCashPiasters: 10000 });
});
afterAll(async () => { await db.$disconnect(); for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true }); });

describe("P0 الكاشير", () => {
  it("خصم فوق حد الكاشير من غير موافقة مدير بيترفض، وبموافقة بيعدي", async () => {
    const base = { branchId, paymentMethod: "CASH", paidPiasters: 50000, clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 1000 }], discountBps: 1000 };
    await expect(svc.createSale(db, cashier, { ...base, idempotencyKey: "p0-disc-no" })).rejects.toThrow(/المدير/);
    const r = await svc.createSale(db, cashier, { ...base, idempotencyKey: "p0-disc-ok", discountApproved: true, discountManagerId: owner.id });
    expect(r.sale.subtotalPiasters).toBe(20000);
    expect(r.sale.discountPiasters).toBe(2000);
    expect(r.sale.totalPiasters).toBe(18000);
    expect(r.sale.discountById).toBe(owner.id); // الموافقة متسجلة باسم المدير مش البائع
  });
  it("دفع مقسم كاش+فيزا: المجموع إجباري والوردية تحسب الكاش بس", async () => {
    await expect(svc.createSale(db, cashier, {
      idempotencyKey: "p0-split-bad", branchId, paymentMethod: "SPLIT", paidPiasters: 10000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 1000 }],
      payments: [{ method: "CASH", amountPiasters: 10000 }, { method: "CARD", amountPiasters: 5000 }],
    })).rejects.toThrow(/يساوي/);
    const r = await svc.createSale(db, cashier, {
      idempotencyKey: "p0-split-ok", branchId, paymentMethod: "SPLIT", paidPiasters: 15000,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 1000 }],
      payments: [{ method: "CASH", amountPiasters: 12000 }, { method: "CARD", amountPiasters: 8000 }],
    });
    expect(r.sale.paymentMethod).toBe("SPLIT");
    expect(r.sale.changePiasters).toBe(3000);
    expect(await db.salePayment.count({ where: { saleId: r.sale.id } })).toBe(2);
  });
  it("مرتجع جزئي بيرجع مخزون وقيد عكسي، وتجاوز المباع بيترفض", async () => {
    const sale = await db.sale.findUnique({ where: { idempotencyKey: "p0-split-ok" }, include: { lines: true } });
    const before = (await db.inventoryBatch.findFirst({ where: { branchId, productId } }))!.qtyMilli;
    const r = await svc.createSaleReturn(db, cashier, {
      saleId: sale!.id, reason: "غيّر رأيه", refundMethod: "CASH", idempotencyKey: "p0-ret-1",
      lines: [{ saleLineId: sale!.lines[0].id, qtyMilli: 500 }],
    });
    expect(r.saleReturn.totalPiasters).toBe(10000);
    const after = (await db.inventoryBatch.findFirst({ where: { branchId, productId } }))!.qtyMilli;
    expect(after - before).toBe(500);
    const journal = await db.journalEntry.findFirst({ where: { source: "sale-return" }, include: { lines: true } });
    expect(journal!.lines.reduce((a, l) => a + l.debitPiasters - l.creditPiasters, 0)).toBe(0);
    await expect(svc.createSaleReturn(db, cashier, {
      saleId: sale!.id, reason: "تاني", idempotencyKey: "p0-ret-2",
      lines: [{ saleLineId: sale!.lines[0].id, qtyMilli: 600 }],
    })).rejects.toThrow(/أكبر/);
  });
  it("تعليق واستدعاء فاتورة بيحفظ السلة", async () => {
    const held = await svc.holdInvoice(db, cashier, { branchId, cart: { [productId]: 750 }, discountBps: 500 });
    const recalled = await svc.recallInvoice(db, cashier, held.id);
    expect(recalled.cart[productId]).toBe(750);
    expect(recalled.discountBps).toBe(500);
    // الاستدعاء ما بيستهلكش — الاستهلاك بنجاح البيع بس
    const again = await svc.recallInvoice(db, cashier, held.id);
    expect(again.cart[productId]).toBe(750);
    await svc.createSale(db, cashier, { idempotencyKey: "p0-held-sale", branchId,
      paymentMethod: "CASH", paidPiasters: 20000, heldInvoiceId: held.id, discountBps: 500,
      clientCreatedAt: new Date().toISOString(), lines: [{ productId, qtyMilli: 750 }] });
    await expect(svc.recallInvoice(db, cashier, held.id)).rejects.toThrow();
  });
  it("الكاشير يطلب تحويل من المصنع لفرعه، ومش لفرع تاني", async () => {
    const factory = await db.branch.create({ data: { code: "factory", name: "المصنع", kind: "FACTORY" } });
    const other = await db.branch.create({ data: { code: "jarhi", name: "الجارحي" } });
    const t = await svc.createTransfer(db, cashier, {
      fromBranchId: factory.id, toBranchId: branchId, lines: [{ productId, qtyMilli: 2000 }],
    });
    expect(t.status).toBe("PENDING");
    await expect(svc.createTransfer(db, cashier, {
      fromBranchId: factory.id, toBranchId: other.id, lines: [{ productId, qtyMilli: 1000 }],
    })).rejects.toThrow(/فرعك/);
  });
  it("تعليق فاتورة بخصم فوق حد الكاشير بيعدي — الموافقة عند الإتمام", async () => {
    const held = await svc.holdInvoice(db, cashier, { branchId, cart: { [productId]: 500 }, discountBps: 1000 });
    expect(held.discountBps).toBe(1000);
    await svc.cancelHeldInvoice(db, cashier, held.id);
  });
  it("طلب تورتة بميعاد استلام عدى بيترفض", async () => {
    await expect(svc.createCakeOrder(db, cashier, {
      customerName: "زبون", customerPhone: "01001234567", description: "شوكولاتة",
      branchId, pickupAt: new Date(Date.now() - 86400_000), totalPiasters: 80000, depositPiasters: 30000,
    })).rejects.toThrow(/عدى/);
  });
  it("قفل الوردية: كاش المقسم ناقص مرتجع الكاش بس", async () => {
    const shift = await db.shift.findFirst({ where: { branchId, status: "OPEN" } });
    // عهدة 100 + بيع خصم كاش 180 + كاش مقسم 120 − مرتجع 100 + بيع معلقة بخصمها 142.50 = 442.50 جنيه
    const closed = await svc.closeShift(db, cashier, { shiftId: shift!.id, countedCashPiasters: 44250 });
    expect(closed.expectedCashPiasters).toBe(44250);
    expect(closed.variancePiasters).toBe(0);
  });
});
