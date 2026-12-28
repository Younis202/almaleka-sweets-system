import type { PrismaClient } from "@/generated/prisma/client";
import {
  allocateFefo, assertCan, cakeMoney, lineCostPiasters, productionResult,
  recipeBatchCost, saleTotals, shiftVariance, discountFor, assertDiscountAllowed, validateSplit, returnAmount, type Permission, type QueuedSale,
} from "@/lib/domain/core";
import { writeAudit, type Tx } from "./audit";
import { queueHashOf, verifySaleSignature } from "./offline";
import { saleJournal, splitSaleJournal, returnJournal, depositJournal, cakeDeliveryJournal, productionJournal, adjustJournal, wasteJournal, purchaseJournal, expenseJournal, balanced, type JournalEntry } from "@/lib/domain/accounting";
async function postJournal(tx:Tx,actorId:string,sourceId:string,e:JournalEntry){ if(!balanced(e)) throw new Error("قيد غير متوازن"); await tx.journalEntry.create({data:{source:e.source,sourceId,summary:e.summary,createdById:actorId,lines:{create:e.lines}}}); }

export interface Actor { id: string; role: string; branchId?: string | null }
const guard = (actor: Actor, perm: Permission) => assertCan(actor.role, perm);
/** عزل فروع: المستخدم المرتبط بفرع ما يشتغلش على فرع تاني (المالك/المدير من غير فرع = الكل). */
function assertBranch(actor: Actor, branchId?: string | null) {
  if ((actor.role === "CASHIER" || actor.role === "FACTORY") && !actor.branchId)
    throw new Error("المستخدم مش مربوط بفرع — المدير يربطه الأول");
  if (actor.branchId && branchId && actor.branchId !== branchId && actor.role !== "OWNER")
    throw new Error("العملية دي على فرع تاني مش فرعك");
}
const posInt = (n: number, msg: string) => { if (!Number.isInteger(n) || n <= 0) throw new Error(msg); };
const nonNegInt = (n: number, msg: string) => { if (!Number.isInteger(n) || n < 0) throw new Error(msg); };

async function nextCode(tx: Tx, prefix: string, count: () => Promise<number>): Promise<string> {
  return `${prefix}-${(await count()) + 1}`;
}

/** خصم FEFO من تشغيلات مخزون فرع + سطر دفتر حركة لكل تشغيلة. */
async function deductFefo(tx: Tx, input: {
  branchId: string; productId?: string; ingredientId?: string; qtyMilli: number;
  kind: string; refType: string; refId: string; actorId: string; reason?: string; allowExpired?: boolean;
}): Promise<number> {
  const batches = await tx.inventoryBatch.findMany({
    where: {
      branchId: input.branchId, qtyMilli: { gt: 0 },
      // المنتهي ما يتباعش ولا يتحول ولا يدخل إنتاج؛ يتشال هالك/تسوية بس.
      ...(input.allowExpired ? {} : { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }),
      ...(input.productId ? { productId: input.productId } : { ingredientId: input.ingredientId }),
    },
    orderBy: [{ expiresAt: "asc" }, { createdAt: "asc" }],
  });
  let allocations;
  try {
    allocations = allocateFefo(batches, input.qtyMilli);
  } catch {
    throw new Error("المخزون مش كفاية في الفرع ده للكمية دي");
  }
  let cost = 0;
  for (const a of allocations) {
    const dec = await tx.inventoryBatch.updateMany({ where: { id: a.batchId, qtyMilli: { gte: a.qtyMilli } }, data: { qtyMilli: { decrement: a.qtyMilli } } });
    if (dec.count !== 1) throw new Error("المخزون اتغيّر في نفس اللحظة — حاول تاني");
    await tx.stockMovement.create({
      data: {
        branchId: input.branchId, inventoryBatchId: a.batchId,
        productId: input.productId ?? null, ingredientId: input.ingredientId ?? null,
        kind: input.kind, qtyMilli: -a.qtyMilli, refType: input.refType, refId: input.refId,
        reason: input.reason ?? null, actorId: input.actorId,
      },
    });
    cost += a.costPiasters;
  }
  return cost;
}

/* ================= البيع (أونلاين وأوفلاين بنفس الطريق) ================= */
export interface CreateSaleInput extends QueuedSale { offline?: boolean }

