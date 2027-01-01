import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { makeClient } from "./db";
import * as svc from "./services";
import type { OpsDTO } from "@/lib/types";
import { decideScenarios, decideTomorrow, type DecisionInput } from "@/lib/domain/decision";

/** حلقة ٩٨: اعتماد قرار بكرة + طلب فرع بقصّ + طلب شراء ORDERED/استلام. */
const DB_PATH = `${process.env.TMPDIR ?? "/tmp"}/almaleka-decision-${process.pid}.db`;
let db: PrismaClient;
let shopId = "", factoryId = "", productId = "", pieceId = "";
let sugarId = "", flourId = "", cocoaId = "", supplierId = "";
const owner = { id: "", role: "OWNER" };
const factoryUser = { id: "", role: "FACTORY", branchId: "" };
const cashier = { id: "", role: "CASHIER", branchId: "" };

/** مدخلات خام من نفس حساب الاعتماد: مرغوب ٣ وملتزم ٢ وسكر ١٠٠٠ بس —
 *  المخصص ٢ (الملتزم) بيستهلك ١٨٠٠ فالنقص المخصص ٨٠٠ والقص بالسكر،
 *  وإعادة تشغيلها لازم تطلّع نفس مخرجات الخطة كلها (replay ١٠٠). */
const decisionInputsFixture = (opts: {
  sugarStock?: number; committedBatches?: number;
  extraItemIngredients?: { ingredientId: string; qtyMilliPerBatch: number }[];
  extraIngredients?: { id: string; name: string; baseUnit: string;
    stockQtyMilli: number; costPiastersPerUnit: number }[];
} = {}) => ({
  items: [{
    id: productId, name: "بسبوسة", sellBy: "WEIGHT",
    desiredBatches: 3, committedBatches: opts.committedBatches ?? 2,
    netYieldQtyMilli: 4000,
    forecastQtyMilli: 20000, sigmaQtyMilli: null, stockQtyMilli: 1000,
    pricePiasters: 22000, unitCostPiasters: 14000, batchCashPiasters: 15000,
    ingredients: [{ ingredientId: sugarId, qtyMilliPerBatch: 900 },
      ...(opts.extraItemIngredients ?? [])],
  }],
  ingredients: [
    { id: sugarId, name: "سكر", baseUnit: "KG",
      stockQtyMilli: opts.sugarStock ?? 1000, costPiastersPerUnit: 3800 },
    { id: flourId, name: "دقيق", baseUnit: "KG",
      stockQtyMilli: 0, costPiastersPerUnit: 2000 },
    ...(opts.extraIngredients ?? []),
  ],
  constraints: { factoryBatchesPerDay: null, planCashLimitPiasters: null },
});

/** DTO من نفس حساب decideScenarios زي queries بالحرف — فيكستشر يدوي
 *  متناقض مع المدخلات كان بيعدي لما replay بيقارن allocated بس،
 *  ووقع صح لما بقى بيقارن كل المخرجات (١٠٠). */
