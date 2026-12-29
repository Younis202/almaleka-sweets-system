import type { PrismaClient } from "@/generated/prisma/client";
import {
  allocateFefo, assertCan, cakeMoney, lineCostPiasters, productionResult,
  recipeBatchCost, saleTotals, shiftVariance, discountFor, assertDiscountAllowed, validateSplit, returnAmount, type Permission, type QueuedSale,
} from "@/lib/domain/core";
import { serializeLedger, writeAudit, type Tx } from "./audit";
import { queueHashOf, verifySaleSignature } from "./offline";
import { saleJournal, splitSaleJournal, returnJournal, depositJournal, cakeDeliveryJournal, cakeCancelJournal, supplierPaymentJournal, productionJournal, adjustJournal, wasteJournal, purchaseJournal, expenseJournal, payrollPaymentJournal, deliveryDispatchJournal, deliveryDeliveredJournal, loyaltyEarnJournal, loyaltyRedeemJournal, balanced, type JournalEntry } from "@/lib/domain/accounting";
import {
  ATTENDANCE_STATUSES, DELIVERY_NEXT, advanceClearFor, buildEtaPayload, cairoDateKey,
  cairoPeriodKey, etaPayloadHash, payrollNet, pointsForSpend, pointsValuePiasters,
  scheduledDaysInMonth, validateEtaDocument, type EtaConfig, type EtaDocumentInput,
} from "@/lib/domain/growth";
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
  await serializeLedger(tx); // Postgres: كود count+1 ما يتصادمش بين فرعين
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
      if (snap !== undefined) { posInt(snap, "سعر أوفلاين مش سليم");
        const catalog = priceOf.get(l.productId)!;
        if (snap < catalog * 0.75 || snap > catalog * 1.25)
          throw new Error("سعر أوفلاين بعيد عن سعر الكتالوج — مراجعة بشرية قبل المزامنة");
        priceOf.set(l.productId, snap); }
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
      summary: `${code} إجمالي ${totals.totalPiasters / 100} ج${input.offline ? " (أوفلاين)" : ""}`,
    });
    return { sale: updated, duplicate: false };
  });
}

/** مزامنة طابور الأوفلاين + dead-letter:
 *  فاتورة مسمومة ما تقفلش السلسلة ولا تلف في الجهاز للأبد — بتتسجل
 *  SyncDeadLetter لمراجعة بشرية (إعادة/استبعاد من الإعدادات)، والجهاز
 *  بيشيلها من طابوره. السلسلة بتتقدم بس لو التوقيع والبصمة سليمين
 *  (فاتورة حقيقية من الجهاز حتى لو شغلها اترفض). */
export interface SyncResult { idempotencyKey: string; ok: boolean; duplicate?: boolean; deadLetter?: boolean; error?: string }

async function recordDeadLetter(client: PrismaClient, actor: Actor, s: QueuedSale, error: string) {
  const payloadJson = JSON.stringify(s).slice(0, 100_000);
  await client.syncDeadLetter.upsert({
    where: { idempotencyKey: s.idempotencyKey },
    create: { idempotencyKey: s.idempotencyKey, userId: actor.id, branchId: s.branchId ?? null,
      deviceKeyId: s.deviceKeyId ?? null, queueHash: s.queueHash ?? null, payloadJson, error },
    update: { error, payloadJson, attempts: { increment: 1 }, lastSeenAt: new Date(),
      status: "OPEN", resolvedById: null, resolvedAt: null },
  }).catch(() => undefined);
}

export async function syncOfflineSales(client: PrismaClient, actor: Actor, sales: QueuedSale[]): Promise<SyncResult[]> {
  const results: SyncResult[] = [];
  sales = [...sales].sort((a, b) => String(a.clientCreatedAt).localeCompare(String(b.clientCreatedAt)));
  for (const s of sales) {
    let authenticKey: { id: string; lastQueueHash: string } | null = null;
    try {
      if (!s.idempotencyKey || s.idempotencyKey.length > 128) throw new Error("مفتاح الفاتورة ناقص");
      const dup = await client.sale.findUnique({ where: { idempotencyKey: s.idempotencyKey } });
      if (!s.deviceKeyId || !s.signature) throw new Error("فاتورة أوفلاين من غير توقيع جهاز — اترفضت");
      const key = await client.deviceKey.findFirst({ where: { id: s.deviceKeyId, userId: actor.id, revokedAt: null } });
      if (!key) throw new Error("مفتاح الجهاز مش مسجل للمستخدم ده");
      if (!verifySaleSignature(s, key.publicJwk)) throw new Error("توقيع الفاتورة مش سليم — احتمال عبث بالطابور");
      if (s.queueHash !== queueHashOf(s)) throw new Error("بصمة الفاتورة مش سليمة");
      authenticKey = key; // من هنا الفاتورة حقيقية من الجهاز؛ أي رفض شغل بعد كده dead-letter والسلسلة تتقدم
      const chainOk = (s.prevHash ?? "GENESIS") === key.lastQueueHash || s.queueHash === key.lastQueueHash;
      if (!chainOk) throw new Error("سلسلة طابور الأوفلاين مقطوعة — مراجعة بشرية");
      const ct = new Date(s.clientCreatedAt).getTime();
      if (!dup && (!Number.isFinite(ct) || ct > Date.now() + 3600_000 || ct < Date.now() - 30 * 86400_000))
        throw new Error("وقت فاتورة الأوفلاين مش منطقي — مراجعة بشرية");
      const r = await createSale(client, actor, { ...s, offline: true, discountApproved: false });
      await client.deviceKey.update({ where: { id: key.id }, data: { lastQueueHash: s.queueHash } });
      await client.syncDeadLetter.updateMany({ where: { idempotencyKey: s.idempotencyKey, status: "OPEN" },
        data: { status: "RESOLVED", resolvedAt: new Date(), resolutionNote: "اتزامنت" } }).catch(() => undefined);
      results.push({ idempotencyKey: s.idempotencyKey, ok: true, duplicate: r.duplicate });
    } catch (e) {
      const error = e instanceof Error ? e.message : "خطأ";
      const alreadySold = await client.sale.findUnique({ where: { idempotencyKey: s.idempotencyKey } }).catch(() => null);
      if (alreadySold) { // مكررة بتوقيع بايظ: الفاتورة موجودة أصلًا، مفيش dead-letter
        results.push({ idempotencyKey: s.idempotencyKey, ok: false, error });
        continue;
      }
      await recordDeadLetter(client, actor, s, error);
      // فاتورة حقيقية اترفض شغلها: قدّم السلسلة عشان اللي بعدها يعدّي.
      if (authenticKey && s.queueHash)
        await client.deviceKey.update({ where: { id: authenticKey.id }, data: { lastQueueHash: s.queueHash } }).catch(() => undefined);
      results.push({ idempotencyKey: s.idempotencyKey, ok: false, deadLetter: true, error });
    }
  }
  return results;
}