export async function createSale(client: PrismaClient, actor: Actor, input: CreateSaleInput) {
  guard(actor, "sale.create");
  assertBranch(actor, input.branchId);
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 100) throw new Error("الفاتورة فاضية أو كبيرة زيادة");
  if (!input.idempotencyKey || input.idempotencyKey.length > 128) throw new Error("مفتاح عدم التكرار ناقص");
  if (!["CASH", "CARD", "WALLET", "SPLIT"].includes(input.paymentMethod)) throw new Error("طريقة دفع مش معروفة");
  assertDiscountAllowed(actor.role, input.discountBps ?? 0, !!input.discountApproved);
  nonNegInt(input.paidPiasters, "المستلم مش سليم");
  for (const l of input.lines) posInt(l.qtyMilli, "كمية مش سليمة");
  // إعادة إرسال نفس المفتاح = نفس الفاتورة، من غير خصم تاني.
  const existing = await client.sale.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (existing) {
    if (existing.branchId !== input.branchId || existing.userId !== actor.id) throw new Error("مفتاح الفاتورة مستخدم قبل كده");
    return { sale: existing, duplicate: true };
  }

  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const dup = await t.sale.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (dup) {
      if (dup.branchId !== input.branchId || dup.userId !== actor.id) throw new Error("مفتاح الفاتورة مستخدم قبل كده");
      return { sale: dup, duplicate: true };
    }

    const products = await t.product.findMany({ where: { id: { in: input.lines.map((l) => l.productId) }, active: true } });
    if (products.length !== new Set(input.lines.map((l) => l.productId)).size) throw new Error("في صنف مش موجود أو متوقف");
    const priceOf = new Map(products.map((p) => [p.id, p.pricePiasters]));
    if (input.offline) for (const l of input.lines) {
      const snap = (l as { unitPricePiasters?: number }).unitPricePiasters;
      if (snap !== undefined) { posInt(snap, "سعر أوفلاين مش سليم"); priceOf.set(l.productId, snap); }
    }
    const gross = saleTotals(
      input.lines.map((l) => ({ ...l, unitPricePiasters: priceOf.get(l.productId)! })),
      input.paidPiasters,
    );
    const disc = discountFor(gross.totalPiasters, input.discountBps ?? 0);
    const totals = { ...gross, subtotalPiasters: gross.totalPiasters, discountPiasters: disc.discountPiasters, totalPiasters: disc.totalPiasters };
    const payments = input.payments?.length ? input.payments : [{ method: input.paymentMethod === "SPLIT" ? "CASH" : input.paymentMethod, amountPiasters: totals.totalPiasters }];
    if (input.paymentMethod === "SPLIT" && payments.length < 2) throw new Error("الدفع المقسم محتاج دفعتين على الأقل");
    if (input.paymentMethod !== "SPLIT" && (payments.length !== 1 || payments[0].method !== input.paymentMethod))
      throw new Error("طريقة الدفع مش مطابقة للدفعات");
    const split = validateSplit(totals.totalPiasters, payments, input.paymentMethod === "CASH" || payments.some(x=>x.method==="CASH") ? input.paidPiasters : (payments.find(x=>x.method==="CASH")?.amountPiasters ?? 0));
    if (input.paymentMethod === "CASH" && input.paidPiasters < totals.totalPiasters) throw new Error("المستلم أقل من الإجمالي");

    const shift = await t.shift.findFirst({
      where: { branchId: input.branchId, userId: actor.id, status: "OPEN" }, orderBy: { openedAt: "desc" },
    });
    const code = await nextCode(t, "فاتورة", () => t.sale.count());
    const sale = await t.sale.create({
      data: {
        code, branchId: input.branchId, userId: actor.id, shiftId: shift?.id ?? null,
        paymentMethod: payments.length > 1 ? "SPLIT" : payments[0].method,
        subtotalPiasters: totals.subtotalPiasters, discountPiasters: totals.discountPiasters,
        discountBps: input.discountBps ?? 0, discountById: totals.discountPiasters ? actor.id : null,
        totalPiasters: totals.totalPiasters,
        paidPiasters: input.paidPiasters,
        changePiasters: split.changePiasters,
        idempotencyKey: input.idempotencyKey, offline: !!input.offline,
        clientCreatedAt: input.clientCreatedAt ? new Date(input.clientCreatedAt) : null,
      },
    });
    let cost = 0;
    for (const l of totals.lines) {
      const lineCost = await deductFefo(t, {
        branchId: input.branchId, productId: l.productId, qtyMilli: l.qtyMilli,
        kind: "SALE", refType: "Sale", refId: sale.id, actorId: actor.id,
      });
      cost += lineCost;
      await t.saleLine.create({
        data: {
          saleId: sale.id, productId: l.productId, qtyMilli: l.qtyMilli,
          unitPricePiasters: l.unitPricePiasters, lineTotalPiasters: l.lineTotalPiasters,
          lineCostPiasters: lineCost,
        },
      });
    }
    for (const pay of payments) await t.salePayment.create({ data: { saleId: sale.id, method: pay.method, amountPiasters: pay.amountPiasters } });
    const updated = await t.sale.update({ where: { id: sale.id }, data: { costPiasters: cost } });
    await postJournal(t, actor.id, sale.id, splitSaleJournal(totals.subtotalPiasters, totals.discountPiasters, cost, payments));
    await writeAudit(t, {
      actorId: actor.id, action: input.offline ? "sale.sync" : "sale.create", entity: "Sale", entityId: sale.id,
      summary: `${code} إجمالي ${totals.totalPiasters} قرش${input.offline ? " (أوفلاين)" : ""}`,
    });
    return { sale: updated, duplicate: false };
  });
}