const opsFixture = (over: Partial<OpsDTO> = {},
  inputs: ReturnType<typeof decisionInputsFixture> = decisionInputsFixture()): OpsDTO => ({
  ready: true, daysOfHistory: 28, activeDays: 28, tomorrowLabel: "بكرة",
  tomorrowSalesPiasters: null, mapePct: null, mapeDays: 0,
  forecast: [{
    productId, productName: "بسبوسة", sellBy: "WEIGHT", shelfLifeDays: 4,
    forecastQtyMilli: 9000, dailyAvgQtyMilli: 9000, trendPct: 0,
    stockQtyMilli: 1000, coverDays: 0, recipeId: null, suggestedBatches: 3,
    learnedWasteBps: null, expectedWasteBps: 300, wasteRuns: 0,
    branchNeed: [{ branchId: shopId, branchName: "المطافي",
      forecastQtyMilli: 9000, stockQtyMilli: 0, needQtyMilli: 8000 }],
  }],
  bestSellers: [], reorder: [], transferSuggestions: [], expiryRisk: [],
  supplierBalances: [],
  decision: {
    capacitySet: false, cashLimitSet: false,
    scenarios: decideScenarios(inputs).map(({ id, result }) => ({
      id,
      items: result.items.map((r) => ({
        productId: r.id, productName: r.name, sellBy: r.sellBy,
        desiredBatches: r.desiredBatches, committedBatches: r.committedBatches,
        allocatedBatches: r.allocatedBatches,
        cutReason: r.cutReason ? { kind: r.cutReason.kind,
          ingredientName: r.cutReason.ingredientName,
          resourceName: r.cutReason.resourceName } : null,
        expectedShortageQtyMilli: r.expectedShortageQtyMilli,
        expectedLeftoverQtyMilli: r.expectedLeftoverQtyMilli })),
      ingredients: result.ingredients.map((g) => ({
        ingredientId: g.id, name: g.name, baseUnit: g.baseUnit,
        stockQtyMilli: g.stockQtyMilli, usedQtyMilli: g.usedQtyMilli,
        remainingQtyMilli: g.remainingQtyMilli,
        utilizationPct: g.utilizationPct,
        purchaseShortfallQtyMilli: g.purchaseShortfallQtyMilli,
        purchaseShortfallCostPiasters: g.purchaseShortfallCostPiasters,
        allocatedShortfallQtyMilli: g.allocatedShortfallQtyMilli,
        allocatedShortfallCostPiasters: g.allocatedShortfallCostPiasters })),
      resources: result.resources,
      totals: { ...result.totals },
      bindingConstraints: result.bindingConstraints.map((b) => ({
        kind: b.kind, ingredientName: b.ingredientName,
        resourceName: b.resourceName, used: b.used, limit: b.limit })),
      conflicts: result.conflicts.map((c) => ({
        kind: c.kind, ingredientName: c.ingredientName,
        resourceName: c.resourceName, needed: c.needed, available: c.available })),
    })),
  },
  ...over,
});

beforeAll(async () => {
  for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true });
  execSync(`"${process.execPath}" node_modules/prisma/build/index.js db push`, {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: `file:${DB_PATH}`, CHECKPOINT_DISABLE: "1" },
    stdio: "pipe",
  });
  db = makeClient(`file:${DB_PATH}`);
  const shop = await db.branch.create({ data: { code: "matafi", name: "المطافي" } });
  const factory = await db.branch.create({
    data: { code: "factory", name: "المصنع", kind: "FACTORY" } });
  shopId = shop.id; factoryId = factory.id;
  const o = await db.user.create({ data: { name: "المالك", role: "OWNER", pinHash: "x" } });
  const f = await db.user.create({
    data: { name: "مصنع", role: "FACTORY", branchId: factoryId, pinHash: "x" } });
  const c = await db.user.create({
    data: { name: "كاشير", role: "CASHIER", branchId: shopId, pinHash: "x" } });
  owner.id = o.id; factoryUser.id = f.id; factoryUser.branchId = factoryId;
  cashier.id = c.id; cashier.branchId = shopId;
  const cat = await db.category.create({ data: { name: "شرقي" } });
  const product = await db.product.create({ data: {
    code: "basbousa", name: "بسبوسة", categoryId: cat.id, sellBy: "WEIGHT",
    pricePiasters: 22000, shelfLifeDays: 4 } });
  productId = product.id;
  const piece = await db.product.create({ data: {
    code: "kunafa", name: "كنافة قطعة", categoryId: cat.id, sellBy: "PIECE",
    pricePiasters: 5000, shelfLifeDays: 2 } });
  pieceId = piece.id;
  const sugar = await db.ingredient.create({ data: {
    code: "sugar", name: "سكر", baseUnit: "KG", costPiastersPerUnit: 3800 } });
  sugarId = sugar.id;
  const flour = await db.ingredient.create({ data: {
    code: "flour", name: "دقيق", baseUnit: "KG", costPiastersPerUnit: 2000 } });
  flourId = flour.id;
  const cocoa = await db.ingredient.create({ data: {
    code: "cocoa", name: "كاكاو", baseUnit: "KG", costPiastersPerUnit: 30000 } });
  cocoaId = cocoa.id;
  await db.recipe.create({ data: {
    productId, batchLabel: "صاج", yieldQtyMilli: 4200, expectedWasteBps: 300,
    labourPiasters: 8500, packagingPiasters: 3600, overheadPiasters: 4400,
    lines: { create: [{ ingredientId: sugarId, qtyMilli: 900 }] } } });
  const supplier = await db.supplier.create({
    data: { name: "مورد الخامات", paymentTermsDays: 14 } });
  supplierId = supplier.id;
  await db.inventoryBatch.createMany({ data: [
    { branchId: factoryId, productId, qtyMilli: 1000, unitCostPiasters: 14000,
      expiresAt: new Date(Date.now() + 3 * 86400_000) },
    { branchId: factoryId, productId: pieceId, qtyMilli: 10000,
      unitCostPiasters: 3000, expiresAt: new Date(Date.now() + 2 * 86400_000) },
    { branchId: factoryId, ingredientId: sugarId, qtyMilli: 100000,
      unitCostPiasters: 3800 },
  ] });
});