/** مراجعة بشرية: إعادة محاولة dead-letter باسم صاحبها الأصلي (مدير/مالك بس).
 *  بتتجاوز فحص السلسلة لأن الإنسان قرر، لكن التوقيع يتحقق لو موجود. */
export async function retryDeadLetter(client: PrismaClient, actor: Actor, id: string) {
  if (actor.role !== "OWNER" && actor.role !== "ADMIN") throw new Error("مراجعة الفواتير المرفوضة للإدارة بس");
  const dl = await client.syncDeadLetter.findUnique({ where: { id } });
  if (!dl || dl.status !== "OPEN") throw new Error("الفاتورة دي مش مستنية مراجعة");
  const owner = await client.user.findUnique({ where: { id: dl.userId } });
  if (!owner || !owner.active) throw new Error("صاحب الفاتورة مش نشط");
  const s = JSON.parse(dl.payloadJson) as QueuedSale;
  if (s.signature && s.deviceKeyId) {
    const key = await client.deviceKey.findFirst({ where: { id: s.deviceKeyId, userId: dl.userId } });
    if (!key || !verifySaleSignature(s, key.publicJwk)) throw new Error("توقيع الفاتورة مش سليم — ما ينفعش تتعاد، استبعدها");
  }
  try {
    const r = await createSale(client, { id: owner.id, role: owner.role, branchId: owner.branchId },
      { ...s, offline: true, discountApproved: false });
    await client.$transaction(async (tx) => {
      const t = tx as unknown as Tx;
      await t.syncDeadLetter.update({ where: { id }, data: { status: "RESOLVED", resolvedById: actor.id, resolvedAt: new Date(), resolutionNote: "اتعادت واتسجلت" } });
      await writeAudit(t, { actorId: actor.id, action: "sync.deadletter.retry", entity: "Sale", entityId: r.sale.id,
        summary: `فاتورة أوفلاين مرفوضة اتعادت واتسجلت ${r.sale.code}` });
    });
    return r;
  } catch (e) {
    await client.syncDeadLetter.update({ where: { id },
      data: { attempts: { increment: 1 }, lastSeenAt: new Date(), error: e instanceof Error ? e.message : "خطأ" } }).catch(() => undefined);
    throw e;
  }
}

export async function discardDeadLetter(client: PrismaClient, actor: Actor, id: string, note?: string) {
  if (actor.role !== "OWNER" && actor.role !== "ADMIN") throw new Error("مراجعة الفواتير المرفوضة للإدارة بس");
  const dl = await client.syncDeadLetter.findUnique({ where: { id } });
  if (!dl || dl.status !== "OPEN") throw new Error("الفاتورة دي مش مستنية مراجعة");
  await client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await t.syncDeadLetter.update({ where: { id }, data: { status: "DISCARDED", resolvedById: actor.id,
      resolvedAt: new Date(), resolutionNote: note?.trim().slice(0, 300) || "استبعدها المدير بعد المراجعة" } });
    await writeAudit(t, { actorId: actor.id, action: "sync.deadletter.discard", entity: "SyncDeadLetter", entityId: id,
      summary: `فاتورة أوفلاين مرفوضة اتستبعدت بعد مراجعة (${dl.error})` });
  });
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
      summary: `${code} ${recipe.product.name} فعلي ${input.actualQtyMilli / 1000} هالك ${result.wasteQtyMilli / 1000}`,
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
  // الكاشير يطلب تحويل لفرعه (من المصنع) أو يبعت من فرعه — لازم يكون طرف في التحويل.
  if (actor.branchId && actor.role !== "OWNER" && actor.branchId !== input.fromBranchId && actor.branchId !== input.toBranchId)
    throw new Error("التحويل ده مش لفرعك ولا من فرعك");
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