/** مزامنة طابور الأوفلاين: كل فاتورة لوحدها، الفاشلة بتفضل في الطابور بسببها. */
export async function syncOfflineSales(client: PrismaClient, actor: Actor, sales: QueuedSale[]) {
  const results: { idempotencyKey: string; ok: boolean; duplicate?: boolean; error?: string }[] = [];
  sales = [...sales].sort((a, b) => String(a.clientCreatedAt).localeCompare(String(b.clientCreatedAt)));
  for (const s of sales) {
    try {
      // فاتورة أوفلاين لازم تكون موقعة بمفتاح جهاز مسجل لنفس المستخدم، وسلسلتها متصلة.
      const dup = await client.sale.findUnique({ where: { idempotencyKey: s.idempotencyKey } });
      if (!dup) {
        if (!s.deviceKeyId || !s.signature) throw new Error("فاتورة أوفلاين من غير توقيع جهاز — اترفضت");
        const key = await client.deviceKey.findFirst({ where: { id: s.deviceKeyId, userId: actor.id, revokedAt: null } });
        if (!key) throw new Error("مفتاح الجهاز مش مسجل للمستخدم ده");
        if (!verifySaleSignature(s, key.publicJwk)) throw new Error("توقيع الفاتورة مش سليم — احتمال عبث بالطابور");
        if ((s.prevHash ?? "GENESIS") !== key.lastQueueHash) throw new Error("سلسلة طابور الأوفلاين مقطوعة — مراجعة بشرية");
        if (s.queueHash !== queueHashOf(s)) throw new Error("بصمة الفاتورة مش سليمة");
        const ct = new Date(s.clientCreatedAt).getTime();
        if (!Number.isFinite(ct) || ct > Date.now() + 3600_000 || ct < Date.now() - 30 * 86400_000)
          throw new Error("وقت فاتورة الأوفلاين مش منطقي — مراجعة بشرية");
        const r = await createSale(client, actor, { ...s, offline: true, discountApproved: false });
        await client.deviceKey.update({ where: { id: key.id }, data: { lastQueueHash: s.queueHash } });
        results.push({ idempotencyKey: s.idempotencyKey, ok: true, duplicate: r.duplicate });
        continue;
      }
      const r = await createSale(client, actor, { ...s, offline: true, discountApproved: false });
      if (s.deviceKeyId && s.queueHash) await client.deviceKey.updateMany({
        where: { id: s.deviceKeyId, userId: actor.id, revokedAt: null }, data: { lastQueueHash: s.queueHash } });
      results.push({ idempotencyKey: s.idempotencyKey, ok: true, duplicate: r.duplicate });
    } catch (e) {
      results.push({ idempotencyKey: s.idempotencyKey, ok: false, error: e instanceof Error ? e.message : "خطأ" });
    }
  }
  return results;
}

/* ================= الإنتاج ================= */
export async function createProductionBatch(client: PrismaClient, actor: Actor, input: {
  recipeId: string; branchId: string; batchCount: number;
  actualQtyMilli: number; wasteReason?: string;
}) {
  guard(actor, "production.create");
  assertBranch(actor, input.branchId);
  if (!Number.isInteger(input.batchCount) || input.batchCount < 1 || input.batchCount > 50) throw new Error("عدد التشغيلات مش منطقي");
  posInt(input.actualQtyMilli, "الناتج الفعلي لازم يكون أكبر من صفر");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const recipe = await t.recipe.findUnique({
      where: { id: input.recipeId },
      include: { product: true, lines: { include: { ingredient: true } } },
    });
    if (!recipe) throw new Error("الوصفة مش موجودة");
    const per = recipeBatchCost({
      lines: recipe.lines.map((l) => ({ qtyMilli: l.qtyMilli, costPiastersPerUnit: l.ingredient.costPiastersPerUnit })),
      labourPiasters: recipe.labourPiasters, packagingPiasters: recipe.packagingPiasters,
      overheadPiasters: recipe.overheadPiasters, yieldQtyMilli: recipe.yieldQtyMilli,
    });
    const expectedQtyMilli = recipe.yieldQtyMilli * input.batchCount;
    if (input.actualQtyMilli > expectedQtyMilli * 2) throw new Error("الناتج الفعلي أكبر من ضعف المتوقع — راجع الرقم");
    const totalCostPiasters = per.total * input.batchCount;
    const result = productionResult({ expectedQtyMilli, actualQtyMilli: input.actualQtyMilli, totalCostPiasters });
    if (result.wasteQtyMilli > 0 && !input.wasteReason?.trim()) throw new Error("اكتب سبب الهالك");

    const code = await nextCode(t, "إنت", () => t.productionBatch.count());
    const batch = await t.productionBatch.create({
      data: {
        code, recipeId: recipe.id, productId: recipe.productId, branchId: input.branchId,
        createdById: actor.id, batchCount: input.batchCount, expectedQtyMilli,
        actualQtyMilli: input.actualQtyMilli, wasteQtyMilli: result.wasteQtyMilli,
        wasteReason: input.wasteReason ?? null,
        ingredientCostPiasters: per.ingredientCost * input.batchCount,
        totalCostPiasters, unitCostPiasters: result.unitCostPiasters, status: "DONE",
      },
    });
    // استهلاك الخامات FEFO من مخزن المصنع — والتكلفة الفعلية من التشغيلات نفسها
    let actualIngredientCost = 0;
    for (const l of recipe.lines) {
      actualIngredientCost += await deductFefo(t, {
        branchId: input.branchId, ingredientId: l.ingredientId,
        qtyMilli: l.qtyMilli * input.batchCount, kind: "PRODUCTION_CONSUME",
        refType: "ProductionBatch", refId: batch.id, actorId: actor.id,
      });
    }
    const actualTotalCost = actualIngredientCost + (recipe.labourPiasters + recipe.packagingPiasters + recipe.overheadPiasters) * input.batchCount;
    const actualUnitCost = Math.round((actualTotalCost * 1000) / input.actualQtyMilli);
    await t.productionBatch.update({ where: { id: batch.id }, data: {
      ingredientCostPiasters: actualIngredientCost, totalCostPiasters: actualTotalCost, unitCostPiasters: actualUnitCost,
    } });
    // دخول المنتج النهائي بتشغيلة صلاحيتها من عمر الصنف
    const expiresAt = new Date(Date.now() + recipe.product.shelfLifeDays * 86400_000);
    const inv = await t.inventoryBatch.create({
      data: {
        branchId: input.branchId, productId: recipe.productId, productionBatchId: batch.id,
        qtyMilli: input.actualQtyMilli, unitCostPiasters: actualUnitCost, expiresAt,
      },
    });
    await t.stockMovement.create({
      data: {
        branchId: input.branchId, inventoryBatchId: inv.id, productId: recipe.productId,
        kind: "PRODUCTION_IN", qtyMilli: input.actualQtyMilli,
        refType: "ProductionBatch", refId: batch.id, actorId: actor.id,
      },
    });
    await postJournal(t, actor.id, batch.id, productionJournal(actualIngredientCost, actualTotalCost - actualIngredientCost));
    await writeAudit(t, {
      actorId: actor.id, action: "production.create", entity: "ProductionBatch", entityId: batch.id,
      summary: `${code} ${recipe.product.name} فعلي ${input.actualQtyMilli} هالك ${result.wasteQtyMilli}`,
    });
    return batch;
  });
}