afterAll(async () => {
  await db.$disconnect();
  for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true });
});

describe("طلب شراء ORDERED واستلامه", () => {
  it("الطلب ما بيحرّكش مخزون ولا دين، والاستلام الجزئي ثم الكلي من غير ازدواج", async () => {
    const po = await svc.createPurchaseOrder(db, owner, {
      supplierId, branchId: factoryId, source: "REORDER",
      idempotencyKey: "po-1",
      lines: [{ ingredientId: sugarId, qtyMilli: 10000 },
        { ingredientId: flourId, qtyMilli: 5000, unitCostPiasters: 2100 }],
    });
    expect(po.status).toBe("ORDERED");
    expect(po.totalPiasters).toBe(0);
    expect(po.orderedTotalPiasters).toBe(38000 + 10500);
    expect(po.dueAt).not.toBeNull();
    const dup = await svc.createPurchaseOrder(db, owner, {
      supplierId, branchId: factoryId, source: "REORDER", idempotencyKey: "po-1",
      lines: [{ ingredientId: sugarId, qtyMilli: 10000 },
        { ingredientId: flourId, qtyMilli: 5000, unitCostPiasters: 2100 }] });
    expect(dup.id).toBe(po.id);
    expect(await db.purchase.count()).toBe(1);
    const sugarBefore = (await db.inventoryBatch.aggregate({
      where: { ingredientId: sugarId }, _sum: { qtyMilli: true } }))._sum.qtyMilli;
    const lines = await db.purchaseLine.findMany({ where: { purchaseId: po.id } });
    const sugarLine = lines.find((l) => l.ingredientId === sugarId)!;
    // مرتجع قبل الاستلام مرفوض
    await expect(svc.returnPurchase(db, owner, {
      purchaseId: po.id, lines: [{ ingredientId: sugarId, qtyMilli: 1000 }] }))
      .rejects.toThrow(/ما اتستلمش/);
    const partial = await svc.receivePurchaseOrder(db, factoryUser, {
      purchaseId: po.id, idempotencyKey: "recv-1",
      lines: [{ lineId: sugarLine.id, receivedQtyMilli: 4000 }] });
    expect(partial.status).toBe("PARTIALLY_RECEIVED");
    expect(partial.totalPiasters).toBe(15200);
    // إعادة نفس الاستلام بنفس المفتاح ما بتزودش مخزون
    const again = await svc.receivePurchaseOrder(db, factoryUser, {
      purchaseId: po.id, idempotencyKey: "recv-1",
      lines: [{ lineId: sugarLine.id, receivedQtyMilli: 4000 }] });
    expect(again.totalPiasters).toBe(15200);
    const sugarAfter = (await db.inventoryBatch.aggregate({
      where: { ingredientId: sugarId }, _sum: { qtyMilli: true } }))._sum.qtyMilli;
    expect((sugarAfter ?? 0) - (sugarBefore ?? 0)).toBe(4000);
    // استلام فوق الباقي مرفوض
    await expect(svc.receivePurchaseOrder(db, owner, {
      purchaseId: po.id,
      lines: [{ lineId: sugarLine.id, receivedQtyMilli: 7000 }] }))
      .rejects.toThrow(/أكبر من الباقي/);
    const full = await svc.receivePurchaseOrder(db, owner, { purchaseId: po.id });
    expect(full.status).toBe("RECEIVED");
    expect(full.totalPiasters).toBe(full.orderedTotalPiasters);
    const dueDays = Math.round(
      ((full.dueAt?.getTime() ?? 0) - (full.receivedAt?.getTime() ?? 0)) / 86400_000);
    expect(dueDays).toBe(14);
    await expect(svc.receivePurchaseOrder(db, owner, { purchaseId: po.id }))
      .rejects.toThrow(/مش مستني استلام/);
    // مرتجع بعد الاستلام بيقلل المستحق
    const ret = await svc.returnPurchase(db, owner, {
      purchaseId: po.id, lines: [{ ingredientId: flourId, qtyMilli: 1000 }] });
    expect(ret.returnedPiasters).toBe(2100);
  });

  it("إلغاء طلب ما اتستلمش من غير مرتجع", async () => {
    const po = await svc.createPurchaseOrder(db, owner, {
      supplierId, branchId: factoryId,
      lines: [{ ingredientId: cocoaId, qtyMilli: 2000 }] });
    const cancelled = await svc.cancelPurchase(db, owner, po.id, "مش محتاجينه");
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.totalPiasters).toBe(0);
  });
});