/** قفل فرق تحويل: المدير/المالك يقبل النقص، بيتحسب هالك بقيد وتدقيق والقرار بيخلص. */
export async function resolveTransferDiff(client: PrismaClient, actor: Actor, transferId: string) {
  guard(actor, "transfer.approve");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const transfer = await t.transfer.findUnique({ where: { id: transferId }, include: { lines: true } });
    if (!transfer || transfer.status !== "RECEIVED_DIFF") throw new Error("التحويل ده مش واصل بفرق");
    const shortageCost = transfer.lines.reduce((a, l) =>
      a + Math.round(Math.max(0, l.qtyMilli - (l.receivedQtyMilli ?? l.qtyMilli)) / 1000 * l.unitCostPiasters), 0);
    const updated = await t.transfer.update({
      where: { id: transferId },
      data: { status: "RECEIVED", note: `${transfer.note ? transfer.note + " · " : ""}الفرق اتقبل واتقفل` },
    });
    if (shortageCost > 0) await postJournal(t, actor.id, transfer.id, wasteJournal(shortageCost));
    await writeAudit(t, {
      actorId: actor.id, action: "transfer.resolveDiff", entity: "Transfer", entityId: transferId,
      summary: `${transfer.code} فرقه اتقبل واتقفل — نقص بتكلفة ${shortageCost / 100} ج اتحسب هالك`,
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
  if (input.pickupAt.getTime() < Date.now() - 2 * 3600_000) throw new Error("ميعاد الاستلام عدى — اختار ميعاد جاي");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const code = await nextCode(t, "طلب", () => t.cakeOrder.count());
    const order = await t.cakeOrder.create({ data: { code, ...input, inscription: input.inscription ?? null, createdById: actor.id } });
    if (input.depositPiasters>0) await postJournal(t, actor.id, order.id, depositJournal(input.depositPiasters));
    await writeAudit(t, {
      actorId: actor.id, action: "cake.create", entity: "CakeOrder", entityId: order.id,
      summary: `${code} إجمالي ${input.totalPiasters / 100} ج عربون ${input.depositPiasters / 100} ج (التزام)`,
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
    // المصنع بيحضّر تورت كل الفروع — عزل الفرع للكاشير بس هنا، والتسليم وقبض الباقي للفرع.
    if (actor.role !== "FACTORY") assertBranch(actor, order.branchId);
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
      summary: `${order.code} اتسلّم واتقبض باقي ${balancePiasters / 100} ج — العربون بقى إيراد`,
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
    await writeAudit(t, { actorId: actor.id, action: "shift.open", entity: "Shift", entityId: shift.id, summary: `وردية اتفتحت بعهدة ${input.openingCashPiasters / 100} ج` });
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
    const cakeRefunds = await t.cakeOrder.aggregate({ where: { branchId: shift.branchId, cancelledAt: { gte: shift.openedAt, lte: now } }, _sum: { refundPiasters: true } });
    const cakeCash = (deposits._sum.depositPiasters ?? 0) + (balances._sum.collectedPiasters ?? 0) - (expenses._sum.amountPiasters ?? 0) - (cakeRefunds._sum.refundPiasters ?? 0);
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
      summary: `وردية اتقفلت: متوقع ${expectedCashPiasters / 100} ج معدود ${input.countedCashPiasters / 100} ج فرق ${variancePiasters / 100} ج`,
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
      summary: `هالك ${input.qtyMilli / 1000} سبب: ${input.reason} تكلفة ${cost / 100} ج`,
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
      summary: `تسوية ${input.deltaQtyMilli / 1000} سبب: ${input.reason}`,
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
    await writeAudit(t, { actorId: actor.id, action: "expense.create", entity: "Expense", entityId: expense.id, summary: `${input.category} ${input.amountPiasters / 100} ج` });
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
    await writeAudit(t, { actorId: actor.id, action: "purchase.create", entity: "Purchase", entityId: purchase.id, summary: `${code} إجمالي ${total / 100} ج` });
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
      summary: `${code} من ${sale.code} رد ${total / 100} ج — ${input.reason}` });
    return { saleReturn: updated, duplicate: false };
  });
}
export async function holdInvoice(client: PrismaClient, actor: Actor, input: { branchId: string; label?: string; cart: Record<string, number>; discountBps?: number }) {
  guard(actor, "invoice.hold"); assertBranch(actor, input.branchId);
  // التعليق مش بيع: خصم فوق الحد يتعّلق عادي، وموافقة المدير بتتطلب عند الإتمام.
  if (!Number.isInteger(input.discountBps ?? 0) || (input.discountBps ?? 0) < 0 || (input.discountBps ?? 0) > 5000)
    throw new Error("نسبة الخصم مش سليمة");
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

/* ================= إلغاء تورتة برد العربون ================= */
export async function cancelCakeOrder(client: PrismaClient, actor: Actor, orderId: string, input: { refundPiasters: number; reason: string }) {
  guard(actor, "cake.cancel");
  nonNegInt(input.refundPiasters, "مبلغ الرد مش سليم");
  if (!input.reason?.trim() || input.reason.length > 200) throw new Error("اكتب سبب الإلغاء");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const order = await t.cakeOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new Error("الطلب مش موجود");
    assertBranch(actor, order.branchId);
    if (order.status === "DELIVERED" || order.status === "CANCELLED") throw new Error("الطلب ده ما بيتلغيش في حالته دي");
    if (input.refundPiasters > order.depositPiasters) throw new Error("الرد أكبر من العربون المدفوع");
    // جاهز واتعمل خلاص: الرد الكامل قرار إدارة بس
    if (order.status === "READY" && actor.role === "CASHIER" && input.refundPiasters > 0)
      throw new Error("التورتة جاهزة — رد العربون قرار المدير");
    const updated = await t.cakeOrder.update({ where: { id: orderId },
      data: { status: "CANCELLED", refundPiasters: input.refundPiasters, cancelReason: input.reason.trim(), cancelledAt: new Date() } });
    if (order.depositPiasters > 0) await postJournal(t, actor.id, order.id, cakeCancelJournal(order.depositPiasters, input.refundPiasters));
    await writeAudit(t, { actorId: actor.id, action: "cake.cancel", entity: "CakeOrder", entityId: orderId,
      summary: `${order.code} اتلغى: اترد ${input.refundPiasters / 100} ج من عربون ${order.depositPiasters / 100} ج — ${input.reason.trim()}` });
    return updated;
  });
}

/* ================= دفع مستحقات الموردين ================= */
export async function paySupplier(client: PrismaClient, actor: Actor, input: { supplierId: string; amountPiasters: number; method: string; note?: string }) {
  guard(actor, "supplier.pay");
  posInt(input.amountPiasters, "المبلغ لازم يكون أكبر من صفر");
  if (!["CASH", "BANK"].includes(input.method)) throw new Error("طريقة الدفع مش سليمة");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const supplier = await t.supplier.findUnique({ where: { id: input.supplierId } });
    if (!supplier || !supplier.active) throw new Error("المورد مش موجود");
    const [purchased, paid] = await Promise.all([
      t.purchase.aggregate({ where: { supplierId: input.supplierId }, _sum: { totalPiasters: true } }),
      t.supplierPayment.aggregate({ where: { supplierId: input.supplierId }, _sum: { amountPiasters: true } }),
    ]);
    const due = (purchased._sum.totalPiasters ?? 0) - (paid._sum.amountPiasters ?? 0);
    if (input.amountPiasters > due) throw new Error(`المبلغ أكبر من المستحق (${due / 100} ج)`);
    const payment = await t.supplierPayment.create({ data: {
      supplierId: input.supplierId, amountPiasters: input.amountPiasters, method: input.method,
      note: input.note?.slice(0, 200) ?? null, createdById: actor.id } });
    await postJournal(t, actor.id, payment.id, supplierPaymentJournal(input.amountPiasters, input.method));
    await writeAudit(t, { actorId: actor.id, action: "supplier.pay", entity: "Supplier", entityId: input.supplierId,
      summary: `اتدفع ${input.amountPiasters / 100} ج لـ${supplier.name} — باقي مستحق ${(due - input.amountPiasters) / 100} ج` });
    return payment;
  });
}