/* ================= التحويلات ================= */
export async function createTransfer(client: PrismaClient, actor: Actor, input: {
  fromBranchId: string; toBranchId: string; note?: string;
  lines: { productId: string; qtyMilli: number }[];
}) {
  guard(actor, "transfer.create");
  assertBranch(actor, input.fromBranchId);
  if (!Array.isArray(input.lines) || input.lines.length > 100) throw new Error("التحويل كبير زيادة");
  for (const l of input.lines ?? []) posInt(l.qtyMilli, "كمية مش سليمة");
  if (input.fromBranchId === input.toBranchId) throw new Error("التحويل لنفس الفرع ملوش معنى");
  if (!input.lines.length) throw new Error("التحويل فاضي");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const code = await nextCode(t, "تح", () => t.transfer.count());
    const transfer = await t.transfer.create({
      data: { code, fromBranchId: input.fromBranchId, toBranchId: input.toBranchId, note: input.note ?? null, createdById: actor.id },
    });
    for (const l of input.lines) {
      await t.transferLine.create({ data: { transferId: transfer.id, productId: l.productId, qtyMilli: l.qtyMilli } });
    }
    await writeAudit(t, { actorId: actor.id, action: "transfer.create", entity: "Transfer", entityId: transfer.id, summary: `${code} مستني اعتماد` });
    return transfer;
  });
}

export async function approveTransfer(client: PrismaClient, actor: Actor, transferId: string) {
  guard(actor, "transfer.approve");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const transfer = await t.transfer.findUnique({ where: { id: transferId }, include: { lines: true } });
    if (!transfer || transfer.status !== "PENDING") throw new Error("التحويل مش مستني اعتماد");
    assertBranch(actor, transfer.fromBranchId);
    if (transfer.createdById === actor.id && actor.role !== "OWNER") throw new Error("اللي عمل التحويل ما يعتمدوش بنفسه");
    for (const l of transfer.lines) {
      // الخصم FEFO من المصدر، والتكلفة وأقرب صلاحية بيتنقلوا مع البضاعة
      const batches = await t.inventoryBatch.findMany({
        where: { branchId: transfer.fromBranchId, productId: l.productId, qtyMilli: { gt: 0 } },
        orderBy: [{ expiresAt: "asc" }, { createdAt: "asc" }],
      });
      const cost = await deductFefo(t, {
        branchId: transfer.fromBranchId, productId: l.productId, qtyMilli: l.qtyMilli,
        kind: "TRANSFER_OUT", refType: "Transfer", refId: transfer.id, actorId: actor.id,
      });
      await t.transferLine.update({
        where: { id: l.id },
        data: {
          unitCostPiasters: l.qtyMilli > 0 ? Math.round((cost * 1000) / l.qtyMilli) : 0,
          expiresAt: batches[0]?.expiresAt ?? null,
        },
      });
    }
    const updated = await t.transfer.update({ where: { id: transferId }, data: { status: "IN_TRANSIT", sentAt: new Date() } });
    await writeAudit(t, { actorId: actor.id, action: "transfer.approve", entity: "Transfer", entityId: transferId, summary: `${transfer.code} اتعتمد واتحرّك` });
    return updated;
  });
}

export async function receiveTransfer(client: PrismaClient, actor: Actor, transferId: string,
  received?: { lineId: string; receivedQtyMilli: number }[]) {
  guard(actor, "transfer.receive");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const transfer = await t.transfer.findUnique({ where: { id: transferId }, include: { lines: true } });
    if (!transfer || transfer.status !== "IN_TRANSIT") throw new Error("التحويل مش في الطريق");
    assertBranch(actor, transfer.toBranchId);
    let diff = false;
    for (const l of transfer.lines) {
      const got = received?.find((r) => r.lineId === l.id)?.receivedQtyMilli ?? l.qtyMilli;
      if (!Number.isInteger(got) || got < 0 || got > l.qtyMilli) throw new Error("كمية الاستلام مش سليمة");
      if (got !== l.qtyMilli) diff = true;
      await t.transferLine.update({ where: { id: l.id }, data: { receivedQtyMilli: got } });
      if (got > 0) {
        const inv = await t.inventoryBatch.create({
          data: {
            branchId: transfer.toBranchId, productId: l.productId, qtyMilli: got,
            unitCostPiasters: l.unitCostPiasters, expiresAt: l.expiresAt,
          },
        });
        await t.stockMovement.create({
          data: {
            branchId: transfer.toBranchId, inventoryBatchId: inv.id, productId: l.productId,
            kind: "TRANSFER_IN", qtyMilli: got, refType: "Transfer", refId: transfer.id, actorId: actor.id,
          },
        });
      }
    }
    const updated = await t.transfer.update({
      where: { id: transferId },
      data: { status: diff ? "RECEIVED_DIFF" : "RECEIVED", receivedAt: new Date() },
    });
    await writeAudit(t, {
      actorId: actor.id, action: "transfer.receive", entity: "Transfer", entityId: transferId,
      summary: `${transfer.code} اتستلم${diff ? " بفرق" : " مطابق"}`,
    });
    return updated;
  });
}