describe("اعتماد قرار بكرة", () => {
  it("بينشئ خطة ومهام وتحويل مجمع وطلب شراء صافي، وidempotent", async () => {
    // طلب مفتوح سكر ٣٠٠ — نقص المخصص ٨٠٠ يبقى صافي ٥٠٠
    await svc.createPurchaseOrder(db, owner, {
      supplierId, branchId: factoryId,
      lines: [{ ingredientId: sugarId, qtyMilli: 300 }] });
    const r = await svc.approveDecisionPlan(db, owner, {
      scenario: "balanced", ops: opsFixture(), supplierId,
      decisionInputs: decisionInputsFixture(),
      planDate: "2027-01-03", idempotencyKey: "plan-1" });
    expect(r.duplicate).toBe(false);
    expect(r.plan.allocatedBatches).toBe(2);
    expect(r.plan.desiredBatches).toBe(3);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0].status).toBe("PLANNED");
    expect(r.lines[0].cutReasonKind).toBe("ingredient");
    expect(r.transfers).toHaveLength(1);
    expect(r.transfers[0].toBranchId).toBe(shopId);
    expect(r.transfers[0].source).toBe("DECISION_PLAN");
    expect(r.transfers[0].neededBy).not.toBeNull();
    const tLines = await db.transferLine.findMany({
      where: { transferId: r.transfers[0].id } });
    expect(tLines[0].qtyMilli).toBe(8000);
    expect(r.purchases).toHaveLength(1);
    expect(r.purchases[0].status).toBe("ORDERED");
    const poLines = await db.purchaseLine.findMany({
      where: { purchaseId: r.purchases[0].id } });
    expect(poLines).toHaveLength(1);
    expect(poLines.find((l) => l.ingredientId === sugarId)?.qtyMilli).toBe(500);
    // نفس اليوم/السيناريو مكررة آمنة، سيناريو تاني مرفوض، كاشير مرفوض
    const dup = await svc.approveDecisionPlan(db, owner, {
      scenario: "balanced", ops: opsFixture(), supplierId,
      decisionInputs: decisionInputsFixture(), planDate: "2027-01-03" });
    expect(dup.duplicate).toBe(true);
    expect(dup.plan.id).toBe(r.plan.id);
    expect(await db.decisionPlan.count()).toBe(1);
    await expect(svc.approveDecisionPlan(db, owner, {
      scenario: "margin", ops: opsFixture(), supplierId,
      decisionInputs: decisionInputsFixture(), planDate: "2027-01-03" }))
      .rejects.toThrow(/خطة معتمدة أصلًا/);
    await expect(svc.approveDecisionPlan(db, cashier, {
      scenario: "balanced", ops: opsFixture(),
      decisionInputs: decisionInputsFixture(), planDate: "2027-01-04" }))
      .rejects.toThrow(/للمالك/);
    // تنفيذ المهمة بيقفلها ويربط التشغيلة، والتكرار مرفوض
    const batch = await svc.executeDecisionPlanLine(db, factoryUser, {
      planLineId: r.lines[0].id, actualQtyMilli: 8000,
      wasteReason: "هالك صاج", idempotencyKey: "exec-1" });
    expect(batch.decisionPlanLineId).toBe(r.lines[0].id);
    expect((await db.decisionPlanLine.findUnique({
      where: { id: r.lines[0].id } }))?.status).toBe("DONE");
    await expect(svc.executeDecisionPlanLine(db, factoryUser, {
      planLineId: r.lines[0].id, actualQtyMilli: 8000,
      wasteReason: "تاني", idempotencyKey: "exec-2" }))
      .rejects.toThrow(/مش مستنية تنفيذ/);
    const dev = await svc.decisionPlanDeviation(db, owner, r.plan.id);
    expect(dev.totals).toEqual({ allocatedBatches: 2, executedBatches: 2,
      batchDeviation: 0, executionPct: 100 });
    expect(dev.items[0].linkedExecution).toBe(true);
    const tasks = await svc.decisionPlanTasks(db, factoryUser, "2027-01-03");
    expect(tasks?.lines[0].product.name).toBe("بسبوسة");
    expect(tasks && "inputsJson" in tasks).toBe(false);
  });

  it("نقص من غير مورد معروف بيبان سبب صريح مش طلب مخترع", async () => {
    // كاكاو في الوصفة بمخزون صفر وملتزم ٢ = نقص مخصص ١٠٠٠، وسكر
    // كافي فمفيش نقص تاني — ومن غير مورد معروف للكاكاو مفيش طلب.
    const inputs = decisionInputsFixture({ sugarStock: 10000,
      extraItemIngredients: [{ ingredientId: cocoaId, qtyMilliPerBatch: 500 }],
      extraIngredients: [{ id: cocoaId, name: "كاكاو", baseUnit: "KG",
        stockQtyMilli: 0, costPiastersPerUnit: 30000 }] });
    const r = await svc.approveDecisionPlan(db, factoryUser, {
      scenario: "service-cash", ops: opsFixture({}, inputs),
      decisionInputs: inputs, planDate: "2027-01-05" });
    expect(r.purchases).toHaveLength(0);
    expect(r.purchaseSkippedReason).toContain("كاكاو");
    expect(r.plan.expectedRevenuePiasters).toBeNull(); // المصنع ما يشوفش هامش
  });

  it("inputsJson يعيد إنتاج التخصيص، والبصمة تتغير بتغير المدخلات (٩٩)", async () => {
    const first = await db.decisionPlan.findFirstOrThrow({
      where: { planDate: "2027-01-03" }, include: { lines: true } });
    expect(first.inputsJson).toBeTruthy();
    const replay = decideTomorrow(
      JSON.parse(first.inputsJson!) as DecisionInput);
    expect(replay.items.map((i) => [i.id, i.allocatedBatches]))
      .toEqual(first.lines.map((l) => [l.productId, l.allocatedBatches]));
    // المدخلات الخام ما بتطلعش في DTO الـops
    expect(JSON.stringify(opsFixture())).not.toContain("inputsJson");
    // مدخلات مختلفة (سكر يكفي تشغيلة واحدة ومن غير ملتزم) = تخصيص وبصمة مختلفين
    const inputs2 = decisionInputsFixture({ sugarStock: 900, committedBatches: 0 });
    const second = await svc.approveDecisionPlan(db, owner, {
      scenario: "balanced", ops: opsFixture({}, inputs2), supplierId,
      decisionInputs: inputs2, planDate: "2027-01-06" });
    expect(second.plan.allocatedBatches).toBe(1);
    expect(second.plan.sourceHash).not.toBe(first.sourceHash);
    const replay2 = decideTomorrow(
      JSON.parse(second.plan.inputsJson!) as DecisionInput);
    expect(replay2.items[0].allocatedBatches).toBe(1);
    // مدخلات من حساب تاني (تخصيصها مش تخصيص الخطة) تترفض قبل الحفظ
    await expect(svc.approveDecisionPlan(db, owner, {
      scenario: "balanced", ops: opsFixture(), supplierId,
      decisionInputs: inputs2, planDate: "2027-01-07" }))
      .rejects.toThrow(/مش من نفس حساب/);
    // ومن غير مدخلات أصلًا مفيش اعتماد
    await expect(svc.approveDecisionPlan(db, owner, {
      scenario: "balanced", ops: opsFixture(), supplierId,
      planDate: "2027-01-08" }))
      .rejects.toThrow(/مدخلات القرار مش موجودة/);
  });
});