/* ================= إنشاء كتالوج: صنف / وصفة / فرع / مورد ================= */
const cleanName = (n: string, what: string) => {
  const v = (n ?? "").trim();
  if (!v || v.length > 80) throw new Error(`${what} مش سليم`);
  return v;
};
export async function createProduct(client: PrismaClient, actor: Actor, input: {
  name: string; category: string; sellBy: string; pricePiasters: number; shelfLifeDays: number; minStockQtyMilli: number;
}) {
  guard(actor, "product.manage");
  const name = cleanName(input.name, "اسم الصنف");
  if (!["WEIGHT", "PIECE", "BOX"].includes(input.sellBy)) throw new Error("طريقة البيع مش سليمة");
  posInt(input.pricePiasters, "السعر لازم يكون أكبر من صفر");
  if (!Number.isInteger(input.shelfLifeDays) || input.shelfLifeDays < 1 || input.shelfLifeDays > 90) throw new Error("أيام الصلاحية مش سليمة");
  nonNegInt(input.minStockQtyMilli, "الحد الأدنى مش سليم");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    if (await t.product.findFirst({ where: { name, active: true } })) throw new Error("في صنف بنفس الاسم أصلًا");
    const catName = cleanName(input.category, "القسم");
    const category = await t.category.upsert({ where: { name: catName }, create: { name: catName, sort: 99 }, update: {} });
    const code = `item-${(await t.product.count()) + 1}-${Date.now().toString(36)}`;
    const product = await t.product.create({ data: { code, name, categoryId: category.id, sellBy: input.sellBy,
      pricePiasters: input.pricePiasters, shelfLifeDays: input.shelfLifeDays, minStockQtyMilli: input.minStockQtyMilli } });
    await writeAudit(t, { actorId: actor.id, action: "product.create", entity: "Product", entityId: product.id,
      summary: `صنف جديد: ${name} بسعر ${input.pricePiasters / 100} ج` });
    return product;
  });
}
export async function createSupplier(client: PrismaClient, actor: Actor, input: { name: string; phone?: string }) {
  guard(actor, "product.manage");
  const name = cleanName(input.name, "اسم المورد");
  if (input.phone && !/^[+0-9٠-٩\s-]{4,20}$/.test(input.phone)) throw new Error("رقم التليفون مش سليم");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    if (await t.supplier.findFirst({ where: { name, active: true } })) throw new Error("في مورد بنفس الاسم أصلًا");
    const supplier = await t.supplier.create({ data: { name, phone: input.phone?.trim() || null } });
    await writeAudit(t, { actorId: actor.id, action: "supplier.create", entity: "Supplier", entityId: supplier.id, summary: `مورد جديد: ${name}` });
    return supplier;
  });
}
export async function createBranch(client: PrismaClient, actor: Actor, input: { name: string; dailyTargetPiasters: number }) {
  guard(actor, "product.manage");
  const name = cleanName(input.name, "اسم الفرع");
  nonNegInt(input.dailyTargetPiasters, "الهدف مش سليم");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    if (await t.branch.findFirst({ where: { name, active: true } })) throw new Error("في فرع بنفس الاسم أصلًا");
    const code = `branch-${(await t.branch.count()) + 1}-${Date.now().toString(36)}`;
    const branch = await t.branch.create({ data: { code, name, kind: "SHOP", dailyTargetPiasters: input.dailyTargetPiasters } });
    await writeAudit(t, { actorId: actor.id, action: "branch.create", entity: "Branch", entityId: branch.id,
      summary: `فرع جديد: ${name} بهدف يومي ${input.dailyTargetPiasters / 100} ج` });
    return branch;
  });
}
export async function createRecipe(client: PrismaClient, actor: Actor, input: {
  productId: string; batchLabel: string; yieldQtyMilli: number;
  labourPiasters: number; packagingPiasters: number; overheadPiasters: number; expectedWasteBps: number;
  lines: { ingredientId: string; qtyMilli: number }[];
}) {
  guard(actor, "product.manage");
  posInt(input.yieldQtyMilli, "ناتج التشغيلة مش سليم");
  for (const v of [input.labourPiasters, input.packagingPiasters, input.overheadPiasters]) nonNegInt(v, "تكلفة مش سليمة");
  if (!Number.isInteger(input.expectedWasteBps) || input.expectedWasteBps < 0 || input.expectedWasteBps > 5000) throw new Error("الهالك المتوقع مش سليم");
  if (!input.lines?.length || input.lines.length > 20) throw new Error("الوصفة محتاجة مكونات");
  const seen = new Set<string>();
  for (const l of input.lines) { posInt(l.qtyMilli, "كمية مكون مش سليمة"); if (seen.has(l.ingredientId)) throw new Error("مكون مكرر في الوصفة"); seen.add(l.ingredientId); }
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const product = await t.product.findUnique({ where: { id: input.productId } });
    if (!product || !product.active) throw new Error("الصنف مش موجود");
    if (await t.recipe.findFirst({ where: { productId: input.productId, active: true } })) throw new Error("الصنف ده عنده وصفة أصلًا");
    const ings = await t.ingredient.findMany({ where: { id: { in: input.lines.map((l) => l.ingredientId) }, active: true } });
    if (ings.length !== input.lines.length) throw new Error("في خامة مش موجودة في الوصفة");
    const recipe = await t.recipe.create({ data: {
      productId: input.productId, batchLabel: cleanName(input.batchLabel, "وصف التشغيلة"),
      yieldQtyMilli: input.yieldQtyMilli, labourPiasters: input.labourPiasters,
      packagingPiasters: input.packagingPiasters, overheadPiasters: input.overheadPiasters,
      expectedWasteBps: input.expectedWasteBps,
      lines: { create: input.lines.map((l) => ({ ingredientId: l.ingredientId, qtyMilli: l.qtyMilli })) } } });
    await writeAudit(t, { actorId: actor.id, action: "recipe.create", entity: "Recipe", entityId: recipe.id,
      summary: `وصفة جديدة لـ${product.name}: ناتج ${input.yieldQtyMilli / 1000} من ${input.lines.length} مكون` });
    return recipe;
  });
}