/* ================= طلبات التورت ================= */
export async function createCakeOrder(client: PrismaClient, actor: Actor, input: {
  customerName: string; customerPhone: string; description: string; inscription?: string;
  branchId: string; pickupAt: Date; totalPiasters: number; depositPiasters: number;
}) {
  guard(actor, "cake.create");
  assertBranch(actor, input.branchId);
  if (!input.customerName?.trim() || input.customerName.length > 80) throw new Error("اسم الزبون مش سليم");
  if (!/^[+0-9٠-٩\s-]{4,20}$/.test(input.customerPhone ?? "")) throw new Error("رقم التليفون مش سليم");
  if ((input.description?.length ?? 0) > 500 || (input.inscription?.length ?? 0) > 200) throw new Error("الوصف طويل زيادة");
  posInt(input.totalPiasters, "الإجمالي لازم يكون أكبر من صفر");
  nonNegInt(input.depositPiasters, "العربون مش سليم");
  if (input.depositPiasters > input.totalPiasters) throw new Error("العربون أكبر من الإجمالي");
  if (!(input.pickupAt instanceof Date) || Number.isNaN(input.pickupAt.getTime())) throw new Error("معاد الاستلام مش سليم");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const code = await nextCode(t, "طلب", () => t.cakeOrder.count());
    const order = await t.cakeOrder.create({ data: { code, ...input, inscription: input.inscription ?? null, createdById: actor.id } });
    if (input.depositPiasters>0) await postJournal(t, actor.id, order.id, depositJournal(input.depositPiasters));
    await writeAudit(t, {
      actorId: actor.id, action: "cake.create", entity: "CakeOrder", entityId: order.id,
      summary: `${code} إجمالي ${input.totalPiasters} عربون ${input.depositPiasters} قرش (التزام)`,
    });
    return order;
  });
}

const CAKE_NEXT: Record<string, string> = { NEW: "PREP", PREP: "READY", READY: "DELIVERED" };
export async function advanceCakeOrder(client: PrismaClient, actor: Actor, orderId: string) {
  guard(actor, "cake.advance");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const order = await t.cakeOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new Error("الطلب مش موجود");
    assertBranch(actor, order.branchId);
    const next = CAKE_NEXT[order.status];
    if (!next) throw new Error("الطلب في حالة ما بتتقدمش");
    if (next === "DELIVERED") throw new Error("التسليم بيتم بقبض الباقي");
    const updated = await t.cakeOrder.update({ where: { id: orderId }, data: { status: next } });
    await writeAudit(t, { actorId: actor.id, action: "cake.advance", entity: "CakeOrder", entityId: orderId, summary: `${order.code} بقى ${next}` });
    return updated;
  });
}

export async function collectCakeBalance(client: PrismaClient, actor: Actor, orderId: string, amountPiasters?: number) {
  guard(actor, "cake.collect");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const order = await t.cakeOrder.findUnique({ where: { id: orderId } });
    if (!order || order.status !== "READY") throw new Error("الطلب لازم يكون جاهز قبل التسليم وقبض الباقي");
    assertBranch(actor, order.branchId);
    const { balancePiasters } = cakeMoney(order);
    const amount = amountPiasters ?? balancePiasters;
    nonNegInt(amount, "المبلغ مش سليم");
    if (amount < balancePiasters) throw new Error("الباقي لسه ما اتقبضش كله");
    const updated = await t.cakeOrder.update({
      where: { id: orderId },
      data: { status: "DELIVERED", collectedPiasters: order.collectedPiasters + balancePiasters, deliveredAt: new Date() },
    });
    await postJournal(t, actor.id, order.id, cakeDeliveryJournal(order.depositPiasters, balancePiasters));
    await writeAudit(t, {
      actorId: actor.id, action: "cake.deliver", entity: "CakeOrder", entityId: orderId,
      summary: `${order.code} اتسلّم واتقبض باقي ${balancePiasters} قرش — العربون بقى إيراد`,
    });
    return updated;
  });
}

/* ================= الورديات ================= */
export async function openShift(client: PrismaClient, actor: Actor, input: { branchId: string; openingCashPiasters: number }) {
  guard(actor, "shift.open");
  assertBranch(actor, input.branchId);
  nonNegInt(input.openingCashPiasters, "العهدة مش سليمة");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const open = await t.shift.findFirst({ where: { branchId: input.branchId, userId: actor.id, status: "OPEN" } });
    if (open) throw new Error("عندك وردية مفتوحة أصلًا في الفرع ده");
    const shift = await t.shift.create({ data: { branchId: input.branchId, userId: actor.id, openingCashPiasters: input.openingCashPiasters } });
    await writeAudit(t, { actorId: actor.id, action: "shift.open", entity: "Shift", entityId: shift.id, summary: `وردية اتفتحت بعهدة ${input.openingCashPiasters} قرش` });
    return shift;
  });
}