describe("طلب فرع وإرسال متعدد السطور", () => {
  it("طلب بميعاد احتياج واعتماد بقصّ سطر ورفض سطر", async () => {
    const req = await svc.createBranchRequest(db, cashier, {
      fromBranchId: factoryId, toBranchId: shopId,
      neededBy: new Date(Date.now() + 86400_000),
      lines: [{ productId, qtyMilli: 1000 }, { productId: pieceId, qtyMilli: 5000 }] });
    expect(req.source).toBe("BRANCH_REQUEST");
    expect(req.neededBy).not.toBeNull();
    const lines = await db.transferLine.findMany({ where: { transferId: req.id } });
    const pieceLine = lines.find((l) => l.productId === pieceId)!;
    const basLine = lines.find((l) => l.productId === productId)!;
    const approved = await svc.approveTransfer(db, factoryUser, req.id, {
      lines: [{ lineId: pieceLine.id, approvedQtyMilli: 3000 },
        { lineId: basLine.id, approvedQtyMilli: 0 }] });
    expect(approved.status).toBe("IN_TRANSIT");
    expect(approved.approvedById).toBe(factoryUser.id);
    const after = await db.transferLine.findMany({ where: { transferId: req.id } });
    expect(after.find((l) => l.id === pieceLine.id)?.qtyMilli).toBe(3000);
    expect(after.find((l) => l.id === pieceLine.id)?.requestedQtyMilli).toBe(5000);
    expect(after.find((l) => l.id === basLine.id)?.qtyMilli).toBe(0);
    const received = await svc.receiveTransfer(db, cashier, req.id);
    expect(received.status).toBe("RECEIVED");
    const shopStock = await db.inventoryBatch.aggregate({
      where: { branchId: shopId, productId: pieceId }, _sum: { qtyMilli: true } });
    expect(shopStock._sum.qtyMilli).toBe(3000);
  });

  it("قصّ الكل لصفر بيلغي الطلب، وإرسال مباشر متعدد السطور ذرّي", async () => {
    const req = await svc.createBranchRequest(db, cashier, {
      fromBranchId: factoryId, toBranchId: shopId,
      neededBy: new Date(Date.now() + 86400_000),
      lines: [{ productId: pieceId, qtyMilli: 1000 }] });
    const line = await db.transferLine.findFirst({ where: { transferId: req.id } });
    const cancelled = await svc.approveTransfer(db, owner, req.id, {
      lines: [{ lineId: line!.id, approvedQtyMilli: 0 }] });
    expect(cancelled.status).toBe("CANCELLED");

    const sent = await svc.sendTransfer(db, factoryUser, {
      fromBranchId: factoryId, toBranchId: shopId, idempotencyKey: "send-1",
      lines: [{ productId, qtyMilli: 500 }, { productId: pieceId, qtyMilli: 2000 }] });
    expect(sent.status).toBe("IN_TRANSIT");
    const sentDup = await svc.sendTransfer(db, factoryUser, {
      fromBranchId: factoryId, toBranchId: shopId, idempotencyKey: "send-1",
      lines: [{ productId, qtyMilli: 500 }, { productId: pieceId, qtyMilli: 2000 }] });
    expect(sentDup.id).toBe(sent.id);
    // سطر ناقص مخزون بيوقع الإرسال كله من غير أثر
    const before = await db.transfer.count();
    await expect(svc.sendTransfer(db, factoryUser, {
      fromBranchId: factoryId, toBranchId: shopId,
      lines: [{ productId: pieceId, qtyMilli: 1000 },
        { productId, qtyMilli: 999000 }] })).rejects.toThrow();
    expect(await db.transfer.count()).toBe(before);
    // الكاشير ما يبعتش مباشر
    await expect(svc.sendTransfer(db, cashier, {
      fromBranchId: shopId, toBranchId: factoryId,
      lines: [{ productId: pieceId, qtyMilli: 1000 }] })).rejects.toThrow();
  });
});