/* ================= نمو: حضور ومرتبات ================= */
export async function markAttendance(client: PrismaClient, actor: Actor, input: {
  employeeId: string; status: string; date?: string;
  lateMinutes?: number; overtimeMinutes?: number; note?: string;
}) {
  guard(actor, "attendance.mark");
  if (!(ATTENDANCE_STATUSES as readonly string[]).includes(input.status))
    throw new Error("حالة الحضور مش معروفة");
  const date = input.date ?? cairoDateKey(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)))
    throw new Error("تاريخ الحضور مش سليم");
  const today = cairoDateKey(new Date());
  if (date > today) throw new Error("ما ينفعش تسجل حضور في المستقبل");
  if (date < cairoDateKey(new Date(Date.now() - 62 * 86400_000)))
    throw new Error("الحضور القديم أوي ما بيتعدلش من هنا — راجع الإدارة");
  const lateMinutes = input.status === "LATE" ? (input.lateMinutes ?? 0) : 0;
  const overtimeMinutes = input.overtimeMinutes ?? 0;
  for (const [v, msg] of [[lateMinutes, "دقائق التأخير"], [overtimeMinutes, "دقائق الإضافي"]] as const)
    if (!Number.isInteger(v) || v < 0 || v > 720) throw new Error(`${msg} مش سليمة`);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const employee = await t.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee || !employee.active) throw new Error("الموظف مش موجود أو متوقف");
    assertBranch(actor, employee.branchId);
    const record = await t.attendanceRecord.upsert({
      where: { employeeId_date: { employeeId: employee.id, date } },
      create: { employeeId: employee.id, branchId: employee.branchId, date, status: input.status,
        lateMinutes, overtimeMinutes, note: input.note?.trim().slice(0, 200) || null, markedById: actor.id },
      update: { status: input.status, lateMinutes, overtimeMinutes,
        note: input.note?.trim().slice(0, 200) || null, markedById: actor.id },
    });
    await writeAudit(t, { actorId: actor.id, action: "attendance.mark", entity: "Employee", entityId: employee.id,
      summary: `حضور ${employee.name} ${date}: ${{ PRESENT: "حاضر", ABSENT: "غائب", LATE: `متأخر ${lateMinutes} دقيقة`, LEAVE: "إجازة مدفوعة" }[input.status] ?? input.status}${overtimeMinutes ? ` + إضافي ${overtimeMinutes} دقيقة` : ""}` });
    return record;
  });
}

/** ملخص مرتب موظف لفترة: نفس حساب الـsnapshot والدفع — مصدر واحد. */
export async function payrollSummary(t: Tx, employee: { id: string; monthlyPiasters: number; restWeekday: number }, periodKey: string) {
  const [records, advances, payments] = await Promise.all([
    t.attendanceRecord.findMany({ where: { employeeId: employee.id, date: { startsWith: periodKey } } }),
    t.payrollAdvance.aggregate({ where: { employeeId: employee.id, periodKey }, _sum: { amountPiasters: true } }),
    t.payrollPayment.aggregate({ where: { employeeId: employee.id, periodKey },
      _sum: { amountPiasters: true, advanceClearPiasters: true } }),
  ]);
  const presentDays = records.filter((r) => r.status !== "ABSENT").length;
  const absentDays = records.filter((r) => r.status === "ABSENT").length;
  const lateMinutes = records.reduce((a, r) => a + r.lateMinutes, 0);
  const overtimeMinutes = records.reduce((a, r) => a + r.overtimeMinutes, 0);
  const advancesPiasters = advances._sum.amountPiasters ?? 0;
  const paidPiasters = payments._sum.amountPiasters ?? 0;
  const clearedPiasters = payments._sum.advanceClearPiasters ?? 0;
  const net = payrollNet({
    monthlyPiasters: employee.monthlyPiasters, paidDays: presentDays, absentDays,
    lateMinutes, overtimeMinutes, advancesPiasters,
    scheduledDays: scheduledDaysInMonth(periodKey, employee.restWeekday),
  });
  return { presentDays, absentDays, lateMinutes, overtimeMinutes, advancesPiasters,
    paidPiasters, clearedPiasters, ...net, remainingPiasters: Math.max(0, net.netPiasters - paidPiasters) };
}

export async function payPayroll(client: PrismaClient, actor: Actor, input: {
  employeeId: string; amountPiasters?: number; method?: string; periodKey?: string;
}) {
  guard(actor, "payroll.pay");
  const periodKey = input.periodKey ?? cairoPeriodKey(new Date());
  if (!/^\d{4}-\d{2}$/.test(periodKey) || periodKey > cairoPeriodKey(new Date()))
    throw new Error("فترة المرتب مش سليمة");
  const method = input.method ?? "CASH";
  if (!["CASH", "BANK"].includes(method)) throw new Error("طريقة دفع المرتب مش سليمة");
  if (input.amountPiasters !== undefined) posInt(input.amountPiasters, "مبلغ المرتب مش سليم");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const employee = await t.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee || !employee.active) throw new Error("الموظف مش موجود أو متوقف");
    assertBranch(actor, employee.branchId);
    const sum = await payrollSummary(t, employee, periodKey);
    if (sum.remainingPiasters <= 0) throw new Error("صافي مرتب الفترة دي اتدفع كله");
    const amount = input.amountPiasters ?? sum.remainingPiasters;
    if (amount > sum.remainingPiasters)
      throw new Error(`المبلغ أكبر من الباقي المستحق (${sum.remainingPiasters / 100} ج)`);
    const advanceClear = advanceClearFor(amount, sum.remainingPiasters,
      Math.max(0, sum.advancesPiasters - sum.clearedPiasters));
    const payment = await t.payrollPayment.create({ data: {
      employeeId: employee.id, periodKey, amountPiasters: amount,
      advanceClearPiasters: advanceClear, method, createdById: actor.id } });
    await postJournal(t, actor.id, payment.id, payrollPaymentJournal(amount, advanceClear, method));
    await writeAudit(t, { actorId: actor.id, action: "payroll.pay", entity: "Employee", entityId: employee.id,
      summary: `مرتب ${employee.name} ${periodKey}: اتدفع ${amount / 100} ج — باقي ${(sum.remainingPiasters - amount) / 100} ج` });
    return { payment, netPiasters: sum.netPiasters, remainingPiasters: sum.remainingPiasters - amount };
  });
}