export async function closeShift(client: PrismaClient, actor: Actor, input: { shiftId: string; countedCashPiasters: number }) {
  guard(actor, "shift.close");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const shift = await t.shift.findUnique({ where: { id: input.shiftId } });
    if (!shift || shift.status !== "OPEN") throw new Error("الوردية مش مفتوحة");
    if (shift.userId !== actor.id && actor.role !== "OWNER" && actor.role !== "ADMIN") throw new Error("دي وردية حد تاني");
    assertBranch(actor, shift.branchId);
    nonNegInt(input.countedCashPiasters, "العدّ مش سليم");
    const cashPay = await t.salePayment.aggregate({ where: { method: "CASH", sale: { shiftId: shift.id } }, _sum: { amountPiasters: true } });
    const legacy = await t.sale.aggregate({ where: { shiftId: shift.id, paymentMethod: "CASH", payments: { none: {} } }, _sum: { totalPiasters: true } });
    const cashRefunds = await t.saleReturn.aggregate({ where: { shiftId: shift.id, refundMethod: "CASH" }, _sum: { totalPiasters: true } });
    const cash = { _sum: { totalPiasters: (cashPay._sum.amountPiasters ?? 0) + (legacy._sum.totalPiasters ?? 0) - (cashRefunds._sum.totalPiasters ?? 0) } };
    const now = new Date();
    const deposits = await t.cakeOrder.aggregate({ where: { branchId: shift.branchId, createdAt: { gte: shift.openedAt, lte: now } }, _sum: { depositPiasters: true } });
    const balances = await t.cakeOrder.aggregate({ where: { branchId: shift.branchId, deliveredAt: { gte: shift.openedAt, lte: now } }, _sum: { collectedPiasters: true } });
    const expenses = await t.expense.aggregate({ where: { branchId: shift.branchId, createdAt: { gte: shift.openedAt, lte: now } }, _sum: { amountPiasters: true } });
    const cakeCash = (deposits._sum.depositPiasters ?? 0) + (balances._sum.collectedPiasters ?? 0) - (expenses._sum.amountPiasters ?? 0);
    const { expectedCashPiasters, variancePiasters } = shiftVariance({
      openingCashPiasters: shift.openingCashPiasters,
      cashSalesPiasters: cash._sum.totalPiasters ?? 0,
      cashCollectedPiasters: cakeCash,
      countedCashPiasters: input.countedCashPiasters,
    });
    const updated = await t.shift.update({
      where: { id: shift.id },
      data: {
        status: "CLOSED", closedAt: new Date(), expectedCashPiasters,
        countedCashPiasters: input.countedCashPiasters, variancePiasters,
      },
    });
    await writeAudit(t, {
      actorId: actor.id, action: "shift.close", entity: "Shift", entityId: shift.id,
      summary: `وردية اتقفلت: متوقع ${expectedCashPiasters} معدود ${input.countedCashPiasters} فرق ${variancePiasters} قرش`,
    });
    return updated;
  });
}

/* ================= مخزون: هالك وتسوية ================= */
export async function wasteInventory(client: PrismaClient, actor: Actor, input: {
  branchId: string; productId: string; qtyMilli: number; reason: string;
}) {
  guard(actor, "inventory.waste");
  assertBranch(actor, input.branchId); posInt(input.qtyMilli, "كمية مش سليمة");
  if (!input.reason.trim()) throw new Error("اكتب سبب الهالك");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const cost = await deductFefo(t, {
      branchId: input.branchId, productId: input.productId, qtyMilli: input.qtyMilli,
      kind: "WASTE", allowExpired: true, refType: "Waste", refId: input.productId, actorId: actor.id, reason: input.reason,
    });
    await writeAudit(t, {
      actorId: actor.id, action: "inventory.waste", entity: "Product", entityId: input.productId,
      summary: `هالك ${input.qtyMilli} سبب: ${input.reason} تكلفة ${cost} قرش`,
    });
    await postJournal(t, actor.id, input.productId, wasteJournal(cost));
    return { costPiasters: cost };
  });
}

export async function adjustInventory(client: PrismaClient, actor: Actor, input: {
  branchId: string; productId: string; deltaQtyMilli: number; reason: string;
}) {
  guard(actor, "inventory.adjust");
  assertBranch(actor, input.branchId);
  if (!Number.isInteger(input.deltaQtyMilli) || Math.abs(input.deltaQtyMilli) > 10_000_000) throw new Error("التسوية مش سليمة");
  if (!input.reason.trim()) throw new Error("اكتب سبب التسوية");
  if (input.deltaQtyMilli === 0) throw new Error("التسوية بصفر ملّهاش معنى");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    if (input.deltaQtyMilli < 0) {
      const adjCost = await deductFefo(t, {
        branchId: input.branchId, productId: input.productId, qtyMilli: -input.deltaQtyMilli,
        kind: "ADJUST", allowExpired: true, refType: "Adjust", refId: input.productId, actorId: actor.id, reason: input.reason,
      });
      await postJournal(t, actor.id, input.productId, adjustJournal(-adjCost));
    } else {
      const product = await t.product.findUnique({ where: { id: input.productId } });
      if (!product) throw new Error("الصنف مش موجود");
      const inv = await t.inventoryBatch.create({
        data: {
          branchId: input.branchId, productId: input.productId, qtyMilli: input.deltaQtyMilli,
          unitCostPiasters: await (async () => {
            const bs = await t.inventoryBatch.findMany({ where: { branchId: input.branchId, productId: input.productId, qtyMilli: { gt: 0 } } });
            const q = bs.reduce((a, b) => a + b.qtyMilli, 0);
            return q > 0 ? Math.round(bs.reduce((a, b) => a + b.qtyMilli * b.unitCostPiasters, 0) / q) : 0;
          })(), expiresAt: new Date(Date.now() + product.shelfLifeDays * 86400_000),
        },
      });
      await t.stockMovement.create({
        data: {
          branchId: input.branchId, inventoryBatchId: inv.id, productId: input.productId,
          kind: "ADJUST", qtyMilli: input.deltaQtyMilli, refType: "Adjust",
          refId: input.productId, reason: input.reason, actorId: actor.id,
        },
      });
    }
    await writeAudit(t, {
      actorId: actor.id, action: "inventory.adjust", entity: "Product", entityId: input.productId,
      summary: `تسوية ${input.deltaQtyMilli} سبب: ${input.reason}`,
    });
    return { ok: true };
  });
}

