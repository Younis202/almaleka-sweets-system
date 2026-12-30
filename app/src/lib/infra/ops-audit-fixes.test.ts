import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";

/** تدقيق OR عدائي — توصيل queries: مخزون بينتهي النهاردة، هدف صريح
 *  من غير توقّع (حد أدنى/تورتة بكرة)، وخامة هتموت قبل استهلاكها. */
const DB_PATH = `${process.env.TMPDIR ?? process.env.TEMP ?? "/tmp"}/almaleka-ops-audit-test-${process.pid}.db`;
process.env.DATABASE_URL = `file:${DB_PATH}`;
let db: PrismaClient;
let queries: typeof import("./queries");
let branchId = "", factoryId = "", catId = "", flourId = "";
const owner = { id: "", role: "OWNER" as never, branchId: null as string | null, name: "x", mustChangePin: false };
let seq = 0;

async function mkProduct(name: string, minStockQtyMilli = 0) {
  const p = await db.product.create({ data: {
    code: `p-${++seq}`, name, categoryId: catId, sellBy: "PIECE",
    pricePiasters: 20000, shelfLifeDays: 4, minStockQtyMilli } });
  await db.recipe.create({ data: { productId: p.id, batchLabel: "صاج",
    yieldQtyMilli: 10000, expectedWasteBps: 0,
    lines: { create: [{ ingredientId: flourId, qtyMilli: 1000 }] } } });
  return p.id;
}

beforeAll(async () => {
  for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true });
  execSync(`"${process.execPath}" node_modules/prisma/build/index.js db push`,
    { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: `file:${DB_PATH}`, CHECKPOINT_DISABLE: "1" }, stdio: "pipe" });
  const { makeClient } = await import("./db");
  db = makeClient(`file:${DB_PATH}`);
  queries = await import("./queries");
  branchId = (await db.branch.create({ data: { code: "shop", name: "المحل" } })).id;
  factoryId = (await db.branch.create({ data: { code: "factory", name: "المصنع", kind: "FACTORY" } })).id;
  owner.id = (await db.user.create({ data: { name: "المالك", role: "OWNER", pinHash: "x" } })).id;
  catId = (await db.category.create({ data: { name: "شرقي" } })).id;
  flourId = (await db.ingredient.create({ data: {
    code: "flour", name: "دقيق", baseUnit: "KG", costPiastersPerUnit: 3000 } })).id;
});
afterAll(async () => { await db.$disconnect(); for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true }); });