/* ================= نمو: توصيل وأونلاين ================= */
const normalizePhone = (phone: string) =>
  phone.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[\s-]/g, "");

export async function createDeliveryOrder(client: PrismaClient, actor: Actor, input: {
  branchId: string; customerName: string; phone: string; address: string;
  channel?: string; lines: { productId: string; qtyMilli: number }[];
  deliveryFeePiasters?: number; paymentMethod?: string; note?: string; idempotencyKey?: string;
}) {
  guard(actor, "delivery.create");
  assertBranch(actor, input.branchId);
  const customerName = cleanName(input.customerName, "اسم العميل");
  const phone = normalizePhone(input.phone ?? "");
  if (!/^\+?\d{9,15}$/.test(phone)) throw new Error("رقم تليفون العميل مش سليم");
  const address = (input.address ?? "").trim();
  if (address.length < 5 || address.length > 300) throw new Error("عنوان التوصيل مش واضح");
  const channel = input.channel ?? "PHONE";
  if (!["PHONE", "ONLINE", "WHATSAPP"].includes(channel)) throw new Error("قناة الطلب مش معروفة");
  const paymentMethod = input.paymentMethod ?? "CASH";
  if (!["CASH", "CARD", "WALLET"].includes(paymentMethod)) throw new Error("طريقة الدفع مش معروفة");
  const deliveryFeePiasters = input.deliveryFeePiasters ?? 0;
  nonNegInt(deliveryFeePiasters, "رسوم التوصيل مش سليمة");
  if (deliveryFeePiasters > 50000) throw new Error("رسوم التوصيل كبيرة زيادة");
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 50)
    throw new Error("طلب التوصيل فاضي أو كبير زيادة");
  const merged = new Map<string, number>();
  for (const l of input.lines) { posInt(l.qtyMilli, "كمية مش سليمة");
    merged.set(l.productId, (merged.get(l.productId) ?? 0) + l.qtyMilli); }
  if (input.idempotencyKey) {
    const existing = await client.deliveryOrder.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (existing) {
      if (existing.branchId !== input.branchId) throw new Error("مفتاح الطلب مستخدم قبل كده");
      return { order: existing, duplicate: true };
    }
  }
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const products = await t.product.findMany({ where: { id: { in: [...merged.keys()] }, active: true } });
    if (products.length !== merged.size) throw new Error("في صنف مش موجود أو متوقف");
    // فحص توافر قبل قبول الطلب — الخصم الفعلي عند الخروج للتوصيل.
    for (const p of products) {
      const agg = await t.inventoryBatch.aggregate({
        where: { branchId: input.branchId, productId: p.id, qtyMilli: { gt: 0 },
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        _sum: { qtyMilli: true } });
      if ((agg._sum.qtyMilli ?? 0) < merged.get(p.id)!)
        throw new Error(`المخزون مش كفاية لطلب ${p.name} في الفرع ده`);
    }
    const customer = await t.customer.upsert({
      where: { phone },
      create: { name: customerName, phone, address },
      update: { name: customerName, address },
    });
    const subtotalPiasters = products.reduce((a, p) =>
      a + Math.round((merged.get(p.id)! / 1000) * p.pricePiasters), 0);
    const code = await nextCode(t, "توصيل", () => t.deliveryOrder.count());
    const order = await t.deliveryOrder.create({ data: {
      code, customerId: customer.id, customerName, phone, address,
      branchId: input.branchId, channel, subtotalPiasters, deliveryFeePiasters,
      totalPiasters: subtotalPiasters + deliveryFeePiasters, paymentMethod,
      idempotencyKey: input.idempotencyKey ?? null,
      note: input.note?.trim().slice(0, 300) || null, createdById: actor.id,
      lines: { create: products.map((p) => ({
        productId: p.id, qtyMilli: merged.get(p.id)!, unitPricePiasters: p.pricePiasters,
        lineTotalPiasters: Math.round((merged.get(p.id)! / 1000) * p.pricePiasters) })) },
    } });
    await writeAudit(t, { actorId: actor.id, action: "delivery.create", entity: "DeliveryOrder", entityId: order.id,
      summary: `${code} ${channel === "ONLINE" ? "أونلاين" : "توصيل"} إجمالي ${order.totalPiasters / 100} ج لـ${customerName}` });
    return { order, duplicate: false };
  });
}