/* ================= مصروفات ومشتريات ================= */
export async function createExpense(client: PrismaClient, actor: Actor, input: {
  branchId?: string; category: string; amountPiasters: number; note?: string;
}) {
  guard(actor, "expense.create");
  assertBranch(actor, input.branchId);
  if (!input.category?.trim() || input.category.length > 80) throw new Error("بند المصروف مش سليم");
  posInt(input.amountPiasters, "المبلغ لازم يكون أكبر من صفر");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const expense = await t.expense.create({
      data: { branchId: input.branchId ?? null, category: input.category, amountPiasters: input.amountPiasters, note: input.note ?? null, createdById: actor.id },
    });
    await postJournal(t, actor.id, expense.id, expenseJournal(input.amountPiasters, input.category));
    await writeAudit(t, { actorId: actor.id, action: "expense.create", entity: "Expense", entityId: expense.id, summary: `${input.category} ${input.amountPiasters} قرش` });
    return expense;
  });
}

export async function createPurchase(client: PrismaClient, actor: Actor, input: {
  supplierId: string; branchId: string;
  lines: { ingredientId: string; qtyMilli: number; unitCostPiasters: number }[];
}) {
  guard(actor, "purchase.create");
  assertBranch(actor, input.branchId);
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 100) throw new Error("أمر الشراء فاضي أو كبير زيادة");
  for (const l of input.lines) { posInt(l.qtyMilli, "كمية مش سليمة"); posInt(l.unitCostPiasters, "سعر مش سليم"); }
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const code = await nextCode(t, "شراء", () => t.purchase.count());
    const total = input.lines.reduce((a, l) => a + lineCostPiasters(l.qtyMilli, l.unitCostPiasters), 0);
    const purchase = await t.purchase.create({
      data: { code, supplierId: input.supplierId, totalPiasters: total, createdById: actor.id },
    });
    for (const l of input.lines) {
      await t.purchaseLine.create({
        data: { purchaseId: purchase.id, ...l, lineTotalPiasters: lineCostPiasters(l.qtyMilli, l.unitCostPiasters) },
      });
      const inv = await t.inventoryBatch.create({
        data: { branchId: input.branchId, ingredientId: l.ingredientId, qtyMilli: l.qtyMilli, unitCostPiasters: l.unitCostPiasters },
      });
      await t.stockMovement.create({
        data: {
          branchId: input.branchId, inventoryBatchId: inv.id, ingredientId: l.ingredientId,
          kind: "PURCHASE_IN", qtyMilli: l.qtyMilli, refType: "Purchase", refId: purchase.id, actorId: actor.id,
        },
      });
      // سعر الخامة الحالي بيتحدث لآخر شراء — تكلفة الوصفات بتتحرك مع السوق
      await t.ingredient.update({ where: { id: l.ingredientId }, data: { costPiastersPerUnit: l.unitCostPiasters } });
    }
    await postJournal(t, actor.id, purchase.id, purchaseJournal(total));
    await writeAudit(t, { actorId: actor.id, action: "purchase.create", entity: "Purchase", entityId: purchase.id, summary: `${code} إجمالي ${total} قرش` });
    return purchase;
  });
}