describe("OR queries — مخزون صالح لبكرة وهدف صريح", () => {
  it("مخزون بينتهي النهاردة ما بيغطيش توقّع بكرة: احتياج وتشغيلات بيظهروا", async () => {
    const pid = await mkProduct("بينتهي النهاردة");
    for (let i = 1; i <= 28; i++) {
      const at = new Date(queries.startOfCairoDay(-i).getTime() + 12 * 3600_000);
      await db.sale.create({ data: { code: `S-${++seq}`, branchId, totalPiasters: 200000,
        idempotencyKey: `k-${seq}`, clientCreatedAt: at, createdAt: at,
        lines: { create: [{ productId: pid, qtyMilli: 10000,
          unitPricePiasters: 20000, lineTotalPiasters: 200000 }] } } });
    }
    await db.inventoryBatch.create({ data: { branchId, productId: pid, qtyMilli: 10000,
      unitCostPiasters: 5000, totalCostPiasters: 50000,
      expiresAt: new Date(queries.startOfCairoDay(1).getTime() - 3600_000) } });
    const snap = await queries.loadSnapshot(owner);
    const row = snap.ops.forecast.find((f) => f.productId === pid)!;
    expect(row.forecastQtyMilli).toBeGreaterThan(8000);
    expect(row.branchNeed[0].needQtyMilli).toBeGreaterThan(8000); // القديم صفر
    expect(row.coverDays).toBe(0);
    expect(row.suggestedBatches).toBeGreaterThanOrEqual(1); // القديم صفر
  });

  it("حد أدنى/تورتة بكرة معروفة من غير توقّع بيع = تشغيلات مقترحة مش null", async () => {
    const minPid = await mkProduct("حد أدنى بس", 10000);
    const cakePid = await mkProduct("تورتة بكرة");
    await db.cakeOrder.create({ data: { code: `C-${++seq}`, customerName: "زبون",
      customerPhone: "0100", description: "تورتة", branchId,
      pickupAt: new Date(queries.startOfCairoDay(1).getTime() + 12 * 3600_000),
      totalPiasters: 200000, status: "NEW", productId: cakePid, qtyMilli: 10000 } });
    const snap = await queries.loadSnapshot(owner);
    const minRow = snap.ops.forecast.find((f) => f.productId === minPid)!;
    expect(minRow.suggestedBatches).toBe(1); // القديم null لغياب التوقّع
    const cakeRow = snap.ops.forecast.find((f) => f.productId === cakePid)!;
    expect(cakeRow.branchNeed[0].needQtyMilli).toBe(10000);
    expect(cakeRow.suggestedBatches).toBe(1);
  });

  it("خامة مخزونها هيموت بعد ٣ أيام: التغطية ٣ وإعادة الطلب ظاهرة", async () => {
    const sugar = await db.ingredient.create({ data: {
      code: "sugar", name: "سكر", baseUnit: "KG", costPiastersPerUnit: 4000 } });
    await db.inventoryBatch.create({ data: { branchId: factoryId, ingredientId: sugar.id,
      qtyMilli: 14000, unitCostPiasters: 4000, totalCostPiasters: 56000,
      expiresAt: new Date(Date.now() + 3 * 86400_000) } });
    for (let i = 1; i <= 28; i++) {
      await db.stockMovement.create({ data: { branchId: factoryId, ingredientId: sugar.id,
        kind: "PRODUCTION_CONSUME", qtyMilli: -1000,
        createdAt: new Date(queries.startOfCairoDay(-i).getTime() + 12 * 3600_000) } });
    }
    const snap = await queries.loadSnapshot(owner);
    const row = snap.ops.reorder.find((r) => r.ingredientId === sugar.id);
    expect(row).toBeTruthy(); // القديم: تغطية ١٤ يوم فمفيش طلب أصلًا
    expect(row!.coverDays).toBeLessThanOrEqual(3.1);
    expect(row!.reorderQtyMilli).toBeGreaterThan(9000);
  });

  it("تورتة بكرة فوق البيع العادي، والخاسر ما بيتنتجش رغم التوقّع", async () => {
    const cakePid = await mkProduct("بيع + تورتة بكرة");
    const loserPid = await mkProduct("خاسر");
    await db.product.update({ where: { id: loserPid }, data: { pricePiasters: 100 } });
    // تكلفة الوحدة ٣٠٠ (كيلو دقيق ٣٠٠٠ على عائد ١٠) والسعر ١٠٠ = خسارة مؤكدة
    for (const pid of [cakePid, loserPid]) {
      for (let i = 1; i <= 28; i++) {
        const at = new Date(queries.startOfCairoDay(-i).getTime() + 12 * 3600_000);
        await db.sale.create({ data: { code: `S-${++seq}`, branchId, totalPiasters: 200000,
          idempotencyKey: `k-${seq}`, clientCreatedAt: at, createdAt: at,
          lines: { create: [{ productId: pid, qtyMilli: 10000,
            unitPricePiasters: 20000, lineTotalPiasters: 200000 }] } } });
      }
    }
    await db.cakeOrder.create({ data: { code: `C-${++seq}`, customerName: "زبون",
      customerPhone: "0100", description: "تورتة", branchId,
      pickupAt: new Date(queries.startOfCairoDay(1).getTime() + 12 * 3600_000),
      totalPiasters: 200000, status: "NEW", productId: cakePid, qtyMilli: 10000 } });
    const snap = await queries.loadSnapshot(owner);
    const cakeRow = snap.ops.forecast.find((f) => f.productId === cakePid)!;
    expect(cakeRow.branchNeed[0].needQtyMilli).toBeGreaterThan(18000); // القديم ~١٠٠٠٠
    expect(cakeRow.suggestedBatches).toBeGreaterThanOrEqual(2);
    const loserRow = snap.ops.forecast.find((f) => f.productId === loserPid)!;
    expect(loserRow.forecastQtyMilli).toBeGreaterThan(8000);
    expect(loserRow.suggestedBatches).toBe(0); // القديم تشغيلة بأرضية أهداف الفروع
  });

  it("هالك ٩٠٪ بيقلب اقتصاديات الوحدة: ما بيتنتجش على تكلفة إجمالية كاذبة", async () => {
    const pid = await mkProduct("هالك قاتل");
    await db.product.update({ where: { id: pid }, data: { pricePiasters: 1000 } });
    await db.recipe.updateMany({ where: { productId: pid }, data: { expectedWasteBps: 9000 } });
    // تكلفة إجمالية ٣٠٠/وحدة تبان رابحة عند سعر ١٠٠٠، والصافية بعد
    // هالك ٩٠٪ = ٣٠٠٠/وحدة صالحة = خسارة مؤكدة
    for (let i = 1; i <= 28; i++) {
      const at = new Date(queries.startOfCairoDay(-i).getTime() + 12 * 3600_000);
      const qty = i % 2 ? 5000 : 15000;
      await db.sale.create({ data: { code: `S-${++seq}`, branchId, totalPiasters: qty * 20,
        idempotencyKey: `k-${seq}`, clientCreatedAt: at, createdAt: at,
        lines: { create: [{ productId: pid, qtyMilli: qty,
          unitPricePiasters: 1000, lineTotalPiasters: qty * 20 }] } } });
    }
    const snap = await queries.loadSnapshot(owner);
    const row = snap.ops.forecast.find((f) => f.productId === pid)!;
    expect(row.suggestedBatches).toBe(0);
  });
});