export async function advanceDeliveryOrder(client: PrismaClient, actor: Actor, orderId: string) {
  guard(actor, "delivery.advance");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const order = await t.deliveryOrder.findUnique({ where: { id: orderId }, include: { lines: true } });
    if (!order) throw new Error("طلب التوصيل مش موجود");
    assertBranch(actor, order.branchId);
    const next = DELIVERY_NEXT[order.status];
    if (!next) throw new Error("الطلب في حالة ما بتتقدمش");
    let costPiasters = order.costPiasters;
    if (next === "OUT_FOR_DELIVERY") {
      // الخروج للتوصيل هو لحظة حركة المخزون FEFO — قبل كده الطلب حجز بس.
      costPiasters = 0;
      for (const l of order.lines) {
        const lineCost = await deductFefo(t, {
          branchId: order.branchId, productId: l.productId, qtyMilli: l.qtyMilli,
          kind: "DELIVERY", refType: "DeliveryOrder", refId: order.id, actorId: actor.id });
        costPiasters += lineCost;
        await t.deliveryLine.update({ where: { id: l.id }, data: { lineCostPiasters: lineCost } });
      }
      if (costPiasters > 0)
        await postJournal(t, actor.id, order.id, deliveryDispatchJournal(costPiasters));
    }
    const now = new Date();
    const updated = await t.deliveryOrder.update({ where: { id: order.id }, data: {
      status: next, costPiasters,
      ...(next === "OUT_FOR_DELIVERY" ? { dispatchedAt: now } : {}),
      ...(next === "DELIVERED" ? { deliveredAt: now, paidPiasters: order.totalPiasters } : {}),
    } });
    if (next === "DELIVERED") {
      await postJournal(t, actor.id, order.id,
        deliveryDeliveredJournal(order.subtotalPiasters, order.deliveryFeePiasters, costPiasters, order.paymentMethod));
      if (order.customerId) {
        const points = pointsForSpend(order.totalPiasters);
        await t.customer.update({ where: { id: order.customerId }, data: {
          points: { increment: points }, visits: { increment: 1 },
          spentPiasters: { increment: order.totalPiasters }, lastVisitAt: now } });
        if (points > 0) {
          await t.loyaltyTransaction.create({ data: {
            customerId: order.customerId, kind: "EARN", points,
            valuePiasters: pointsValuePiasters(points),
            refType: "DeliveryOrder", refId: order.id, createdById: actor.id } });
          await postJournal(t, actor.id, order.id, loyaltyEarnJournal(pointsValuePiasters(points)));
        }
      }
    }
    await writeAudit(t, { actorId: actor.id, action: "delivery.advance", entity: "DeliveryOrder", entityId: order.id,
      summary: `${order.code} بقى ${{ PREPARING: "بيتحضّر", OUT_FOR_DELIVERY: "خرج للتوصيل", DELIVERED: `اتسلّم واتقبض ${order.totalPiasters / 100} ج` }[next] ?? next}` });
    return updated;
  });
}

/* ================= نمو: ولاء ================= */
export async function redeemLoyalty(client: PrismaClient, actor: Actor, input: {
  customerId: string; points: number;
}) {
  guard(actor, "loyalty.redeem");
  posInt(input.points, "عدد النقاط مش سليم");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const customer = await t.customer.findUnique({ where: { id: input.customerId } });
    if (!customer || !customer.active) throw new Error("العميل مش موجود");
    if (input.points > customer.points)
      throw new Error(`النقاط أكبر من رصيد العميل (${customer.points} نقطة)`);
    const dec = await t.customer.updateMany({
      where: { id: customer.id, points: { gte: input.points } },
      data: { points: { decrement: input.points } } });
    if (dec.count !== 1) throw new Error("رصيد النقاط اتغيّر في نفس اللحظة — حاول تاني");
    const valuePiasters = pointsValuePiasters(input.points);
    await t.loyaltyTransaction.create({ data: {
      customerId: customer.id, kind: "REDEEM", points: -input.points, valuePiasters,
      note: "استبدال برصيد عميل", createdById: actor.id } });
    await postJournal(t, actor.id, customer.id, loyaltyRedeemJournal(valuePiasters));
    await writeAudit(t, { actorId: actor.id, action: "loyalty.redeem", entity: "Customer", entityId: customer.id,
      summary: `${customer.name} استبدل ${input.points} نقطة بـ${valuePiasters / 100} ج رصيد — باقي ${customer.points - input.points} نقطة` });
    return { customer: { ...customer, points: customer.points - input.points }, valuePiasters };
  });
}

/* ================= نمو: طابور مستندات ETA ================= */
async function etaConfig(t: Tx): Promise<EtaConfig> {
  const rows = await t.setting.findMany({ where: { key: { startsWith: "eta." } } });
  const get = (k: string) => rows.find((r) => r.key === k)?.value || null;
  return { taxId: get("eta.taxId"), branchCode: get("eta.branchCode"),
    activityCode: get("eta.activityCode"), certificateReady: get("eta.cert") === "1" };
}
const unitTypeOf = (sellBy: string) => (sellBy === "WEIGHT" ? "KGM" : "EA");

async function etaDocInput(t: Tx, doc: { kind: string; saleId: string | null; deliveryOrderId: string | null },
  receiver?: { receiverName?: string | null; receiverTaxId?: string | null }): Promise<EtaDocumentInput & { branchId: string | null }> {
  if (doc.saleId) {
    const sale = await t.sale.findUnique({ where: { id: doc.saleId },
      include: { lines: { include: { product: true } } } });
    if (!sale) throw new Error("الفاتورة مش موجودة");
    return { kind: doc.kind, internalId: sale.code, issuedAt: sale.createdAt,
      totalPiasters: sale.totalPiasters, discountPiasters: sale.discountPiasters,
      receiverName: receiver?.receiverName ?? null, receiverTaxId: receiver?.receiverTaxId ?? null,
      branchId: sale.branchId,
      lines: sale.lines.map((l) => ({ description: l.product.name, itemCode: l.product.code,
        unitType: unitTypeOf(l.product.sellBy), qtyMilli: l.qtyMilli,
        unitPricePiasters: l.unitPricePiasters, lineTotalPiasters: l.lineTotalPiasters })) };
  }
  if (doc.deliveryOrderId) {
    const order = await t.deliveryOrder.findUnique({ where: { id: doc.deliveryOrderId },
      include: { lines: { include: { product: true } } } });
    if (!order) throw new Error("طلب التوصيل مش موجود");
    if (order.status !== "DELIVERED") throw new Error("مستند ETA بعد تسليم طلب التوصيل بس");
    return { kind: doc.kind, internalId: order.code, issuedAt: order.deliveredAt ?? order.createdAt,
      totalPiasters: order.totalPiasters, deliveryFeePiasters: order.deliveryFeePiasters,
      receiverName: receiver?.receiverName ?? order.customerName,
      receiverTaxId: receiver?.receiverTaxId ?? null, branchId: order.branchId,
      lines: order.lines.map((l) => ({ description: l.product.name, itemCode: l.product.code,
        unitType: unitTypeOf(l.product.sellBy), qtyMilli: l.qtyMilli,
        unitPricePiasters: l.unitPricePiasters, lineTotalPiasters: l.lineTotalPiasters })) };
  }
  throw new Error("المستند لازم يتربط بفاتورة أو طلب توصيل متسلّم");
}