/* ================= مرتجع / تعليق فواتير ================= */
export async function createSaleReturn(client: PrismaClient, actor: Actor, input: {
  saleId: string; reason: string; refundMethod?: string; idempotencyKey: string;
  lines: { saleLineId: string; qtyMilli: number }[];
}) {
  guard(actor, "sale.return");
  if (!input.reason?.trim()) throw new Error("اكتب سبب المرتجع");
  if (!input.lines?.length) throw new Error("اختار صنف للمرتجع");
  const existing = await client.saleReturn.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (existing) return { saleReturn: existing, duplicate: true };
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const sale = await t.sale.findUnique({ where: { id: input.saleId }, include: { lines: true, payments: true } });
    if (!sale) throw new Error("الفاتورة مش موجودة");
    assertBranch(actor, sale.branchId);
    const refundMethod = input.refundMethod ?? (sale.payments[0]?.method ?? sale.paymentMethod);
    if (!["CASH","CARD","WALLET"].includes(refundMethod)) throw new Error("طريقة الرد مش معروفة");
    const shift = await t.shift.findFirst({ where: { branchId: sale.branchId, userId: actor.id, status: "OPEN" }, orderBy: { openedAt: "desc" } });
    const code = await nextCode(t, "مرتجع", () => t.saleReturn.count());
    const ret = await t.saleReturn.create({ data: { code, saleId: sale.id, branchId: sale.branchId, shiftId: shift?.id ?? null,
      refundMethod, totalPiasters: 0, reason: input.reason.trim().slice(0,200), idempotencyKey: input.idempotencyKey, createdById: actor.id } });
    let total = 0, costTotal = 0, restockedCost = 0;
    const aggregated = new Map<string, number>();
    for (const r of input.lines) { posInt(r.qtyMilli, "كمية مرتجع مش سليمة"); aggregated.set(r.saleLineId, (aggregated.get(r.saleLineId) ?? 0) + r.qtyMilli); }
    for (const req of [...aggregated].map(([saleLineId, qtyMilli]) => ({ saleLineId, qtyMilli }))) {
      posInt(req.qtyMilli, "كمية مرتجع مش سليمة");
      const line = sale.lines.find((l:any)=>l.id===req.saleLineId);
      if (!line) throw new Error("بند مش في الفاتورة دي");
      if (line.returnedQtyMilli + req.qtyMilli > line.qtyMilli) throw new Error("المرتجع أكبر من اللي اتباع");
      const amount = returnAmount(line.lineTotalPiasters, req.qtyMilli, line.qtyMilli, sale.subtotalPiasters || sale.totalPiasters + sale.discountPiasters, sale.discountPiasters);
      const cost = Math.round(line.lineCostPiasters * req.qtyMilli / line.qtyMilli);
      // رجوع للمخزون على نفس تشغيلات البيع لو لسه صالحة؛ المنتهي ما يرجعش للبيع
      let left = req.qtyMilli, restockedQty = 0, restockedLineCost = 0;
      const moves = await t.stockMovement.findMany({ where: { refType: "Sale", refId: sale.id, productId: line.productId, kind: "SALE" }, orderBy: { createdAt: "asc" } });
      for (const m of moves) {
        if (left <= 0 || !m.inventoryBatchId) continue;
        const batch = await t.inventoryBatch.findUnique({ where: { id: m.inventoryBatchId } });
        if (!batch || (batch.expiresAt && batch.expiresAt < new Date())) continue;
        const take = Math.min(left, -m.qtyMilli);
        await t.inventoryBatch.update({ where: { id: batch.id }, data: { qtyMilli: { increment: take } } });
        await t.stockMovement.create({ data: { branchId: sale.branchId, inventoryBatchId: batch.id, productId: line.productId,
          kind: "RETURN_IN", qtyMilli: take, refType: "SaleReturn", refId: ret.id, reason: input.reason, actorId: actor.id } });
        left -= take; restockedQty += take;
        restockedLineCost += Math.round(cost * take / req.qtyMilli);
      }
      await t.saleLine.update({ where: { id: line.id }, data: { returnedQtyMilli: { increment: req.qtyMilli } } });
      await t.saleReturnLine.create({ data: { returnId: ret.id, saleLineId: line.id, productId: line.productId,
        qtyMilli: req.qtyMilli, amountPiasters: amount, costPiasters: cost, restockedQtyMilli: restockedQty } });
      total += amount; costTotal += cost; restockedCost += restockedLineCost;
    }
    const paidByMethod = sale.payments.filter((x:any)=>x.method===refundMethod).reduce((a:number,x:any)=>a+x.amountPiasters,0)
      || (sale.paymentMethod===refundMethod ? sale.totalPiasters : 0);
    const priorRefunds = await t.saleReturn.aggregate({ where: { saleId: sale.id, refundMethod, id: { not: ret.id } }, _sum: { totalPiasters: true } });
    if ((priorRefunds._sum.totalPiasters ?? 0) + total > paidByMethod)
      throw new Error("الرد بالطريقة دي أكبر من اللي اتدفع بيها أصلًا");
    const updated = await t.saleReturn.update({ where: { id: ret.id }, data: { totalPiasters: total, costPiasters: costTotal, restockedCostPiasters: restockedCost } });
    await postJournal(t, actor.id, ret.id, returnJournal(total, restockedCost, costTotal, refundMethod));
    await writeAudit(t, { actorId: actor.id, action: "sale.return", entity: "SaleReturn", entityId: ret.id,
      summary: `${code} من ${sale.code} رد ${total} قرش — ${input.reason}` });
    return { saleReturn: updated, duplicate: false };
  });
}
export async function holdInvoice(client: PrismaClient, actor: Actor, input: { branchId: string; label?: string; cart: Record<string, number>; discountBps?: number }) {
  guard(actor, "invoice.hold"); assertBranch(actor, input.branchId);
  assertDiscountAllowed(actor.role, input.discountBps ?? 0, false);
  const entries = Object.entries(input.cart ?? {}).filter(([,q])=>Number.isInteger(q)&&q>0);
  if (!entries.length || entries.length > 100) throw new Error("مفيش فاتورة تتعّلق");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const found = await t.product.count({ where: { id: { in: entries.map(([id]) => id) }, active: true } });
    if (found !== entries.length) throw new Error("في صنف مش موجود في المعلقة");
    const code = await nextCode(t, "معلقة", () => t.heldInvoice.count());
    const held = await t.heldInvoice.create({ data: { code, branchId: input.branchId, userId: actor.id,
      label: (input.label?.trim() || code).slice(0,60), cartJson: JSON.stringify(Object.fromEntries(entries)), discountBps: input.discountBps ?? 0 } });
    await writeAudit(t, { actorId: actor.id, action: "invoice.hold", entity: "HeldInvoice", entityId: held.id, summary: `${code} اتعلّقت (${entries.length} صنف)` });
    return held;
  });
}
export async function recallInvoice(client: PrismaClient, actor: Actor, id: string) {
  guard(actor, "invoice.hold");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const held = await t.heldInvoice.findUnique({ where: { id } });
    if (!held || held.status !== "HELD") throw new Error("الفاتورة المعلقة مش موجودة");
    assertBranch(actor, held.branchId);
    if (held.userId !== actor.id && actor.role !== "OWNER" && actor.role !== "ADMIN") throw new Error("دي فاتورة معلقة بتاعة كاشير تاني");
    const updated = await t.heldInvoice.update({ where: { id }, data: { status: "RECALLED", recalledAt: new Date() } });
    await writeAudit(t, { actorId: actor.id, action: "invoice.recall", entity: "HeldInvoice", entityId: id, summary: `${held.code} اتستدعيت` });
    return { ...updated, cart: JSON.parse(held.cartJson) as Record<string, number> };
  });
}
export async function cancelHeldInvoice(client: PrismaClient, actor: Actor, id: string) {
  guard(actor, "invoice.hold");
  const held = await client.heldInvoice.findUnique({ where: { id } });
  if (!held || held.status !== "HELD") throw new Error("الفاتورة المعلقة مش موجودة");
  assertBranch(actor, held.branchId);
  if (held.userId !== actor.id && actor.role !== "OWNER" && actor.role !== "ADMIN") throw new Error("دي فاتورة معلقة بتاعة كاشير تاني");
  return client.heldInvoice.update({ where: { id }, data: { status: "CANCELLED" } });
}