/** تجهيز مستند ETA في الطابور: payload وحhash وحالة صادقة، من غير إرسال. */
export async function queueEtaDocument(client: PrismaClient, actor: Actor, input: {
  saleId?: string; deliveryOrderId?: string; kind?: string;
  receiverName?: string; receiverTaxId?: string;
}) {
  guard(actor, "eta.manage");
  if (!input.saleId === !input.deliveryOrderId)
    throw new Error("اختار فاتورة أو طلب توصيل واحد للمستند");
  const kind = input.kind ?? (input.receiverTaxId ? "INVOICE" : "RECEIPT");
  if (!["RECEIPT", "INVOICE", "CREDIT_NOTE"].includes(kind)) throw new Error("نوع المستند مش معروف");
  const existing = await client.etaDocument.findFirst({
    where: input.saleId ? { saleId: input.saleId } : { deliveryOrderId: input.deliveryOrderId } });
  if (existing) return { document: existing, duplicate: true };
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const dup = await t.etaDocument.findFirst({
      where: input.saleId ? { saleId: input.saleId } : { deliveryOrderId: input.deliveryOrderId } });
    if (dup) return { document: dup, duplicate: true };
    const docInput = await etaDocInput(t,
      { kind, saleId: input.saleId ?? null, deliveryOrderId: input.deliveryOrderId ?? null }, input);
    const cfg = await etaConfig(t);
    const payload = buildEtaPayload(cfg, docInput);
    const verdict = validateEtaDocument(cfg, docInput);
    const code = await nextCode(t, "ETA", () => t.etaDocument.count());
    const document = await t.etaDocument.create({ data: {
      code, kind, saleId: input.saleId ?? null, deliveryOrderId: input.deliveryOrderId ?? null,
      branchId: docInput.branchId, internalId: docInput.internalId, status: verdict.status,
      totalPiasters: docInput.totalPiasters, payloadJson: JSON.stringify(payload),
      payloadHash: etaPayloadHash(payload), attempts: 1, lastError: verdict.error,
      nextRetryAt: verdict.status === "READY" ? null : new Date(Date.now() + 3600_000),
      createdById: actor.id } });
    await writeAudit(t, { actorId: actor.id, action: "eta.queue", entity: "EtaDocument", entityId: document.id,
      summary: `${code} مستند ${kind === "INVOICE" ? "فاتورة" : "إيصال"} ${docInput.internalId} اتجهّز في الطابور (${verdict.status}) — لسه ما اتبعتش للمصلحة` });
    return { document, duplicate: false };
  });
}

/** تجهيز جماعي: أحدث فواتير وطلبات توصيل متسلّمة من غير مستند، بسقف واضح. */
export async function queueEtaBacklog(client: PrismaClient, actor: Actor, limit = 100) {
  guard(actor, "eta.manage");
  const cap = Math.min(Math.max(1, Math.floor(limit) || 100), 200);
  const [sales, orders] = await Promise.all([
    client.sale.findMany({ where: { etaDocument: null }, orderBy: { createdAt: "desc" },
      take: cap, select: { id: true } }),
    client.deliveryOrder.findMany({ where: { etaDocument: null, status: "DELIVERED" },
      orderBy: { deliveredAt: "desc" }, take: cap, select: { id: true } }),
  ]);
  let queued = 0;
  for (const s of sales) { if (queued >= cap) break;
    const r = await queueEtaDocument(client, actor, { saleId: s.id }); if (!r.duplicate) queued++; }
  for (const o of orders) { if (queued >= cap) break;
    const r = await queueEtaDocument(client, actor, { deliveryOrderId: o.id }); if (!r.duplicate) queued++; }
  return { queued };
}

/** إعادة تجهيز/تحقق من مستند: بيحدّث الـpayload والحالة، ومش بيبعت حاجة
 *  للمصلحة لحد ما بيانات الاعتماد وشهادة التوقيع تتربط وتتختبر فعليًا. */
export async function retryEtaDocument(client: PrismaClient, actor: Actor, id: string) {
  guard(actor, "eta.manage");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const doc = await t.etaDocument.findUnique({ where: { id } });
    if (!doc) throw new Error("مستند ETA مش موجود");
    if (doc.status === "SUBMITTED") throw new Error("المستند ده اتبعت قبل كده");
    let receiver: { receiverName?: string | null; receiverTaxId?: string | null } = {};
    try {
      const old = JSON.parse(doc.payloadJson) as { receiver?: { name?: string; id?: string } };
      receiver = { receiverName: old.receiver?.name || null, receiverTaxId: old.receiver?.id || null };
    } catch { /* payload قديم تالف — هيتبني من المصدر */ }
    const docInput = await etaDocInput(t, doc, receiver);
    const cfg = await etaConfig(t);
    const payload = buildEtaPayload(cfg, docInput);
    const verdict = validateEtaDocument(cfg, docInput);
    const updated = await t.etaDocument.update({ where: { id }, data: {
      status: verdict.status, totalPiasters: docInput.totalPiasters,
      payloadJson: JSON.stringify(payload), payloadHash: etaPayloadHash(payload),
      attempts: { increment: 1 }, lastError: verdict.error,
      nextRetryAt: verdict.status === "READY" ? null : new Date(Date.now() + 3600_000) } });
    await writeAudit(t, { actorId: actor.id, action: "eta.retry", entity: "EtaDocument", entityId: id,
      summary: `${doc.code} اتعاد تجهيزه (${verdict.status}) — ${verdict.status === "READY" ? "جاهز للإرسال، لسه ما اتبعتش" : verdict.error}` });
    return updated;
  });
}
