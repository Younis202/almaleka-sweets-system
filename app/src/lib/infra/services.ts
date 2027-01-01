import { createHash } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  allocateFefo, assertCan, cakeMoney, lineCostPiasters, productionResult,
  recipeBatchCost, saleTotals, shiftVariance, discountFor, assertDiscountAllowed, validateSplit, returnAmount, cashierNeedsManager, CASHIER_CAPS, DISCOUNT_CAP_BPS, type Permission, type QueuedSale,
  assertMoney, assertQty, assertText, assertWholeUnits, normalizeName, isRealDateKey, isRealPeriodKey,
  roleCap, cumulativeReturnAmount, cumulativeReturnCost, MAX_MONEY_PIASTERS, MAX_QTY_MILLI, MAX_POINTS,
} from "@/lib/domain/core";
import { serializeLedger, writeAudit, type Tx } from "./audit";
import type { OpsDTO } from "@/lib/types";
import { decideTomorrow, DECISION_SCENARIOS, MAX_BATCHES_PER_RUN, splitBatchChunks, backtestRegret, summarizeOverrides,
  type DecisionConstraints, type DecisionIngredientInput,
  type DecisionInput, type DecisionItemInput, type DecisionResourceInput, type DecisionWeights } from "@/lib/domain/decision";
import { explodeComponentNeed, netWeightAfterTare } from "@/lib/domain/ops";
import { queueHashOf, queueHashMatches, saleSignatureVersion, verifySaleSignature } from "./offline";
import { saleJournal, splitSaleJournal, returnJournal, depositJournal, cakeDeliveryJournal, cakeCancelJournal, supplierPaymentJournal, supplierRefundJournal, productionJournal, adjustJournal, wasteJournal, purchaseJournal, expenseJournal, payrollPaymentJournal, deliveryDispatchJournal, deliveryDeliveredJournal, deliveryCancelJournal, deliveryPrepaidJournal, deliveryReturnJournal, loyaltyEarnJournal, loyaltyRedeemJournal, payrollAdvanceJournal, balanced, type JournalEntry,
  openingCashJournal, closingCashJournal, drawerDepositJournal, drawerDrawingJournal, shiftVarianceJournal, adjustJournal2,
  conversionSettlementJournal, cakeDeliveryJournal2, cakeDepositJournal2, cakeCancelJournal2,
  purchaseReturnJournal, purchaseCancelJournal, ACC } from "@/lib/domain/accounting";
import {
  ATTENDANCE_STATUSES, DELIVERY_NEXT, advanceCarry, advanceClearFor, buildEtaPayload, cairoDateKey,
  cairoPeriodKey, etaPayloadHash, payrollFromRecords, pointsForSpend, pointsValuePiasters,
  validateEtaDocument, type EtaConfig, type EtaDocumentInput,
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
/** وقت حائط القاهرة (DST صحيح) ليوم YYYY-MM-DD وساعة — مش +02 ثابت. */
export function cairoWallTime(dateKey: string, hour = 6, minute = 0): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, hour, minute);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const offset = Date.UTC(+parts.year, +parts.month - 1, +parts.day,
    +parts.hour, +parts.minute, +parts.second) - guess;
  return new Date(guess - offset);
}
export const cairoDateKeyNow = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo",
    year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const posInt = (n: number, msg: string) => { if (!Number.isInteger(n) || n <= 0 || n > MAX_MONEY_PIASTERS) throw new Error(msg); };
const nonNegInt = (n: number, msg: string) => { if (!Number.isInteger(n) || n < 0 || n > MAX_MONEY_PIASTERS) throw new Error(msg); };
const qtyInt = (n: number, msg = "كمية مش سليمة") => assertQty(n, msg);
const PAY_METHODS = ["CASH", "CARD", "WALLET", "BANK"];
function payMethod(m: string | undefined, dflt = "CASH"): string {
  const v = m ?? dflt;
  if (!PAY_METHODS.includes(v)) throw new Error("طريقة دفع مش معروفة");
  return v;
}
/** كتالوج/إعدادات عامة: المدير المربوط بفرع ما يديرش العام — مالك أو مدير عام بس. */
function assertGlobalScope(actor: Actor) {
  // الكتالوج العام (خامة/صنف/مورد/فرع) بيأثر على كل الفروع: مالك أو
  // مدير عام بس. مدير مربوط بفرع والمصنع والكاشير بره — قبل كده
  // المصنع كان بيعدي لأنه مش ADMIN ويدير خامة عامة لكل الفروع.
  if ((actor.role === "ADMIN" && actor.branchId)
      || actor.role === "FACTORY" || actor.role === "CASHIER")
    throw new Error("المدير المربوط بفرع ما يديرش الكتالوج/الإعدادات العامة");
}
/** موظف من غير فرع = موظف عام: مدير مربوط بفرع ما يلمسوش (حضور/
 *  مرتب/سلفة/إنهاء/نقل لفرعه) — الإدارة العامة بس. assertBranch
 *  لوحدها بتعدي null فكانت ثغرة عزل. */
function assertEmployeeScope(actor: Actor, employeeBranchId?: string | null) {
  assertBranch(actor, employeeBranchId);
  if (!employeeBranchId && actor.role === "ADMIN" && actor.branchId)
    throw new Error("الموظف ده مش مربوط بفرع — إدارته للإدارة العامة بس");
}
/** حركة كاش من غير فرع بتختفي من دفتر الكاش (CashMovement لازم له
 *  فرع) والـsnapshot يفضل عاددها موجودة — فالكاش لازم له فرع دايمًا،
 *  حتى للمالك. غير الكاش (بنك/كارت) عادي يبقى عام. */
function assertCashBranch(branchId: string | null | undefined, method: string) {
  if (method === "CASH" && !branchId)
    throw new Error("حركة الكاش لازم تتربط بفرع — اختار الفرع اللي الكاش خرج/دخل منه، أو ادفع بنك");
}
/** أرضية درج صريحة للإيداع/المسحوبات: مصدرها الدرج نفسه فما تعديش
 *  اللي فيه فعلًا. باقي خروج الكاش أرضيته في recordCashOut. */
async function assertDrawerFloor(tx: Tx, shiftId: string | null | undefined,
  amountOutPiasters: number) {
  if (!shiftId || amountOutPiasters <= 0) return;
  const agg = await tx.cashMovement.aggregate({
    where: { shiftId }, _sum: { amountPiasters: true } });
  const inDrawer = agg._sum.amountPiasters ?? 0;
  if (amountOutPiasters > inDrawer)
    throw new Error(`المبلغ أكبر من اللي في الدرج (${inDrawer / 100} ج) — راجع المبلغ أو مصدر الكاش`);
}

/** بصمة محتوى عملية بمفتاح عدم تكرار: إعادة نفس المحتوى = مكررة آمنة،
 *  ونفس المفتاح بمحتوى مختلف = رفض صريح مش ابتلاع صامت. */
const payloadHashOf = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
function assertSamePayload(existingHash: string | null | undefined, hash: string, what: string) {
  if (existingHash && existingHash !== hash)
    throw new Error(`مفتاح ${what} مستخدم قبل كده بمحتوى مختلف — راجع الرقم`);
}
/** فوق حد الكاشير: موافقة مدير برقمه، والمدير مش هو نفسه أبدًا. */
function assertManagerApproval(actor: Actor, amountPiasters: number, capPiasters: number,
  approved?: boolean, managerId?: string) {
  if (actor.role === "OWNER" || amountPiasters <= capPiasters) return;
  if (!approved || !managerId || managerId === actor.id)
    throw new Error(actor.role === "CASHIER" ? "المبلغ فوق حد الكاشير — محتاج موافقة مدير برقمه السري" : "المبلغ فوق حدك — محتاج موافقة مدير برقمه السري");
}
/** موافقة فوق الحد بموافق حقيقي متفحص في قاعدة البيانات: نشط، مدير/مالك
 *  (والمدير نفسه موافقه المالك)، مش الفاعل، رقمه مبدّل، ونطاق فرعه يغطي العملية. */
async function verifyApprover(tx: Tx, actor: Actor, amountPiasters: number, capPiasters: number,
  approved?: boolean, managerId?: string, branchId?: string | null): Promise<string | null> {
  if (actor.role === "OWNER" || amountPiasters <= capPiasters) return null;
  assertManagerApproval(actor, amountPiasters, capPiasters, approved, managerId);
  const approver = await tx.user.findUnique({ where: { id: managerId! } });
  if (!approver || !approver.active || approver.mustChangePin || approver.id === actor.id
      || (approver.role !== "OWNER" && approver.role !== "ADMIN"))
    throw new Error("موافقة المدير مش سليمة — الموافق لازم يكون مدير نشط غيرك");
  if (actor.role === "ADMIN" && approver.role !== "OWNER")
    throw new Error("المدير فوق حده موافقة المالك بس");
  if (branchId && approver.role !== "OWNER" && approver.branchId && approver.branchId !== branchId)
    throw new Error("المدير الموافق من فرع تاني");
  return approver.id;
}
/** مفتاح عدم تكرار عام جوه نفس الـtransaction: بيرجع entityId الموجود
 *  لو العملية اتعملت قبل كده بنفس المحتوى، ويرفض نفس المفتاح بمحتوى تاني. */
async function claimIdempotency(tx: Tx, actor: Actor, operation: string,
  key: string | undefined, payload: unknown): Promise<string | null> {
  if (!key) return null;
  if (typeof key !== "string" || key.length < 4 || key.length > 128)
    throw new Error("مفتاح عدم التكرار مش سليم");
  const hash = payloadHashOf(payload);
  const existing = await tx.idempotencyRecord.findUnique({
    where: { actorId_operation_key: { actorId: actor.id, operation, key } } });
  if (existing) {
    assertSamePayload(existing.payloadHash, hash, "العملية");
    return existing.entityId ?? "";
  }
  await tx.idempotencyRecord.create({
    data: { actorId: actor.id, operation, key, payloadHash: hash } });
  return null;
}
async function bindIdempotency(tx: Tx, actor: Actor, operation: string,
  key: string | undefined, entityId: string) {
  if (!key) return;
  await tx.idempotencyRecord.updateMany({
    where: { actorId: actor.id, operation, key }, data: { entityId } });
}
/** سطر دفتر كاش — الكاش بس. shiftId صريح دايمًا: رقم وردية = درجها،
 *  وnull = حساب كاش الفرع (خزنة الفرع) اللي بيتحسب في رصيد كاش الفرع
 *  في الـsnapshot ومش بيضيع يتيم ولا بيتلزق في وردية كاشير غيره. */
async function recordCash(tx: Tx, input: {
  branchId: string; shiftId: string | null; kind: string; amountPiasters: number;
  method?: string; refType?: string; refId?: string; actorId: string; note?: string;
}) {
  if ((input.method ?? "CASH") !== "CASH" || input.amountPiasters === 0) return;
  await tx.cashMovement.create({ data: {
    branchId: input.branchId, shiftId: input.shiftId ?? null, kind: input.kind,
    amountPiasters: input.amountPiasters, method: "CASH",
    refType: input.refType ?? null, refId: input.refId ?? null,
    note: input.note?.slice(0, 200) ?? null, actorId: input.actorId } });
}
/** خروج كاش بأرضية درج: الجزء اللي في درج الوردية فعلًا بيتنسب لها
 *  لحد ما يصفّر، والباقي (من خزنة الفرع) حركة shiftId=null على حساب
 *  كاش الفرع — المتوقع ما يقلبش سالب ولا الفرق يتلبس للكاشير،
 *  والإجمالي في الـsnapshot بيطابق الكاش الخارج كله. الإيداع/
 *  المسحوبات الصريحة من الدرج بس هي اللي بتترفض فوق اللي فيه
 *  (assertDrawerFloor) لأن مصدرها الدرج نفسه بالتعريف. */
async function recordCashOut(tx: Tx, input: {
  branchId: string; shiftId: string | null; kind: string; amountOutPiasters: number;
  method?: string; refType?: string; refId?: string; actorId: string; note?: string;
}) {
  if ((input.method ?? "CASH") !== "CASH" || input.amountOutPiasters <= 0) return;
  let shiftPart = 0;
  if (input.shiftId) {
    const agg = await tx.cashMovement.aggregate({
      where: { shiftId: input.shiftId }, _sum: { amountPiasters: true } });
    shiftPart = Math.min(input.amountOutPiasters,
      Math.max(0, agg._sum.amountPiasters ?? 0));
  }
  if (shiftPart > 0)
    await recordCash(tx, { ...input, shiftId: input.shiftId,
      amountPiasters: -shiftPart });
  const rest = input.amountOutPiasters - shiftPart;
  if (rest > 0)
    await recordCash(tx, { ...input, shiftId: null, amountPiasters: -rest,
      note: input.note ?? "باقي خروج كاش من خزنة الفرع فوق اللي في الدرج" });
}
/** وردية الدرج لعملية كاش بنوعين صريحين:
 *  required=true: حركة درج فيزيائية (عربون/رد/إيداع) — الكاشير ورديته
 *  هو بس، والإدارة بتسجل في درج الفرع المفتوح فعليًا (الفلوس خرجت منه
 *  ومتوثقة باسم الفاعل في التدقيق، فالعدّ بيطابق ومفيش لوم صامت).
 *  required=false: عملية مالية إدارية (مورد/سلفة/مرتب/مصروف إدارة) —
 *  وردية الفاعل نفسه لو مفتوحة، وإلا حساب كاش الفرع (null). عمرها ما
 *  بتتلزق في وردية كاشير تاني فيتغير متوقعه من غير ما يعرف. */
async function drawerShift(tx: Tx, actor: Actor, branchId: string,
  required = true): Promise<{ id: string } | null> {
  const own = await tx.shift.findFirst({
    where: { branchId, userId: actor.id, status: "OPEN" }, orderBy: { openedAt: "desc" } });
  if (own) return own;
  if (actor.role === "CASHIER")
    throw new Error("افتح وردية في فرعك الأول قبل حركة الكاش دي");
  if (!required) return null; // حساب كاش الفرع — بيتحسب لوحده
  return tx.shift.findFirst({ where: { branchId, status: "OPEN" }, orderBy: { openedAt: "desc" } });
}
/** استرجاع نقاط على مرتجع: النقط اللي لسه مع العميل بتتخصم من رصيده
 *  والتزامها، واللي اتبدلت خلاص برصيد بتتخصم من رصيد العميل نفسه
 *  (ممكن ينزل تحت الصفر لو صرفه — بيبقى مديونية بتتغطى من أي رصيد
 *  جاي). كده العميل ما يحتفظش بقيمة النقط بعد ما رجّع الشراء. */
async function clawbackLoyalty(t: Tx, input: {
  customerId: string; points: number; refType: string; refId: string; actorId: string;
}) {
  if (input.points <= 0) return;
  const customer = await t.customer.findUnique({ where: { id: input.customerId } });
  if (!customer) return;
  const fromPoints = Math.min(input.points, Math.max(0, customer.points));
  const fromCreditPoints = input.points - fromPoints;
  const liabilityValue = pointsValuePiasters(fromPoints);
  const creditValue = pointsValuePiasters(fromCreditPoints);
  await t.customer.update({ where: { id: customer.id }, data: {
    points: { decrement: fromPoints },
    creditPiasters: { decrement: creditValue } } });
  await t.loyaltyTransaction.create({ data: {
    customerId: customer.id, kind: "CLAWBACK", points: -input.points,
    valuePiasters: pointsValuePiasters(input.points),
    refType: input.refType, refId: input.refId,
    note: "استرجاع نقاط على مرتجع", createdById: input.actorId } });
  const lines = [];
  if (liabilityValue > 0) lines.push({ account: ACC.loyaltyLiability,
    debitPiasters: liabilityValue, creditPiasters: 0 });
  if (creditValue > 0) lines.push({ account: ACC.customerCredit,
    debitPiasters: creditValue, creditPiasters: 0 });
  lines.push({ account: ACC.loyaltyExpense, debitPiasters: 0,
    creditPiasters: liabilityValue + creditValue });
  await postJournal(t, input.actorId, input.refId,
    { source: "loyalty-clawback", summary: "استرجاع نقاط ولاء على مرتجع", lines });
}
/** كمية محجوزة لطلبات توصيل مفتوحة لسه ما خرجتش — البيع ما ياكلهاش. */
async function reservedQty(tx: Tx, branchId: string, productId: string,
  excludeOrderId?: string, excludeCakeId?: string): Promise<number> {
  const lines = await tx.deliveryLine.findMany({
    where: { productId, order: { branchId, status: { in: ["NEW", "PREPARING"] },
      ...(excludeOrderId ? { id: { not: excludeOrderId } } : {}) } },
    select: { qtyMilli: true } });
  const cakeAgg = await tx.cakeOrder.aggregate({
    where: { branchId, productId, status: { in: ["NEW", "PREP", "READY"] },
      ...(excludeCakeId ? { id: { not: excludeCakeId } } : {}) },
    _sum: { qtyMilli: true } });
  return lines.reduce((a, l) => a + l.qtyMilli, 0) + (cakeAgg._sum.qtyMilli ?? 0);
}
async function availableQty(tx: Tx, branchId: string, productId: string): Promise<number> {
  const agg = await tx.inventoryBatch.aggregate({
    where: { branchId, productId, qtyMilli: { gt: 0 },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    _sum: { qtyMilli: true } });
  // reservedQty شاملة تورت مفتوحة مربوطة بصنف جاهز — متوعّد بيها لزبون.
  return (agg._sum.qtyMilli ?? 0) - await reservedQty(tx, branchId, productId);
}
/** فرع لازم يكون موجود ونشط قبل أي حركة مخزون/فلوس عليه. */
async function assertActiveBranch(tx: Tx, branchId: string) {
  const branch = await tx.branch.findUnique({ where: { id: branchId } });
  if (!branch || !branch.active) throw new Error("الفرع مش موجود أو متوقف");
}

/** كود تسلسلي ما يتصادمش مع أكواد مزروعة بإزاحة (seed بيبدأ من رقم مش
 *  count+1): نبدأ من count+1 ونزوّد لحد ما نلاقي كود مش مستخدم.
 *  serializeLedger بيخلي الفحص والإنشاء متسلسلين على Postgres. */
type CodeModel = {
  count: () => Promise<number>;
  findUnique: (args: { where: { code: string } }) => Promise<unknown>;
};
async function nextCode(tx: Tx, prefix: string, model: CodeModel): Promise<string> {
  await serializeLedger(tx); // Postgres: الكود ما يتصادمش بين فرعين
  let n = (await model.count()) + 1;
  while (await model.findUnique({ where: { code: `${prefix}-${n}` } })) n++;
  return `${prefix}-${n}`;
}

export interface FefoDeduction { costPiasters: number;
  allocations: { batchId: string; qtyMilli: number; costPiasters: number;
    unitCostPiasters: number; expiresAt: Date | null }[] }
/** خصم FEFO من تشغيلات مخزون فرع + سطر دفتر حركة لكل تشغيلة،
 *  وبيرد التخصيصات بصلاحية وتكلفة كل تشغيلة (تحويل/مرتجع بيحتاجوها). */
async function deductFefoAlloc(tx: Tx, input: {
  branchId: string; productId?: string; ingredientId?: string; qtyMilli: number;
  kind: string; refType: string; refId: string; actorId: string; reason?: string; allowExpired?: boolean;
}): Promise<FefoDeduction> {
  const batches = await tx.inventoryBatch.findMany({
    where: {
      branchId: input.branchId, qtyMilli: { gt: 0 },
      // المنتهي ما يتباعش ولا يتحول ولا يدخل إنتاج؛ يتشال هالك/تسوية بس.
      ...(input.allowExpired ? {} : { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }),
      ...(input.productId ? { productId: input.productId } : { ingredientId: input.ingredientId }),
    },
    orderBy: [{ expiresAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
  });
  let allocations;
  try {
    allocations = allocateFefo(batches, input.qtyMilli);
  } catch {
    throw new Error("المخزون مش كفاية في الفرع ده للكمية دي");
  }
  const byId = new Map(batches.map((b) => [b.id, b]));
  let cost = 0;
  const out: FefoDeduction["allocations"] = [];
  for (const a of allocations) {
    const batch = byId.get(a.batchId)!;
    // آخر خصم من التشغيلة بياخد تكلفتها المتبقية بالظبط — تقريب الوحدة
    // ما يسيبش قرش يتيم في الدفاتر ولا يخترع تكلفة.
    const allocCost = a.qtyMilli === batch.qtyMilli && batch.totalCostPiasters > 0
      ? Math.max(0, batch.totalCostPiasters - batch.consumedCostPiasters)
      : a.costPiasters;
    const dec = await tx.inventoryBatch.updateMany({ where: { id: a.batchId, qtyMilli: { gte: a.qtyMilli } },
      data: { qtyMilli: { decrement: a.qtyMilli }, consumedCostPiasters: { increment: allocCost } } });
    if (dec.count !== 1) throw new Error("المخزون اتغيّر في نفس اللحظة — حاول تاني");
    a.costPiasters = allocCost;
    await tx.stockMovement.create({
      data: {
        branchId: input.branchId, inventoryBatchId: a.batchId,
        productId: input.productId ?? null, ingredientId: input.ingredientId ?? null,
        kind: input.kind, qtyMilli: -a.qtyMilli, costPiasters: allocCost,
        refType: input.refType, refId: input.refId,
        reason: input.reason ?? null, actorId: input.actorId,
      },
    });
    cost += a.costPiasters;
    out.push({ batchId: a.batchId, qtyMilli: a.qtyMilli, costPiasters: a.costPiasters,
      unitCostPiasters: byId.get(a.batchId)?.unitCostPiasters ?? 0,
      expiresAt: byId.get(a.batchId)?.expiresAt ?? null });
  }
  return { costPiasters: cost, allocations: out };
}
async function deductFefo(tx: Tx, input: Parameters<typeof deductFefoAlloc>[1]): Promise<number> {
  return (await deductFefoAlloc(tx, input)).costPiasters;
}

/* ================= البيع (أونلاين وأوفلاين بنفس الطريق) ================= */
export interface CreateSaleInput extends QueuedSale { offline?: boolean; heldInvoiceId?: string;
  /** تقدم سلسلة أوفلاين جوه transaction البيع نفسه: الفاتورة وتقدم
   *  السلسلة بيحصلاوا معًا أو ما يحصلوش — مفيش فاتورة اتسجلت والسلسلة
   *  واقفة (تتقفل اللي بعدها) ولا سلسلة تقدمت من غير فاتورة. */
  chainAdvance?: { deviceKeyId: string; prevHash: string; queueHash: string };
  /** تخفيض آخر يوم بقاعدة مالك (ops.markdown.*) — سبب إجباري ويتسجل في السطر */
  markdownBps?: number; markdownReason?: string;
  /** تصريح موافقة مدير على الخصم: بيُستهلك جوه transaction البيع نفسه،
   *  فلو البيع وقع (مخزون/رصيد) الموافقة ما بتتحرقش. */ discountGrantId?: string }

const CHAIN_RACE = "سلسلة الطابور اتحركت في نفس اللحظة — أعد المزامنة";
async function advanceChainInTx(t: Tx, actor: Actor,
  ca: NonNullable<CreateSaleInput["chainAdvance"]>) {
  const adv = await t.deviceKey.updateMany({
    where: { id: ca.deviceKeyId, userId: actor.id, revokedAt: null,
      lastQueueHash: { in: [ca.prevHash, ca.queueHash] } },
    data: { lastQueueHash: ca.queueHash } });
  if (adv.count !== 1) throw new Error(CHAIN_RACE);
}
export async function createSale(client: PrismaClient, actor: Actor, input: CreateSaleInput) {
  guard(actor, "sale.create");
  assertBranch(actor, input.branchId);
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 100) throw new Error("الفاتورة فاضية أو كبيرة زيادة");
  if (!input.idempotencyKey || input.idempotencyKey.length > 128) throw new Error("مفتاح عدم التكرار ناقص");
  if (!["CASH", "CARD", "WALLET", "SPLIT", "CREDIT"].includes(input.paymentMethod)) throw new Error("طريقة دفع مش معروفة");
  assertDiscountAllowed(actor.role, input.discountBps ?? 0, !!input.discountApproved);
  // خصم فوق حد البائع: موافقة مدير بعينه متسجلة، والمدير مش البائع نفسه.
  if ((input.discountBps ?? 0) > (DISCOUNT_CAP_BPS[actor.role] ?? 0)
      && (!input.discountApproved || !input.discountManagerId || input.discountManagerId === actor.id))
    throw new Error("الخصم ده أكبر من حدك — محتاج رقم مدير غيرك وموافقته بتتسجل باسمه");
  nonNegInt(input.paidPiasters, "المستلم مش سليم");
  for (const l of input.lines) { qtyInt(l.qtyMilli);
    if (typeof l.productId !== "string" || !l.productId || l.productId.length > 64)
      throw new Error("صنف مش سليم"); }
  if (input.payments) for (const x of input.payments) posInt(x.amountPiasters, "دفعة مش سليمة");
  if (!input.offline && input.clientCreatedAt) {
    const ct = new Date(input.clientCreatedAt).getTime();
    if (!Number.isFinite(ct) || ct > Date.now() + 3600_000 || ct < Date.now() - 86400_000)
      throw new Error("وقت الفاتورة مش منطقي");
  }
  // دمج سطور نفس الصنف: سطر واحد لكل صنف في الفاتورة والحجز والتكلفة
  {
    const merged = new Map<string, CreateSaleInput["lines"][number]>();
    for (const l of input.lines) {
      const prev = merged.get(l.productId);
      if (prev) { prev.qtyMilli += l.qtyMilli; qtyInt(prev.qtyMilli); }
      else merged.set(l.productId, { ...l });
    }
    input = { ...input, lines: [...merged.values()] };
  }
  const payloadHash = payloadHashOf({
    branchId: input.branchId, userId: actor.id, paymentMethod: input.paymentMethod,
    paidPiasters: input.paidPiasters, discountBps: input.discountBps ?? 0, markdownBps: input.markdownBps ?? 0, markdownReason: input.markdownReason ?? null,
    customerId: input.customerId ?? null,
    payments: [...(input.payments ?? [])].sort((a, b) => a.method.localeCompare(b.method)),
    lines: [...input.lines].map((l) => ({ productId: l.productId, qtyMilli: l.qtyMilli,
      unitPricePiasters: (l as { unitPricePiasters?: number }).unitPricePiasters ?? null }))
      .sort((a, b) => a.productId.localeCompare(b.productId) || a.qtyMilli - b.qtyMilli),
    // وقت الإنشاء جزء من المحتوى أوفلاين بس (بيحدد السعر والوردية)؛ أونلاين
    // هو وقت المحاولة وإعادة نفس المفتاح بوقت جديد لازم ترجع duplicate.
    // وموافق الخصم تفويض مش محتوى — إعادة من غيره ما تترفضش كمختلفة.
    clientCreatedAt: input.offline ? input.clientCreatedAt ?? null : null,
    offline: !!input.offline,
    heldInvoiceId: input.heldInvoiceId ?? null,
  });
  // إعادة إرسال نفس المفتاح بنفس المحتوى = نفس الفاتورة، من غير خصم تاني.
  const existing = await client.sale.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (existing) {
    if (existing.branchId !== input.branchId || existing.userId !== actor.id) throw new Error("مفتاح الفاتورة مستخدم قبل كده");
    assertSamePayload(existing.payloadHash, payloadHash, "الفاتورة");
    // مكررة أوفلاين: السلسلة تتقدم ذريًا برضه (كراش بعد تسجيل الفاتورة
    // وقبل تقدم السلسلة ما يقفلش الطابور للأبد).
    if (input.chainAdvance) {
      const ca = input.chainAdvance;
      await client.$transaction(async (tx) => advanceChainInTx(tx as unknown as Tx, actor, ca));
    }
    return { sale: existing, duplicate: true };
  }

  try {
  return await client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t); // بيعين متوازيين ما ياكلوا حجز/مخزون بعض على Postgres
    const dup = await t.sale.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (dup) {
      if (dup.branchId !== input.branchId || dup.userId !== actor.id) throw new Error("مفتاح الفاتورة مستخدم قبل كده");
      assertSamePayload(dup.payloadHash, payloadHash, "الفاتورة");
      if (input.chainAdvance) await advanceChainInTx(t, actor, input.chainAdvance);
      return { sale: dup, duplicate: true };
    }

    const branch = await t.branch.findUnique({ where: { id: input.branchId } });
    if (!branch || !branch.active) throw new Error("الفرع مش موجود أو متوقف");
    const products = await t.product.findMany({ where: { id: { in: input.lines.map((l) => l.productId) }, active: true } });
    if (products.length !== new Set(input.lines.map((l) => l.productId)).size) throw new Error("في صنف مش موجود أو متوقف");
    for (const l of input.lines) {
      const prod = products.find((p) => p.id === l.productId)!;
      assertWholeUnits(prod.sellBy, l.qtyMilli, prod.name);
      // الحجز: مخزون طلبات التوصيل المفتوحة مش متاح للبيع على الكاونتر
      if (!input.offline && await availableQty(t, input.branchId, l.productId) < l.qtyMilli)
        throw new Error(`المخزون مش كفاية من ${prod.name} للكمية دي (فيه محجوز لتوصيل)`);
    }
    if ((input.discountBps ?? 0) > (DISCOUNT_CAP_BPS[actor.role] ?? 0))
      await verifyApprover(t, actor, 1, 0, input.discountApproved, input.discountManagerId, input.branchId);
    const priceOf = new Map(products.map((p) => [p.id, p.pricePiasters]));
    if (input.offline) for (const l of input.lines) {
      const snap = (l as { unitPricePiasters?: number }).unitPricePiasters;
      if (snap !== undefined) { posInt(snap, "سعر أوفلاين مش سليم");
        // سعر وقت إنشاء الفاتورة على الجهاز من تاريخ الأسعار — مش نطاق
        // واسع يسمح بتخفيض مخترع، ومش سعر النهاردة لو اتغيّر بعد البيع.
        const ct = input.clientCreatedAt ? new Date(input.clientCreatedAt) : new Date();
        const hist = await t.productPriceHistory.findFirst({
          where: { productId: l.productId, effectiveAt: { lte: ct } },
          orderBy: [{ effectiveAt: "desc" }, { id: "desc" }] });
        if (hist) {
          if (snap !== hist.pricePiasters)
            throw new Error("سعر أوفلاين مش مطابق لسعر وقت البيع — مراجعة بشرية قبل المزامنة");
        } else {
          // بلا تاريخ أسعار: سعر الكتالوج الخادمي بالحرف أو مراجعة —
          // مفيش ±١٠٪ صامت يسمح بتخفيض مخترع على الجهاز
          const catalog = priceOf.get(l.productId)!;
          if (snap !== catalog)
            throw new Error("سعر أوفلاين مش مطابق لسعر الكتالوج ومفيش تاريخ أسعار — مراجعة بشرية قبل المزامنة");
        }
        priceOf.set(l.productId, snap); }
    }
    // تارة الوزن + تخفيض آخر يوم بقاعدة مالك
    const tareByProduct = new Map<string, number>();
    for (const l of input.lines) {
      const prod = products.find((x) => x.id === l.productId)!;
      if (prod.sellBy === "WEIGHT" && prod.tareGrams > 0) {
        const net = netWeightAfterTare(l.qtyMilli, prod.tareGrams);
        if (net.netQtyMilli <= 0) throw new Error(`وزن ${prod.name} بعد خصم التارة صفر — راجع الوزن`);
        tareByProduct.set(l.productId, prod.tareGrams);
        l.qtyMilli = net.netQtyMilli;
      }
    }
    if ((input.markdownBps ?? 0) > 0) {
      if (!Number.isInteger(input.markdownBps) || input.markdownBps! > 9000
          || !input.markdownReason?.trim())
        throw new Error("تخفيض آخر يوم محتاج نسبة سليمة وسبب");
      const md = await t.setting.findMany({ where: { key: { in:
        ["ops.markdown.maxBps", "ops.markdown.startHourCairo"] } } });
      const maxBps = Number(md.find((x) => x.key === "ops.markdown.maxBps")?.value);
      const startHour = Number(md.find((x) => x.key === "ops.markdown.startHourCairo")?.value);
      if (!Number.isFinite(maxBps) || maxBps <= 0)
        throw new Error("قاعدة تخفيض آخر يوم مش مضبوطة من المالك — التخفيض مرفوض");
      if (input.markdownBps! > maxBps)
        throw new Error("التخفيض فوق حد قاعدة المالك");
      if (Number.isFinite(startHour) && startHour >= 0 && startHour <= 23) {
        const when = input.clientCreatedAt ? new Date(input.clientCreatedAt) : new Date();
        const hour = Number(new Intl.DateTimeFormat("en-GB", {
          timeZone: "Africa/Cairo", hour: "2-digit", hourCycle: "h23" }).format(when));
        if (hour < startHour)
          throw new Error("تخفيض آخر يوم لسه ما بدأش حسب قاعدة المالك");
      }
      // التخفيض على سطور قرب الانتهاء بس (تشغيلة بتنتهي خلال يومين)
      const soon = new Date(Date.now() + 2 * 86400000);
      const eligible = new Set<string>();
      for (const l of input.lines) {
        const batch = await t.inventoryBatch.findFirst({ where: {
          branchId: input.branchId, productId: l.productId, qtyMilli: { gt: 0 },
          expiresAt: { not: null, lte: soon } }, select: { id: true } });
        if (batch) eligible.add(l.productId);
      }
      if (!eligible.size)
        throw new Error("مفيش صنف في الفاتورة قرب الانتهاء — تخفيض آخر يوم مش منطبق");
      for (const [pid, price] of priceOf) if (eligible.has(pid))
        priceOf.set(pid, Math.max(1, Math.round(price * (10000 - input.markdownBps!) / 10000)));
    }
    const gross = saleTotals(
      input.lines.map((l) => ({ ...l, unitPricePiasters: priceOf.get(l.productId)! })),
      input.paidPiasters,
    );
    if (gross.totalPiasters > MAX_MONEY_PIASTERS) throw new Error("إجمالي الفاتورة أكبر من حد العملية الواحدة");
    const disc = discountFor(gross.totalPiasters, input.discountBps ?? 0);
    const totals = { ...gross, subtotalPiasters: gross.totalPiasters, discountPiasters: disc.discountPiasters, totalPiasters: disc.totalPiasters };
    const payments = input.payments?.length ? input.payments : [{ method: input.paymentMethod === "SPLIT" ? "CASH" : input.paymentMethod, amountPiasters: totals.totalPiasters }];
    if (input.paymentMethod === "SPLIT" && payments.length < 2) throw new Error("الدفع المقسم محتاج دفعتين على الأقل");
    if (input.paymentMethod !== "SPLIT" && (payments.length !== 1 || payments[0].method !== input.paymentMethod))
      throw new Error("طريقة الدفع مش مطابقة للدفعات");
    const split = validateSplit(totals.totalPiasters, payments, input.paymentMethod === "CASH" || payments.some(x=>x.method==="CASH") ? input.paidPiasters : (payments.find(x=>x.method==="CASH")?.amountPiasters ?? 0));
    if (input.paymentMethod === "CASH" && input.paidPiasters < totals.totalPiasters) throw new Error("المستلم أقل من الإجمالي");
    const creditPiasters = payments.find((x) => x.method === "CREDIT")?.amountPiasters ?? 0;
    if (creditPiasters > 0 && !input.customerId)
      throw new Error("الدفع برصيد عميل محتاج عميل متسجل على الفاتورة");
    let customer = null;
    if (input.customerId) {
      customer = await t.customer.findUnique({ where: { id: input.customerId } });
      if (!customer || !customer.active) throw new Error("العميل مش موجود أو متوقف");
      if (actor.branchId && actor.role !== "OWNER" && customer.branchId && customer.branchId !== input.branchId)
        throw new Error("العميل ده مسجل في فرع تاني");
      if (creditPiasters > customer.creditPiasters)
        throw new Error(`رصيد العميل ${customer.creditPiasters / 100} ج أقل من دفعة الرصيد`);
    }

    // نسبة الوردية:
    // - أونلاين: وردية البائع المفتوحة دلوقتي، والكاشير من غيرها ما يبيعش.
    // - أوفلاين: الوردية اللي كانت مفتوحة وقت إنشاء الفاتورة على الجهاز
    //   (clientCreatedAt) وبس لو لسه مفتوحة وقت المزامنة — كاشها لسه في
    //   درجها والعدّ هيطابق. لو اتقفلت خلاص (أو ما كانتش فيه وردية
    //   وقتها) الفاتورة بتتسجل shiftId=null وكاشها حركة على حساب كاش
    //   الفرع: ما بيضيعش، وما بيتلزقش في وردية النهاردة فيعمل فرق كاذب
    //   على كاشيرها، وما بيرجعش يفتح حساب وردية اتقفلت واتعدّت.
    let shift: { id: string } | null = null;
    const ct = input.offline && input.clientCreatedAt
      ? new Date(input.clientCreatedAt) : null;
    if (ct && !Number.isNaN(ct.getTime())) {
      const historical = await t.shift.findFirst({
        where: { branchId: input.branchId, userId: actor.id, openedAt: { lte: ct },
          OR: [{ closedAt: null }, { closedAt: { gte: ct } }] },
        orderBy: { openedAt: "desc" },
      });
      shift = historical && historical.status === "OPEN" ? historical : null;
    } else {
      shift = await t.shift.findFirst({
        where: { branchId: input.branchId, userId: actor.id, status: "OPEN" },
        orderBy: { openedAt: "desc" },
      });
      if (!shift && actor.role === "CASHIER" && !input.offline)
        throw new Error("افتح وردية في فرعك الأول قبل البيع");
    }
    const code = await nextCode(t, "فاتورة", t.sale);
    const sale = await t.sale.create({
      data: {
        code, branchId: input.branchId, userId: actor.id, shiftId: shift?.id ?? null,
        customerId: input.customerId ?? null, payloadHash,
        paymentMethod: payments.length > 1 ? "SPLIT" : payments[0].method,
        subtotalPiasters: totals.subtotalPiasters, discountPiasters: totals.discountPiasters,
        discountBps: input.discountBps ?? 0,
        discountById: totals.discountPiasters ? (input.discountManagerId ?? actor.id) : null,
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
          tareGrams: tareByProduct.get(l.productId) ?? 0,
          markdownBps: input.markdownBps ?? 0,
          markdownReason: (input.markdownBps ?? 0) > 0
            ? input.markdownReason!.trim().slice(0, 200) : null,
        },
      });
    }
    for (const pay of payments) await t.salePayment.create({ data: { saleId: sale.id, method: pay.method, amountPiasters: pay.amountPiasters } });
    const updated = await t.sale.update({ where: { id: sale.id }, data: { costPiasters: cost } });
    await postJournal(t, actor.id, sale.id, splitSaleJournal(totals.subtotalPiasters, totals.discountPiasters, cost, payments));
    if (customer) {
      // صرف الرصيد خصم مشروط — ما ينزلش تحت الصفر لو عمليتين في نفس اللحظة.
      if (creditPiasters > 0) {
        const dec = await t.customer.updateMany({
          where: { id: customer.id, creditPiasters: { gte: creditPiasters } },
          data: { creditPiasters: { decrement: creditPiasters } } });
        if (dec.count !== 1) throw new Error("رصيد العميل اتغيّر في نفس اللحظة — حاول تاني");
      }
      // نقاط على الجزء المدفوع فعليًا (مش على صرف الرصيد نفسه — مفيش لفّة).
      const points = pointsForSpend(Math.max(0, totals.totalPiasters - creditPiasters));
      await t.customer.update({ where: { id: customer.id }, data: {
        points: { increment: points }, visits: { increment: 1 },
        spentPiasters: { increment: totals.totalPiasters }, lastVisitAt: new Date(),
        ...(customer.branchId ? {} : { branchId: input.branchId }) } });
      if (points > 0) {
        await t.loyaltyTransaction.create({ data: {
          customerId: customer.id, kind: "EARN", points,
          valuePiasters: pointsValuePiasters(points),
          refType: "Sale", refId: sale.id, createdById: actor.id } });
        await postJournal(t, actor.id, sale.id, loyaltyEarnJournal(pointsValuePiasters(points)));
      }
    }
    if (input.heldInvoiceId) {
      // المعلقة بتتستهلك بنجاح البيع بس وبنفس شروط استدعائها بالحرف:
      // صاحبها (أو إدارة)، لسه سارية، نفس السطور والكميات والخصم،
      // وبنفس أسعار وقت التعليق — تعديل سلة أو سعر اتغيّر أو معلقة
      // كاشير تاني في نفس الفرع ما بتتستهلكش صامتة تحت بيع تاني.
      const held = await t.heldInvoice.findUnique({ where: { id: input.heldInvoiceId } });
      if (!held || held.status !== "HELD" || held.branchId !== input.branchId)
        throw new Error("الفاتورة المعلقة اتستهلكت أو مش في الفرع ده");
      if (held.userId !== actor.id && actor.role !== "OWNER" && actor.role !== "ADMIN")
        throw new Error("دي فاتورة معلقة بتاعة كاشير تاني — ما بتتقفلش تحت بيعك");
      if (held.expiresAt && held.expiresAt.getTime() < Date.now())
        throw new Error("الفاتورة المعلقة انتهت — اعمل فاتورة جديدة بالأسعار الحالية");
      const heldCart = JSON.parse(held.cartJson) as Record<string, number>;
      const saleCart = Object.fromEntries(input.lines.map((l) => [l.productId, l.qtyMilli]));
      const sameCart = Object.keys(heldCart).length === Object.keys(saleCart).length
        && Object.entries(heldCart).every(([id, q]) => saleCart[id] === q
          || saleCart[id] + (tareByProduct.get(id) ?? 0) === q);
      if (!sameCart || held.discountBps !== (input.discountBps ?? 0))
        throw new Error("السلة اتعدلت بعد استدعاء المعلقة — علّقها من جديد أو بيع من غير ما تقفل المعلقة");
      const snapshot = held.priceSnapshotJson
        ? JSON.parse(held.priceSnapshotJson) as Record<string, number> : {};
      for (const l of input.lines) {
        const heldPrice = snapshot[l.productId];
        if (heldPrice !== undefined && heldPrice !== priceOf.get(l.productId))
          throw new Error("سعر صنف في المعلقة اتغيّر من وقت التعليق — راجع الفاتورة بالأسعار الحالية قبل البيع");
      }
      const heldClaim = await t.heldInvoice.updateMany({
        where: { id: input.heldInvoiceId, status: "HELD", branchId: input.branchId },
        data: { status: "RECALLED", recalledAt: new Date() } });
      if (heldClaim.count !== 1) throw new Error("الفاتورة المعلقة اتستهلكت أو مش في الفرع ده");
    }
    if (input.discountGrantId) {
      const claim = await t.stepUpGrant.updateMany({
        where: { id: input.discountGrantId, userId: actor.id, action: "sale-discount",
          usedAt: null, expiresAt: { gt: new Date() },
          ...(input.discountManagerId ? { approvedById: input.discountManagerId } : {}) },
        data: { usedAt: new Date() } });
      if (claim.count !== 1)
        throw new Error("موافقة المدير انتهت — دخّل رقمه تاني");
    }
    const cashIn = payments.find((x) => x.method === "CASH")?.amountPiasters ?? 0;
    await recordCash(t, { branchId: input.branchId, shiftId: shift?.id ?? null,
      kind: "SALE", amountPiasters: cashIn, refType: "Sale", refId: sale.id, actorId: actor.id });
    if (input.chainAdvance) await advanceChainInTx(t, actor, input.chainAdvance);
    await writeAudit(t, {
      actorId: actor.id, action: input.offline ? "sale.sync" : "sale.create", entity: "Sale", entityId: sale.id,
      summary: `${code} إجمالي ${totals.totalPiasters / 100} ج${creditPiasters ? ` منها رصيد عميل ${creditPiasters / 100} ج` : ""}${input.offline ? " (أوفلاين)" : ""}`,
    });
    return { sale: updated, duplicate: false };
  });
  } catch (e) {
    // محاولة بيع اترفضت لنقص مخزون = نفاد مسجل مرقّب يدخل سلسلة
    // الطلب — بلا ازدواج بمفتاح الفاتورة، وفشل التسجيل ما يغيرش الرفض
    if (e instanceof Error && e.message.includes("المخزون مش كفاية")) {
      const avail = await client.inventoryBatch.groupBy({
        by: ["productId"], where: { branchId: input.branchId, qtyMilli: { gt: 0 },
          productId: { in: input.lines.map((l) => l.productId) },
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        _sum: { qtyMilli: true } }).catch(() => []);
      const availOf = new Map(avail.map((a) => [a.productId, a._sum.qtyMilli ?? 0]));
      for (const l of input.lines.filter((x) => (availOf.get(x.productId) ?? 0) < x.qtyMilli))
        await client.stockoutEvent.upsert({
          where: { idempotencyKey: `rej:${input.idempotencyKey}:${l.productId}` },
          create: { branchId: input.branchId, productId: l.productId,
            qtyMilli: l.qtyMilli, source: "REJECTED_SALE", censored: true,
            actorId: actor.id,
            idempotencyKey: `rej:${input.idempotencyKey}:${l.productId}` },
          update: {} }).catch(() => undefined);
    }
    throw e;
  }
}

/** مزامنة طابور الأوفلاين + dead-letter:
 *  فاتورة مسمومة ما تقفلش السلسلة ولا تلف في الجهاز للأبد — بتتسجل
 *  SyncDeadLetter لمراجعة بشرية (إعادة/استبعاد من الإعدادات)، والجهاز
 *  بيشيلها من طابوره. السلسلة بتتقدم بس لو التوقيع والبصمة سليمين
 *  (فاتورة حقيقية من الجهاز حتى لو شغلها اترفض). */
export interface SyncResult { idempotencyKey: string; ok: boolean; duplicate?: boolean; deadLetter?: boolean; error?: string }

/** خطأ آمن يرجع للجهاز/يتخزن: رسايل الدومين العربية بس، وأي خام
 *  (Prisma/SQL/stack) بيبقى رسالة عامة والتفاصيل في لوج الخادم. */
export function safeSyncError(e: unknown): string {
  const msg = e instanceof Error ? e.message : "";
  const isDomain = /[؀-ۿ]/.test(msg) && msg.length <= 240
    && !/prisma|invocation|sql|constraint|unique|foreign|stack|ECONN|ENOENT/i.test(msg);
  if (isDomain) return msg;
  console.error("[almaleka] sync internal error:", e);
  return "حصل خطأ داخلي في المزامنة — الفاتورة لسه في الطابور، حاول تاني";
}

/** ترتيب السلسلة مش ساعة الجهاز: ساعة غلط/اتعدلت ما تقلبش ترتيب
 *  الطابور فتتكسر السلسلة. العمق بيتحسب من روابط prevHash جوه
 *  الدفعة نفسها لكل جهاز، والمستقر عند التساوي ترتيب الوصول. */
export function orderByChain<T extends { deviceKeyId?: string; prevHash?: string; queueHash?: string }>(sales: T[]): T[] {
  const byHash = new Map<string, T>();
  for (const x of sales) if (x?.queueHash) byHash.set(x.queueHash, x);
  const depth = (x: T, seen = new Set<string>()): number => {
    const prev = x?.prevHash ? byHash.get(x.prevHash) : undefined;
    if (!prev || prev === x || seen.has(x.queueHash ?? "")) return 0;
    seen.add(x.queueHash ?? "");
    return 1 + depth(prev, seen);
  };
  return sales.map((x, i) => ({ x, i, d: depth(x) }))
    .sort((a, b) => String(a.x?.deviceKeyId ?? "").localeCompare(String(b.x?.deviceKeyId ?? ""))
      || a.d - b.d || a.i - b.i)
    .map((r) => r.x);
}

/** dead-letter + تقدم السلسلة في transaction واحدة، وللموقّع بس:
 *  قمامة من غير توقيع جهاز سليم ما بتتخزنش ولا بتسمم مراجعة المدير
 *  ولا بتتقدم بيها سلسلة. صاحب الفاتورة الأصلي ثابت، والمستبعدة/
 *  المحلولة نهائية ما بتتفتحش. */
async function recordDeadLetterAndAdvance(client: PrismaClient, actor: Actor,
  s: QueuedSale, error: string, keyId: string): Promise<boolean> {
  try {
  await client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const existing = await t.syncDeadLetter.findUnique({
      where: { idempotencyKey: s.idempotencyKey } });
    if (!existing) {
      await t.syncDeadLetter.create({
        data: { idempotencyKey: s.idempotencyKey, userId: actor.id, branchId: s.branchId ?? null,
          deviceKeyId: s.deviceKeyId ?? null, queueHash: s.queueHash ?? null,
          payloadJson: JSON.stringify(s).slice(0, 100_000),
          error: error.slice(0, 500) } });
    } else if (existing.userId === actor.id && existing.status === "OPEN") {
      await t.syncDeadLetter.update({ where: { id: existing.id },
        data: { error: error.slice(0, 500), attempts: { increment: 1 }, lastSeenAt: new Date() } });
    }
    // فاتورة حقيقية اترفض شغلها: قدّم السلسلة عشان اللي بعدها يعدّي.
    // لو الرأس مش عند prev/queue (سلسلة مقطوعة أصلًا) مفيش تقدم وهمي.
    if (s.queueHash)
      await t.deviceKey.updateMany({
        where: { id: keyId, userId: actor.id,
          lastQueueHash: { in: [s.prevHash ?? "GENESIS", s.queueHash] } },
        data: { lastQueueHash: s.queueHash } });
  });
  return true;
  } catch (e) {
    console.error("[almaleka] dead-letter save failed:", e);
    return false; // الحفظ فشل: الفاتورة تفضل على الجهاز قابلة إعادة
  }
}

export async function syncOfflineSales(client: PrismaClient, actor: Actor, sales: QueuedSale[]): Promise<SyncResult[]> {
  const results: SyncResult[] = [];
  if (!Array.isArray(sales) || sales.length > 200) throw new Error("دفعة المزامنة كبيرة زيادة");
  sales = orderByChain(sales);
  for (const s of sales) {
    let authenticKey: { id: string; lastQueueHash: string } | null = null;
    try {
      if (!s || typeof s !== "object" || typeof s.idempotencyKey !== "string"
          || !s.idempotencyKey || s.idempotencyKey.length > 128
          || !Array.isArray(s.lines) || !s.lines.length || s.lines.length > 100)
        throw new Error("فاتورة أوفلاين مش سليمة الشكل");
      const dup = await client.sale.findUnique({ where: { idempotencyKey: s.idempotencyKey } });
      if (!s.deviceKeyId || !s.signature) throw new Error("فاتورة أوفلاين من غير توقيع جهاز — اترفضت");
      const key = await client.deviceKey.findFirst({ where: { id: s.deviceKeyId, userId: actor.id, revokedAt: null } });
      if (!key) throw new Error("مفتاح الجهاز مش مسجل للمستخدم ده");
      const sigVersion = saleSignatureVersion(s, key.publicJwk);
      if (!sigVersion) throw new Error("توقيع الفاتورة مش سليم — احتمال عبث بالطابور");
      if (!queueHashMatches(s)) throw new Error("بصمة الفاتورة مش سليمة");
      authenticKey = key; // من هنا بس الفاتورة حقيقية: dead-letter وتقدم سلسلة مسموحين
      const chainOk = (s.prevHash ?? "GENESIS") === key.lastQueueHash || s.queueHash === key.lastQueueHash;
      if (!chainOk) throw new Error("سلسلة طابور الأوفلاين مقطوعة — مراجعة بشرية");
      const ct = new Date(s.clientCreatedAt).getTime();
      if (!dup && (!Number.isFinite(ct) || ct > Date.now() + 15 * 60_000 || ct < Date.now() - 14 * 86400_000))
        throw new Error("وقت فاتورة الأوفلاين مش منطقي — مراجعة بشرية");
      if (actor.branchId && actor.role !== "OWNER" && s.branchId !== actor.branchId)
        throw new Error("فاتورة أوفلاين لفرع تاني — اترفضت");
      // تقدم السلسلة جوه transaction البيع (createSale) — مفيش خطوة
      // منفصلة بعدها ممكن تقع وتسيب السلسلة واقفة على فاتورة اتسجلت.
      const r = await createSale(client, actor, { ...s, offline: true, discountApproved: false, discountManagerId: undefined,
        chainAdvance: { deviceKeyId: key.id, prevHash: s.prevHash ?? "GENESIS", queueHash: s.queueHash! },
        // العميل والمعلقة بيعدوا بس لو التوقيع v2 مغطيهم — v1 ما يعرفهمش
        // فما بيتحقنوش، ونقاط العميل ما بتضيعش صامتة في مزامنة v2.
        customerId: sigVersion === 2 ? s.customerId : undefined,
        heldInvoiceId: sigVersion === 2 ? s.heldInvoiceId : undefined,
        markdownBps: sigVersion === 2 ? s.markdownBps : undefined,
        markdownReason: sigVersion === 2 ? s.markdownReason : undefined });
      await client.syncDeadLetter.updateMany({ where: { idempotencyKey: s.idempotencyKey, status: "OPEN" },
        data: { status: "RESOLVED", resolvedAt: new Date(), resolutionNote: "اتزامنت" } }).catch(() => undefined);
      results.push({ idempotencyKey: s.idempotencyKey, ok: true, duplicate: r.duplicate });
    } catch (e) {
      const error = safeSyncError(e);
      const alreadySold = s?.idempotencyKey
        ? await client.sale.findUnique({ where: { idempotencyKey: s.idempotencyKey } }).catch(() => null)
        : null;
      if (alreadySold && authenticKey && alreadySold.userId === actor.id) {
        // الفاتورة موجودة أصلًا (مكررة): مفيش dead-letter، والجهاز يشيلها
        results.push({ idempotencyKey: s.idempotencyKey, ok: true, duplicate: true });
        continue;
      }
      if (e instanceof Error && e.message === CHAIN_RACE) {
        // سباق مزامنة (تاب تاني): الفاتورة سليمة وتفضل في الطابور
        // لإعادة المحاولة — مش dead-letter ولا حذف من الجهاز.
        results.push({ idempotencyKey: s.idempotencyKey, ok: false, error });
        continue;
      }
      if (authenticKey && s?.idempotencyKey) {
        const saved = await recordDeadLetterAndAdvance(client, actor, s, error, authenticKey.id);
        // deadLetter:true بس بعد نجاح الحفظ — فشل الحفظ خطأ قابل إعادة
        // والفاتورة تبقى في طابور الجهاز ما بتتمسحش
        results.push(saved
          ? { idempotencyKey: s.idempotencyKey, ok: false, deadLetter: true, error }
          : { idempotencyKey: s.idempotencyKey, ok: false,
              error: "حفظ الفاتورة المرفوضة فشل — لسه في الطابور، حاول تاني" });
      } else {
        // غير موقّعة/قمامة: رفض بس، من غير تخزين ولا تقدم سلسلة،
        // وبتفضل على الجهاز لاسترداد المفتاح/مراجعة محلية.
        results.push({ idempotencyKey: s?.idempotencyKey ?? "", ok: false, error });
      }
    }
  }
  return results;
}

/** مراجعة بشرية: إعادة محاولة dead-letter باسم صاحبها الأصلي (مدير/مالك بس).
 *  بتتجاوز فحص السلسلة لأن الإنسان قرر، لكن التوقيع يتحقق لو موجود. */
function assertDeadLetterScope(actor: Actor, dl: { branchId: string | null }) {
  if (actor.role !== "OWNER" && actor.role !== "ADMIN") throw new Error("مراجعة الفواتير المرفوضة للإدارة بس");
  if (actor.role === "ADMIN" && actor.branchId && dl.branchId && dl.branchId !== actor.branchId)
    throw new Error("الفاتورة دي من فرع تاني");
}
export async function retryDeadLetter(client: PrismaClient, actor: Actor, id: string) {
  const dl = await client.syncDeadLetter.findUnique({ where: { id } });
  if (!dl || dl.status !== "OPEN") throw new Error("الفاتورة دي مش مستنية مراجعة");
  assertDeadLetterScope(actor, dl);
  const owner = await client.user.findUnique({ where: { id: dl.userId } });
  if (!owner || !owner.active) throw new Error("صاحب الفاتورة مش نشط");
  let s: QueuedSale;
  try { s = JSON.parse(dl.payloadJson) as QueuedSale; }
  catch { throw new Error("محتوى الفاتورة المرفوضة تالف — استبعدها بعد المراجعة"); }
  // من غير توقيع جهاز سليم مفيش إعادة أبدًا — الاستبعاد بس
  if (!s.signature || !s.deviceKeyId || !queueHashMatches(s))
    throw new Error("فاتورة من غير توقيع جهاز — ما ينفعش تتعاد، استبعدها");
  {
    const key = await client.deviceKey.findFirst({ where: { id: s.deviceKeyId, userId: dl.userId } });
    if (!key || !verifySaleSignature(s, key.publicJwk)) throw new Error("توقيع الفاتورة مش سليم — ما ينفعش تتعاد، استبعدها");
    // العميل والمعلقة محميين بالتوقيع v2 بس: v2 بيحتفظ بيهم في الإعادة
    // (نقاط/رصيد العميل ما يضيعوش)، وv1 ما يعرفهمش فبيتشالوا عشان
    // ما يتحقنوش من غير توقيع — نفس قاعدة المزامنة بالحرف.
    if (saleSignatureVersion(s, key.publicJwk) !== 2)
      s = { ...s, heldInvoiceId: undefined, customerId: undefined, markdownBps: undefined, markdownReason: undefined };
  }
  try {
    const r = await createSale(client, { id: owner.id, role: owner.role, branchId: owner.branchId },
      { ...s, offline: true, discountApproved: false, discountManagerId: undefined });
    await client.$transaction(async (tx) => {
      const t = tx as unknown as Tx;
      const claim = await t.syncDeadLetter.updateMany({ where: { id, status: "OPEN" },
        data: { status: "RESOLVED", resolvedById: actor.id, resolvedAt: new Date(), resolutionNote: "اتعادت واتسجلت" } });
      if (claim.count !== 1) throw new Error("الفاتورة اتراجعت في نفس اللحظة");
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
  const dl = await client.syncDeadLetter.findUnique({ where: { id } });
  if (!dl || dl.status !== "OPEN") throw new Error("الفاتورة دي مش مستنية مراجعة");
  assertDeadLetterScope(actor, dl);
  await client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const claim = await t.syncDeadLetter.updateMany({ where: { id, status: "OPEN" }, data: { status: "DISCARDED", resolvedById: actor.id,
      resolvedAt: new Date(), resolutionNote: note?.trim().slice(0, 300) || "استبعدها المدير بعد المراجعة" } });
    if (claim.count !== 1) throw new Error("الفاتورة اتراجعت في نفس اللحظة");
    await writeAudit(t, { actorId: actor.id, action: "sync.deadletter.discard", entity: "SyncDeadLetter", entityId: id,
      summary: `فاتورة أوفلاين مرفوضة اتستبعدت بعد مراجعة (${dl.error})` });
  });
}

/* ================= الإنتاج ================= */
export async function createProductionBatch(client: PrismaClient, actor: Actor, input: {
  recipeId: string; branchId: string; batchCount: number;
  actualQtyMilli: number; wasteReason?: string; idempotencyKey?: string;
  managerApproved?: boolean; managerId?: string;
  decisionPlanLineId?: string; // تنفيذ مهمة خطة معتمدة — ممكن دفعة جزئية بسقف موحد
  overrideReason?: string; // سبب تجاوز عند تنفيذ أقل/مختلف عن المخصص
}) {
  guard(actor, "production.create");
  assertBranch(actor, input.branchId);
  if (!Number.isInteger(input.batchCount) || input.batchCount < 1 || input.batchCount > MAX_BATCHES_PER_RUN) throw new Error("عدد التشغيلات مش منطقي");
  qtyInt(input.actualQtyMilli, "الناتج الفعلي لازم يكون أكبر من صفر");
  if (input.wasteReason && input.wasteReason.length > 300) throw new Error("سبب الهالك طويل زيادة");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "production.create", input.idempotencyKey,
      { recipeId: input.recipeId, branchId: input.branchId, batchCount: input.batchCount,
        actualQtyMilli: input.actualQtyMilli, wasteReason: input.wasteReason ?? null,
        decisionPlanLineId: input.decisionPlanLineId ?? null });
    if (dupId) return t.productionBatch.findUniqueOrThrow({ where: { id: dupId } });
    await assertActiveBranch(t, input.branchId);
    const recipe = await t.recipe.findUnique({
      where: { id: input.recipeId },
      include: { product: true, lines: { include: { ingredient: true, componentProduct: true } } },
    });
    if (!recipe || !recipe.active) throw new Error("الوصفة مش موجودة أو متوقفة");
    if (!recipe.product.active) throw new Error("صنف الوصفة متوقف");
    assertWholeUnits(recipe.product.sellBy, input.actualQtyMilli, recipe.product.name);
    for (const l of recipe.lines) {
      if (l.ingredientId && l.componentProductId)
        throw new Error("سطر وصفة بخامة ومكوّن معًا — XOR");
      if (l.ingredient) {
        if (!l.ingredient.active) throw new Error(`خامة ${l.ingredient.name} متوقفة`);
        assertWholeUnits(l.ingredient.baseUnit, l.qtyMilli * input.batchCount, l.ingredient.name);
      } else if (l.componentProduct) {
        if (!l.componentProduct.active) throw new Error(`مكوّن ${l.componentProduct.name} متوقف`);
        assertWholeUnits(l.componentProduct.sellBy, l.qtyMilli * input.batchCount, l.componentProduct.name);
      } else throw new Error("سطر وصفة فاضي");
    }
    // تكلفة تقديرية للمكوّن من أحدث تشغيلة مخزون — الفعلية من FEFO تحت
    const compCost = new Map<string, number>();
    for (const l of recipe.lines) if (l.componentProductId) {
      const b = await t.inventoryBatch.findFirst({
        where: { branchId: input.branchId, productId: l.componentProductId, qtyMilli: { gt: 0 } },
        orderBy: { createdAt: "desc" } });
      compCost.set(l.componentProductId, b?.unitCostPiasters ?? 0);
    }
    const per = recipeBatchCost({
      lines: recipe.lines.map((l) => ({ qtyMilli: l.qtyMilli,
        costPiastersPerUnit: l.ingredient?.costPiastersPerUnit ?? compCost.get(l.componentProductId!) ?? 0 })),
      labourPiasters: recipe.labourPiasters, packagingPiasters: recipe.packagingPiasters,
      overheadPiasters: recipe.overheadPiasters, yieldQtyMilli: recipe.yieldQtyMilli,
    });
    const expectedQtyMilli = recipe.yieldQtyMilli * input.batchCount;
    if (input.actualQtyMilli > expectedQtyMilli * 2) throw new Error("الناتج الفعلي أكبر من ضعف المتوقع — راجع الرقم");
    const totalCostPiasters = per.total * input.batchCount;
    const result = productionResult({ expectedQtyMilli, actualQtyMilli: input.actualQtyMilli, totalCostPiasters });
    if (result.wasteQtyMilli > 0 && !input.wasteReason?.trim()) throw new Error("اكتب سبب الهالك");
    // هالك فوق المتوقع + سماح، أو ناتج فوق المتوقع بكتير: موافقة مدير
    const wasteLimit = await t.setting.findUnique({ where: { key: "wasteLimitBps" } });
    const limitBps = Math.min(10000, Math.max(0, Number(wasteLimit?.value) || 0));
    const allowedWastePct = Math.max(recipe.expectedWasteBps, limitBps) / 100 + 5;
    const gainPct = expectedQtyMilli > 0
      ? ((input.actualQtyMilli - expectedQtyMilli) / expectedQtyMilli) * 100 : 0;
    if (result.wastePct > allowedWastePct || gainPct > 10)
      await verifyApprover(t, actor, 1, 0, input.managerApproved, input.managerId, input.branchId);

    // مهمة خطة: السطر لازم يكون مستني وبيطابق الوصفة/الفرع/التشغيلات،
    // وبيتقفل DONE هنا ذرّيًا — تنفيذين لنفس المهمة واحد بس يعدي.
    let planLine: { id: string } | null = null;
    if (input.decisionPlanLineId) {
      const line = await t.decisionPlanLine.findUnique({
        where: { id: input.decisionPlanLineId }, include: { plan: true } });
      if (!line || !["PLANNED", "PARTIAL"].includes(line.status))
        throw new Error("مهمة الخطة دي مش مستنية تنفيذ");
      const remaining = line.allocatedBatches - line.executedBatches;
      if (line.recipeId !== recipe.id || line.branchId !== input.branchId
          || input.batchCount > remaining)
        throw new Error("التنفيذ مش مطابق لمهمة الخطة المعتمدة");
      const done = line.executedBatches + input.batchCount;
      const claim = await t.decisionPlanLine.updateMany({
        where: { id: line.id, executedBatches: line.executedBatches,
          status: { in: ["PLANNED", "PARTIAL"] } },
        data: { executedBatches: done,
          status: done >= line.allocatedBatches ? "DONE" : "PARTIAL" } });
      if (claim.count !== 1) throw new Error("المهمة اتنفذت في نفس اللحظة");
      if (input.overrideReason?.trim())
        await t.planOverride.create({ data: {
          planId: line.planId, planDate: line.plan.planDate,
          scenario: line.plan.scenario, productId: line.productId,
          field: "executedBatches", fromValue: String(remaining),
          toValue: String(input.batchCount),
          reason: input.overrideReason.trim().slice(0, 300),
          stage: "EXECUTION", actorId: actor.id } });
      planLine = line;
    }
    const code = await nextCode(t, "إنت", t.productionBatch);
    const batch = await t.productionBatch.create({
      data: {
        code, recipeId: recipe.id, productId: recipe.productId, branchId: input.branchId,
        decisionPlanLineId: planLine?.id ?? null,
        planChunkBatches: planLine ? input.batchCount : 0,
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
        branchId: input.branchId,
        ...(l.ingredientId ? { ingredientId: l.ingredientId }
          : { productId: l.componentProductId! }),
        qtyMilli: l.qtyMilli * input.batchCount, kind: "PRODUCTION_CONSUME",
        refType: "ProductionBatch", refId: batch.id, actorId: actor.id,
      });
    }
    const actualTotalCost = actualIngredientCost + (recipe.labourPiasters + recipe.packagingPiasters + recipe.overheadPiasters) * input.batchCount;
    if (actualTotalCost > MAX_MONEY_PIASTERS) throw new Error("تكلفة التشغيلة أكبر من حد العملية الواحدة");
    const actualUnitCost = Math.round((actualTotalCost * 1000) / input.actualQtyMilli);
    await t.productionBatch.update({ where: { id: batch.id }, data: {
      ingredientCostPiasters: actualIngredientCost, totalCostPiasters: actualTotalCost, unitCostPiasters: actualUnitCost,
    } });
    // دخول المنتج النهائي بتشغيلة صلاحيتها من عمر الصنف
    const expiresAt = new Date(Date.now() + recipe.product.shelfLifeDays * 86400_000);
    const inv = await t.inventoryBatch.create({
      data: {
        branchId: input.branchId, productId: recipe.productId, productionBatchId: batch.id,
        qtyMilli: input.actualQtyMilli, unitCostPiasters: actualUnitCost,
        totalCostPiasters: actualTotalCost, expiresAt,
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
    await bindIdempotency(t, actor, "production.create", input.idempotencyKey, batch.id);
    await writeAudit(t, {
      actorId: actor.id, action: "production.create", entity: "ProductionBatch", entityId: batch.id,
      summary: `${code} ${recipe.product.name} فعلي ${input.actualQtyMilli / 1000} هالك ${result.wasteQtyMilli / 1000}`,
    });
    return batch;
  });
}

/** سداد تكاليف التحويل المستحقة من الإنتاج — بسقف الرصيد المستحق فعلًا. */
export async function settleConversionAccrual(client: PrismaClient, actor: Actor, input: {
  amountPiasters: number; method?: string; branchId?: string; idempotencyKey?: string;
  managerApproved?: boolean; managerId?: string;
}) {
  guard(actor, "expense.create");
  assertMoney(input.amountPiasters, "المبلغ مش سليم");
  const method = payMethod(input.method);
  const branchId = actor.branchId && actor.role !== "OWNER" ? actor.branchId : (input.branchId ?? null);
  assertCashBranch(branchId, method);
  if (branchId) assertBranch(actor, branchId);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "conversion.settle", input.idempotencyKey,
      { amountPiasters: input.amountPiasters, method, branchId });
    if (dupId) return { settledPiasters: input.amountPiasters, duplicate: true };
    const lines = await t.journalLine.aggregate({
      where: { account: ACC.accruedConversion },
      _sum: { debitPiasters: true, creditPiasters: true } });
    const due = (lines._sum.creditPiasters ?? 0) - (lines._sum.debitPiasters ?? 0);
    if (input.amountPiasters > due)
      throw new Error(`المبلغ أكبر من تكاليف الإنتاج المستحقة (${due / 100} ج)`);
    // سقف دور + موافق متفحص فوقه — سداد مستحق مش باب مفتوح لأي مبلغ
    await verifyApprover(t, actor, input.amountPiasters,
      roleCap(actor.role, "expensePiasters"),
      input.managerApproved, input.managerId, branchId);
    await postJournal(t, actor.id, "conversion-accrual",
      conversionSettlementJournal(input.amountPiasters, method));
    if (branchId && method === "CASH") {
      const shift = await drawerShift(t, actor, branchId, false);
      await recordCashOut(t, { branchId, shiftId: shift?.id ?? null, kind: "EXPENSE",
        amountOutPiasters: input.amountPiasters, refType: "ConversionAccrual", actorId: actor.id });
    }
    await bindIdempotency(t, actor, "conversion.settle", input.idempotencyKey, "conversion-accrual");
    await writeAudit(t, { actorId: actor.id, action: "conversion.settle", entity: "JournalEntry",
      summary: `اتسدد ${input.amountPiasters / 100} ج تكاليف إنتاج مستحقة — باقي ${(due - input.amountPiasters) / 100} ج` });
    return { settledPiasters: input.amountPiasters, duplicate: false };
  });
}

/* ================= التحويلات ================= */
const parseNeededBy = (v?: Date | string | null): Date | null => {
  if (!v) return null;
  const d = new Date(v);
  if (!Number.isFinite(d.getTime()) || d.getTime() < Date.now() - 86400_000
      || d.getTime() > Date.now() + 60 * 86400_000)
    throw new Error("ميعاد الاحتياج مش سليم");
  return d;
};
export async function createTransfer(client: PrismaClient, actor: Actor, input: {
  fromBranchId: string; toBranchId: string; note?: string; idempotencyKey?: string;
  neededBy?: Date | string; source?: string;
  lines: { productId: string; qtyMilli: number }[];
}) {
  const neededBy = parseNeededBy(input.neededBy);
  const source = input.source ?? "MANUAL";
  if (!["MANUAL", "BRANCH_REQUEST"].includes(source))
    throw new Error("مصدر التحويل مش معروف");
  guard(actor, "transfer.create");
  // الكاشير يطلب تحويل لفرعه (من المصنع) أو يبعت من فرعه — لازم يكون طرف في التحويل.
  if (actor.branchId && actor.role !== "OWNER" && actor.branchId !== input.fromBranchId && actor.branchId !== input.toBranchId)
    throw new Error("التحويل ده مش لفرعك ولا من فرعك");
  if (!Array.isArray(input.lines) || input.lines.length > 100) throw new Error("التحويل كبير زيادة");
  if (input.note && input.note.length > 300) throw new Error("ملحوظة التحويل طويلة زيادة");
  for (const l of input.lines ?? []) qtyInt(l.qtyMilli);
  { const merged = new Map<string, number>();
    for (const l of input.lines) merged.set(l.productId, (merged.get(l.productId) ?? 0) + l.qtyMilli);
    input = { ...input, lines: [...merged].map(([productId, qtyMilli]) => ({ productId, qtyMilli })) };
    for (const l of input.lines) qtyInt(l.qtyMilli); }
  if (input.fromBranchId === input.toBranchId) throw new Error("التحويل لنفس الفرع ملوش معنى");
  if (!input.lines.length) throw new Error("التحويل فاضي");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "transfer.create", input.idempotencyKey,
      { fromBranchId: input.fromBranchId, toBranchId: input.toBranchId, lines: input.lines,
        note: input.note ?? null, neededBy: neededBy?.toISOString() ?? null, source });
    if (dupId) return t.transfer.findUniqueOrThrow({ where: { id: dupId } });
    const branches = await t.branch.findMany({
      where: { id: { in: [input.fromBranchId, input.toBranchId] }, active: true } });
    if (branches.length !== 2) throw new Error("فرع التحويل مش موجود أو متوقف");
    const prods = await t.product.findMany({
      where: { id: { in: input.lines.map((l) => l.productId) }, active: true } });
    if (prods.length !== input.lines.length) throw new Error("في صنف مش موجود أو متوقف في التحويل");
    for (const l of input.lines)
      assertWholeUnits(prods.find((p) => p.id === l.productId)!.sellBy, l.qtyMilli);
    const code = await nextCode(t, "تح", t.transfer);
    const transfer = await t.transfer.create({
      data: { code, fromBranchId: input.fromBranchId, toBranchId: input.toBranchId,
        note: input.note ?? null, createdById: actor.id, neededBy, source },
    });
    for (const l of input.lines) {
      await t.transferLine.create({ data: { transferId: transfer.id, productId: l.productId,
        qtyMilli: l.qtyMilli, requestedQtyMilli: l.qtyMilli } });
    }
    await bindIdempotency(t, actor, "transfer.create", input.idempotencyKey, transfer.id);
    await writeAudit(t, { actorId: actor.id, action: "transfer.create", entity: "Transfer", entityId: transfer.id, summary: `${code} مستني اعتماد` });
    return transfer;
  });
}

/** اعتماد تحويل/طلب فرع مع قصّ كميات اختياري: approvedQtyMilli لكل سطر
 *  (٠ = السطر اترفض، والكل صفر = الطلب اتلغى). المطلوب الأصلي محفوظ
 *  في requestedQtyMilli والفرق بيبان في التدقيق. */
const guardTransferApprove = (actor: Actor) => {
  if (actor.role !== "FACTORY") guard(actor, "transfer.approve");
};
export async function approveTransfer(client: PrismaClient, actor: Actor, transferId: string,
  opts?: { lines?: { lineId: string; approvedQtyMilli: number }[] }) {
  guardTransferApprove(actor);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const transfer = await t.transfer.findUnique({ where: { id: transferId }, include: { lines: true } });
    if (!transfer || transfer.status !== "PENDING") throw new Error("التحويل مش مستني اعتماد");
    assertBranch(actor, transfer.fromBranchId);
    // تحويل خطة معتمدة أصلًا بخطوة تأكيد — منفّذ الإرسال ممكن يكون معتمد الخطة
    if (transfer.createdById === actor.id && actor.role !== "OWNER"
        && transfer.source !== "DECISION_PLAN")
      throw new Error("اللي عمل التحويل ما يعتمدوش بنفسه");
    await assertActiveBranch(t, transfer.fromBranchId);
    await assertActiveBranch(t, transfer.toBranchId);
    // قصّ الاعتماد: كل سطر معتمد بين صفر والمطلوب، ووحدات كاملة.
    const cutMap = new Map<string, number>();
    if (opts?.lines) {
      const ids = opts.lines.map((x) => x.lineId);
      if (new Set(ids).size !== ids.length
          || ids.some((id) => !transfer.lines.some((l) => l.id === id)))
        throw new Error("سطور الاعتماد مش مطابقة لسطور الطلب");
      for (const x of opts.lines) cutMap.set(x.lineId, x.approvedQtyMilli);
    }
    const lineProducts = await t.product.findMany({
      where: { id: { in: transfer.lines.map((l) => l.productId) } },
      select: { id: true, sellBy: true, name: true } });
    const approvedOf = (l: typeof transfer.lines[number]) =>
      cutMap.get(l.id) ?? l.qtyMilli;
    for (const l of transfer.lines) {
      const approved = approvedOf(l);
      const requested = l.requestedQtyMilli ?? l.qtyMilli;
      if (!Number.isInteger(approved) || approved < 0 || approved > requested)
        throw new Error("كمية الاعتماد أكبر من المطلوب أو مش سليمة");
      const lp = lineProducts.find((x) => x.id === l.productId);
      if (lp && approved > 0) assertWholeUnits(lp.sellBy, approved, lp.name);
    }
    if (transfer.lines.every((l) => approvedOf(l) === 0)) {
      const claim0 = await t.transfer.updateMany({
        where: { id: transferId, status: "PENDING" },
        data: { status: "CANCELLED", approvedById: actor.id, approvedAt: new Date(),
          note: `${transfer.note ? transfer.note + " · " : ""}اترفض كله عند الاعتماد` } });
      if (claim0.count !== 1) throw new Error("التحويل اتغيّر في نفس اللحظة");
      for (const l of transfer.lines)
        await t.transferLine.update({ where: { id: l.id }, data: {
          qtyMilli: 0, requestedQtyMilli: l.requestedQtyMilli ?? l.qtyMilli } });
      await writeAudit(t, { actorId: actor.id, action: "transfer.approve",
        entity: "Transfer", entityId: transferId,
        summary: `${transfer.code} اترفض كله عند الاعتماد` });
      return t.transfer.findUniqueOrThrow({ where: { id: transferId } });
    }
    for (const l of transfer.lines) {
      const approved = approvedOf(l);
      if (approved > 0
          && await availableQty(t, transfer.fromBranchId, l.productId) < approved)
        throw new Error("المخزون المتاح أقل من التحويل — فيه محجوز لتوصيل/تورت");
    }
    // انتقال حالة مشروط: اعتمادين في نفس اللحظة واحد بس يعدي، والتاني يقع
    // قبل ما يخصم مخزون تاني.
    const claim = await t.transfer.updateMany({
      where: { id: transferId, status: "PENDING" },
      data: { status: "IN_TRANSIT", sentAt: new Date(),
        approvedById: actor.id, approvedAt: new Date() } });
    if (claim.count !== 1) throw new Error("التحويل اتغيّر في نفس اللحظة — حدّث وحاول تاني");
    for (const l of transfer.lines) {
      const approved = approvedOf(l);
      if (approved !== l.qtyMilli || l.requestedQtyMilli === null)
        await t.transferLine.update({ where: { id: l.id }, data: {
          qtyMilli: approved, requestedQtyMilli: l.requestedQtyMilli ?? l.qtyMilli } });
      if (approved === 0) continue;
      // الخصم FEFO من المصدر، وكل تشغيلة بتسافر بصلاحيتها وتكلفتها لوحدها
      const ded = await deductFefoAlloc(t, {
        branchId: transfer.fromBranchId, productId: l.productId, qtyMilli: approved,
        kind: "TRANSFER_OUT", refType: "Transfer", refId: transfer.id, actorId: actor.id,
      });
      for (const a of ded.allocations)
        await t.transferLineAllocation.create({ data: {
          transferLineId: l.id, qtyMilli: a.qtyMilli, costPiasters: a.costPiasters,
          unitCostPiasters: a.unitCostPiasters, expiresAt: a.expiresAt } });
      const expiries = ded.allocations.map((a) => a.expiresAt).filter(Boolean) as Date[];
      await t.transferLine.update({
        where: { id: l.id },
        data: {
          unitCostPiasters: approved > 0 ? Math.round((ded.costPiasters * 1000) / approved) : 0,
          expiresAt: expiries.length ? new Date(Math.min(...expiries.map((d) => d.getTime()))) : null,
        },
      });
    }
    const updated = await t.transfer.findUniqueOrThrow({ where: { id: transferId } });
    const cutLines = transfer.lines.filter((l) => approvedOf(l) < (l.requestedQtyMilli ?? l.qtyMilli));
    await writeAudit(t, { actorId: actor.id, action: "transfer.approve", entity: "Transfer", entityId: transferId,
      summary: `${transfer.code} اتعتمد واتحرّك${cutLines.length ? ` — اتقصّ ${cutLines.length} سطر عن المطلوب` : ""}` });
    return updated;
  });
}

export async function receiveTransfer(client: PrismaClient, actor: Actor, transferId: string,
  received?: { lineId: string; receivedQtyMilli: number }[]) {
  guard(actor, "transfer.receive");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const transfer = await t.transfer.findUnique({ where: { id: transferId },
      include: { lines: { include: { allocations: { orderBy: [{ expiresAt: { sort: "asc", nulls: "last" } }, { id: "asc" }] } } } } });
    if (!transfer || transfer.status !== "IN_TRANSIT") throw new Error("التحويل مش في الطريق");
    assertBranch(actor, transfer.toBranchId);
    await assertActiveBranch(t, transfer.toBranchId);
    if (received) {
      const ids = received.map((r) => r.lineId);
      if (new Set(ids).size !== ids.length
          || ids.some((id) => !transfer.lines.some((l) => l.id === id)))
        throw new Error("سطور الاستلام مش مطابقة لسطور التحويل");
    }
    const lineProducts = await t.product.findMany({
      where: { id: { in: transfer.lines.map((l) => l.productId) } },
      select: { id: true, sellBy: true, name: true } });
    let diff = false;
    const plan = transfer.lines.map((l) => {
      const got = received?.find((r) => r.lineId === l.id)?.receivedQtyMilli ?? l.qtyMilli;
      if (!Number.isInteger(got) || got < 0 || got > l.qtyMilli) throw new Error("كمية الاستلام مش سليمة");
      const lp = lineProducts.find((x) => x.id === l.productId);
      if (lp && got > 0) assertWholeUnits(lp.sellBy, got, lp.name);
      if (got !== l.qtyMilli) diff = true;
      return { line: l, got };
    });
    const claim = await t.transfer.updateMany({
      where: { id: transferId, status: "IN_TRANSIT" },
      data: { status: diff ? "RECEIVED_DIFF" : "RECEIVED", receivedAt: new Date() } });
    if (claim.count !== 1) throw new Error("التحويل اتستلم في نفس اللحظة — حدّث وحاول تاني");
    for (const { line: l, got } of plan) {
      await t.transferLine.update({ where: { id: l.id }, data: { receivedQtyMilli: got } });
      if (got <= 0) continue;
      // الاستلام بيتملى من تخصيصات FEFO بالترتيب: كل تشغيلة وجهة بصلاحية
      // وتكلفة تشغيلة المصدر نفسها — مفيش صلاحية واحدة مخلوطة للسطر كله.
      const allocs = l.allocations.length ? l.allocations
        : [{ id: "", qtyMilli: l.qtyMilli, unitCostPiasters: l.unitCostPiasters, costPiasters: 0, expiresAt: l.expiresAt }];
      let left = got;
      for (const a of allocs) {
        if (left <= 0) break;
        const take = Math.min(left, a.qtyMilli);
        left -= take;
        if (a.id) await t.transferLineAllocation.update({ where: { id: a.id }, data: { receivedQtyMilli: take } });
        // التكلفة الفعلية المخصومة من المصدر — الاستلام الكامل بيردها
        // بالقرش، والجزئي بنسبة تراكمية، مش تقريب سعر وحدة مخترع.
        const takeCost = a.costPiasters > 0
          ? (take === a.qtyMilli ? a.costPiasters
            : Math.round((a.costPiasters * take) / a.qtyMilli))
          : lineCostPiasters(take, a.unitCostPiasters);
        if (a.expiresAt && a.expiresAt.getTime() <= Date.now()) {
          // وصل منتهي: هالك متسجل بقيد، مش مخزون قابل للبيع
          await t.stockMovement.create({ data: {
            branchId: transfer.toBranchId, productId: l.productId, kind: "WASTE",
            qtyMilli: -take, refType: "Transfer", refId: transfer.id,
            reason: "وصل منتهي الصلاحية", actorId: actor.id } });
          if (takeCost > 0) await postJournal(t, actor.id, transfer.id, wasteJournal(takeCost));
          continue;
        }
        const inv = await t.inventoryBatch.create({
          data: {
            branchId: transfer.toBranchId, productId: l.productId, qtyMilli: take,
            unitCostPiasters: a.unitCostPiasters, totalCostPiasters: takeCost, expiresAt: a.expiresAt,
          },
        });
        await t.stockMovement.create({
          data: {
            branchId: transfer.toBranchId, inventoryBatchId: inv.id, productId: l.productId,
            kind: "TRANSFER_IN", qtyMilli: take, refType: "Transfer", refId: transfer.id, actorId: actor.id,
          },
        });
      }
    }
    const updated = await t.transfer.findUniqueOrThrow({ where: { id: transferId } });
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
    await serializeLedger(t);
    const transfer = await t.transfer.findUnique({ where: { id: transferId },
      include: { lines: { include: { allocations: true } } } });
    if (!transfer || transfer.status !== "RECEIVED_DIFF") throw new Error("التحويل ده مش واصل بفرق");
    assertBranch(actor, transfer.toBranchId);
    // النقص بيتحسب من التخصيصات نفسها: اللي ما وصلش من كل تشغيلة
    // بتكلفتها، والباقي التراكمي بيقفل على تكلفة السطر بالظبط.
    const shortageCost = transfer.lines.reduce((a, l) => {
      if (!l.allocations.length)
        return a + Math.round(Math.max(0, l.qtyMilli - (l.receivedQtyMilli ?? l.qtyMilli)) / 1000 * l.unitCostPiasters);
      return a + l.allocations.reduce((x, al) => {
        const missing = Math.max(0, al.qtyMilli - (al.receivedQtyMilli ?? 0));
        if (al.costPiasters > 0)
          return x + (missing === al.qtyMilli ? al.costPiasters
            : al.costPiasters - Math.round((al.costPiasters * (al.receivedQtyMilli ?? 0)) / al.qtyMilli));
        return x + (missing === al.qtyMilli
          ? lineCostPiasters(al.qtyMilli, al.unitCostPiasters)
          : lineCostPiasters(al.qtyMilli, al.unitCostPiasters)
            - lineCostPiasters(al.receivedQtyMilli ?? 0, al.unitCostPiasters));
      }, 0);
    }, 0);
    const claim = await t.transfer.updateMany({
      where: { id: transferId, status: "RECEIVED_DIFF" },
      data: { status: "RECEIVED", note: `${transfer.note ? transfer.note + " · " : ""}الفرق اتقبل واتقفل` },
    });
    if (claim.count !== 1) throw new Error("الفرق اتقفل في نفس اللحظة");
    const updated = await t.transfer.findUniqueOrThrow({ where: { id: transferId } });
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
  depositMethod?: string; productId?: string; qtyMilli?: number; idempotencyKey?: string;
}) {
  guard(actor, "cake.create");
  assertBranch(actor, input.branchId);
  if (!input.customerName?.trim() || input.customerName.length > 80) throw new Error("اسم الزبون مش سليم");
  if (!/^[+0-9٠-٩\s-]{4,20}$/.test(input.customerPhone ?? "")) throw new Error("رقم التليفون مش سليم");
  if ((input.description?.length ?? 0) > 500 || (input.inscription?.length ?? 0) > 200) throw new Error("الوصف طويل زيادة");
  assertMoney(input.totalPiasters, "الإجمالي لازم يكون أكبر من صفر");
  nonNegInt(input.depositPiasters, "العربون مش سليم");
  const depositMethod = payMethod(input.depositMethod);
  if (input.qtyMilli !== undefined) qtyInt(input.qtyMilli);
  if (input.depositPiasters > input.totalPiasters) throw new Error("العربون أكبر من الإجمالي");
  if (!(input.pickupAt instanceof Date) || Number.isNaN(input.pickupAt.getTime())) throw new Error("معاد الاستلام مش سليم");
  if (input.pickupAt.getTime() < Date.now() - 2 * 3600_000) throw new Error("ميعاد الاستلام عدى — اختار ميعاد جاي");
  if (input.pickupAt.getTime() > Date.now() + 365 * 86400_000) throw new Error("ميعاد الاستلام بعيد زيادة");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "cake.create", input.idempotencyKey,
      { branchId: input.branchId, customerName: input.customerName.trim(),
        customerPhone: input.customerPhone, description: input.description,
        inscription: input.inscription ?? null,
        totalPiasters: input.totalPiasters, depositPiasters: input.depositPiasters,
        depositMethod, productId: input.productId ?? null,
        qtyMilli: input.qtyMilli ?? null,
        pickupAt: input.pickupAt.toISOString() });
    if (dupId) return t.cakeOrder.findUniqueOrThrow({ where: { id: dupId } });
    const branch = await t.branch.findUnique({ where: { id: input.branchId } });
    if (!branch || !branch.active) throw new Error("الفرع مش موجود أو متوقف");
    if (input.productId) {
      const prod = await t.product.findUnique({ where: { id: input.productId } });
      if (!prod || !prod.active) throw new Error("صنف التورتة مش موجود أو متوقف");
      assertWholeUnits(prod.sellBy, input.qtyMilli ?? 1000, prod.name);
    }
    const shift = input.depositPiasters > 0 && depositMethod === "CASH"
      ? await drawerShift(t, actor, input.branchId) : null;
    const code = await nextCode(t, "طلب", t.cakeOrder);
    // قائمة بيضاء صريحة: أي حقول زيادة من العميل (حالة/مقبوض/رد) ما بتعديش
    const order = await t.cakeOrder.create({ data: {
      code, customerName: input.customerName.trim(), customerPhone: input.customerPhone,
      description: input.description, inscription: input.inscription ?? null,
      branchId: input.branchId, pickupAt: input.pickupAt,
      totalPiasters: input.totalPiasters, depositPiasters: input.depositPiasters,
      depositMethod, productId: input.productId ?? null, qtyMilli: input.qtyMilli ?? 0,
      depositShiftId: shift?.id ?? null, createdById: actor.id } });
    if (input.depositPiasters > 0) {
      await postJournal(t, actor.id, order.id, cakeDepositJournal2(input.depositPiasters, depositMethod));
      await recordCash(t, { branchId: input.branchId, shiftId: shift?.id ?? null,
        kind: "CAKE_DEPOSIT", amountPiasters: input.depositPiasters, method: depositMethod,
        refType: "CakeOrder", refId: order.id, actorId: actor.id });
    }
    await bindIdempotency(t, actor, "cake.create", input.idempotencyKey, order.id);
    await writeAudit(t, {
      actorId: actor.id, action: "cake.create", entity: "CakeOrder", entityId: order.id,
      summary: `${code} إجمالي ${input.totalPiasters / 100} ج عربون ${input.depositPiasters / 100} ج (التزام)`,
    });
    return order;
  });
}

const CAKE_NEXT: Record<string, string> = { NEW: "PREP", PREP: "READY", READY: "DELIVERED" };
export interface AdvanceOpts { expectedStatus?: string; idempotencyKey?: string }
export async function advanceCakeOrder(client: PrismaClient, actor: Actor, orderId: string,
  opts?: AdvanceOpts) {
  guard(actor, "cake.advance");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    // دبل كليك/إعادة إرسال بنفس المفتاح = نفس النتيجة، مش خطوة تانية.
    const dupId = await claimIdempotency(t, actor, "cake.advance", opts?.idempotencyKey,
      { orderId, expectedStatus: opts?.expectedStatus ?? null });
    if (dupId) return t.cakeOrder.findUniqueOrThrow({ where: { id: dupId } });
    const order = await t.cakeOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new Error("الطلب مش موجود");
    // الحالة المتوقعة من الشاشة: لو اتقدّم أصلًا (دوسة تانية) ارفض
    // بدل ما تقدّم خطوة زيادة عن اللي المستخدم شافه وداس عليه.
    // المصنع بيحضّر تورت كل الفروع — عزل الفرع للكاشير بس هنا، والتسليم وقبض الباقي للفرع.
    if (actor.role !== "FACTORY") assertBranch(actor, order.branchId);
    if (opts?.expectedStatus && order.status !== opts.expectedStatus)
      throw new Error("الطلب اتقدّم أصلًا — حدّث الشاشة قبل ما تدوس تاني");
    const next = CAKE_NEXT[order.status];
    if (!next) throw new Error("الطلب في حالة ما بتتقدمش");
    if (next === "DELIVERED") throw new Error("التسليم بيتم بقبض الباقي");
    const claim = await t.cakeOrder.updateMany({ where: { id: orderId, status: order.status }, data: { status: next } });
    if (claim.count !== 1) throw new Error("الطلب اتقدّم في نفس اللحظة — حدّث وحاول تاني");
    const updated = await t.cakeOrder.findUniqueOrThrow({ where: { id: orderId } });
    await bindIdempotency(t, actor, "cake.advance", opts?.idempotencyKey, orderId);
    await writeAudit(t, { actorId: actor.id, action: "cake.advance", entity: "CakeOrder", entityId: orderId, summary: `${order.code} بقى ${next}` });
    return updated;
  });
}

export async function collectCakeBalance(client: PrismaClient, actor: Actor, orderId: string,
  amountPiasters?: number, opts?: { method?: string; idempotencyKey?: string }) {
  guard(actor, "cake.collect");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const order = await t.cakeOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new Error("الطلب لازم يكون جاهز قبل التسليم وقبض الباقي");
    assertBranch(actor, order.branchId);
    const method = payMethod(opts?.method);
    // إعادة نفس المفتاح بعد التسليم بترجع الطلب نفسه، مش خطأ حالة.
    const dupId = await claimIdempotency(t, actor, "cake.collect", opts?.idempotencyKey,
      { orderId, amountPiasters: amountPiasters ?? null, method });
    if (dupId) return t.cakeOrder.findUniqueOrThrow({ where: { id: dupId } });
    if (order.status !== "READY") throw new Error("الطلب لازم يكون جاهز قبل التسليم وقبض الباقي");
    const { balancePiasters } = cakeMoney(order);
    const amount = amountPiasters ?? balancePiasters;
    nonNegInt(amount, "المبلغ مش سليم");
    if (amount < balancePiasters) throw new Error("الباقي لسه ما اتقبضش كله");
    if (amount > balancePiasters) throw new Error("المبلغ أكبر من الباقي — رد الباقي للزبون وسجّل الباقي بالظبط");
    const shift = balancePiasters > 0 && method === "CASH"
      ? await drawerShift(t, actor, order.branchId) : null;
    const claim = await t.cakeOrder.updateMany({
      where: { id: orderId, status: "READY" },
      data: { status: "DELIVERED", collectedPiasters: order.collectedPiasters + balancePiasters,
        collectedMethod: method, collectedShiftId: shift?.id ?? null,
        deliveredAt: new Date(), collectedById: actor.id },
    });
    if (claim.count !== 1) throw new Error("الطلب اتسلّم في نفس اللحظة — ما تقبضش مرتين");
    // صنف جاهز مربوط بالطلب: التسليم بيخصم مخزونه وتكلفته COGS —
    // بس من غير ما ياكل محجوز تورتة تانية أو طلب توصيل مفتوح، وإلا
    // نفس القطعة بتتباع مرتين والتانية بتقع عند تسليمها.
    let costPiasters = order.costPiasters;
    if (order.productId && order.qtyMilli > 0) {
      const agg = await t.inventoryBatch.aggregate({
        where: { branchId: order.branchId, productId: order.productId, qtyMilli: { gt: 0 },
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        _sum: { qtyMilli: true } });
      const reservedByOthers = await reservedQty(t, order.branchId, order.productId, undefined, order.id);
      if ((agg._sum.qtyMilli ?? 0) - reservedByOthers < order.qtyMilli)
        throw new Error("مخزون التورتة محجوز لطلبات تانية — راجع المخزون قبل التسليم");
      costPiasters = await deductFefo(t, { branchId: order.branchId, productId: order.productId,
        qtyMilli: order.qtyMilli, kind: "CAKE", refType: "CakeOrder", refId: order.id, actorId: actor.id });
      await t.cakeOrder.update({ where: { id: order.id }, data: { costPiasters } });
    }
    const updated = await t.cakeOrder.findUniqueOrThrow({ where: { id: orderId } });
    await postJournal(t, actor.id, order.id,
      cakeDeliveryJournal2(order.depositPiasters, balancePiasters, method, costPiasters));
    await recordCash(t, { branchId: order.branchId, shiftId: shift?.id ?? null,
      kind: "CAKE_COLLECT", amountPiasters: balancePiasters, method,
      refType: "CakeOrder", refId: order.id, actorId: actor.id });
    await bindIdempotency(t, actor, "cake.collect", opts?.idempotencyKey, order.id);
    await writeAudit(t, {
      actorId: actor.id, action: "cake.deliver", entity: "CakeOrder", entityId: orderId,
      summary: `${order.code} اتسلّم واتقبض باقي ${balancePiasters / 100} ج — العربون بقى إيراد`,
    });
    return updated;
  });
}

/* ================= الورديات ================= */
export async function openShift(client: PrismaClient, actor: Actor, input: {
  branchId: string; openingCashPiasters: number; idempotencyKey?: string;
  managerApproved?: boolean; managerId?: string;
}) {
  guard(actor, "shift.open");
  assertBranch(actor, input.branchId);
  nonNegInt(input.openingCashPiasters, "العهدة مش سليمة");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t); // فتحتين في نفس اللحظة ما يعملوش ورديتين
    const dupId = await claimIdempotency(t, actor, "shift.open", input.idempotencyKey,
      { branchId: input.branchId, openingCashPiasters: input.openingCashPiasters });
    if (dupId) return t.shift.findUniqueOrThrow({ where: { id: dupId } });
    const branch = await t.branch.findUnique({ where: { id: input.branchId } });
    if (!branch || !branch.active) throw new Error("الفرع مش موجود أو متوقف");
    // درج واحد مفتوح لكل فرع — ورديتين على نفس الدرج بيبوّظوا الحساب
    const open = await t.shift.findFirst({ where: { branchId: input.branchId, status: "OPEN" } });
    if (open) throw new Error(open.userId === actor.id
      ? "عندك وردية مفتوحة أصلًا في الفرع ده"
      : "في وردية مفتوحة أصلًا في الفرع ده على درج واحد — تتقفل الأول");
    await verifyApprover(t, actor, input.openingCashPiasters, 500000,
      input.managerApproved, input.managerId, input.branchId);
    const shift = await t.shift.create({ data: { branchId: input.branchId, userId: actor.id, openingCashPiasters: input.openingCashPiasters } });
    if (input.openingCashPiasters > 0) {
      await postJournal(t, actor.id, shift.id, openingCashJournal(input.openingCashPiasters));
      await recordCash(t, { branchId: input.branchId, shiftId: shift.id, kind: "OPENING",
        amountPiasters: input.openingCashPiasters, refType: "Shift", refId: shift.id, actorId: actor.id });
    }
    await bindIdempotency(t, actor, "shift.open", input.idempotencyKey, shift.id);
    await writeAudit(t, { actorId: actor.id, action: "shift.open", entity: "Shift", entityId: shift.id, summary: `وردية اتفتحت بعهدة ${input.openingCashPiasters / 100} ج` });
    return shift;
  });
}

/** إيداع من الدرج للبنك/الخزنة أو مسحوبات مالك — بقيد وحركة درج وموافقة فوق الحد. */
export async function drawerCashOut(client: PrismaClient, actor: Actor, input: {
  branchId: string; kind: "DEPOSIT" | "DRAWING"; amountPiasters: number;
  note?: string; idempotencyKey?: string; managerApproved?: boolean; managerId?: string;
}) {
  guard(actor, "shift.close");
  assertBranch(actor, input.branchId);
  assertMoney(input.amountPiasters, "المبلغ مش سليم");
  if (!["DEPOSIT", "DRAWING"].includes(input.kind)) throw new Error("نوع حركة الدرج مش معروف");
  // المسحوبات سحب مالك من الدرج — قرار مالك/مدير بس، الكاشير والمصنع
  // يودعوا بس. موافقة مدير على مبلغ فوق الحد ما بتحولش الكاشير لصاحب سحب.
  if (input.kind === "DRAWING" && actor.role !== "OWNER" && actor.role !== "ADMIN")
    throw new Error("المسحوبات من الدرج للمالك أو المدير بس — الكاشير يودع بس");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "drawer.cashOut", input.idempotencyKey,
      { branchId: input.branchId, kind: input.kind, amountPiasters: input.amountPiasters, note: input.note ?? null });
    if (dupId) return { duplicate: true };
    const shift = await drawerShift(t, actor, input.branchId);
    if (!shift) throw new Error("مفيش وردية مفتوحة في الفرع ده");
    await verifyApprover(t, actor, input.amountPiasters, roleCap(actor.role, "expensePiasters"),
      input.managerApproved, input.managerId, input.branchId);
    await assertDrawerFloor(t, shift.id, input.amountPiasters);
    await postJournal(t, actor.id, shift.id,
      input.kind === "DEPOSIT" ? drawerDepositJournal(input.amountPiasters)
        : drawerDrawingJournal(input.amountPiasters));
    await recordCash(t, { branchId: input.branchId, shiftId: shift.id, kind: input.kind,
      amountPiasters: -input.amountPiasters, refType: "Shift", refId: shift.id,
      actorId: actor.id, note: input.note });
    await bindIdempotency(t, actor, "drawer.cashOut", input.idempotencyKey, shift.id);
    await writeAudit(t, { actorId: actor.id,
      action: input.kind === "DEPOSIT" ? "drawer.deposit" : "drawer.drawing",
      entity: "Shift", entityId: shift.id,
      summary: `${input.kind === "DEPOSIT" ? "إيداع من الدرج" : "مسحوبات من الدرج"} ${input.amountPiasters / 100} ج${input.note ? ` — ${input.note.slice(0, 100)}` : ""}` });
    return { duplicate: false };
  });
}

export async function closeShift(client: PrismaClient, actor: Actor, input: { shiftId: string; countedCashPiasters: number }) {
  guard(actor, "shift.close");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const shift = await t.shift.findUnique({ where: { id: input.shiftId } });
    if (!shift || shift.status !== "OPEN") throw new Error("الوردية مش مفتوحة");
    if (shift.userId !== actor.id && actor.role !== "OWNER" && actor.role !== "ADMIN") throw new Error("دي وردية حد تاني");
    assertBranch(actor, shift.branchId);
    nonNegInt(input.countedCashPiasters, "العدّ مش سليم");
    // دفتر الدرج هو المصدر لو فيه حركات للوردية دي؛ الورديات القديمة
    // من غير دفتر بتتحسب بالنوافذ زي قبل كده.
    const ledger = await t.cashMovement.aggregate({
      where: { shiftId: shift.id }, _sum: { amountPiasters: true }, _count: { id: true } });
    if (ledger._count.id > 0) {
      const expectedCashPiasters = ledger._sum.amountPiasters ?? 0;
      const variancePiasters = input.countedCashPiasters - expectedCashPiasters;
      const claim = await t.shift.updateMany({
        where: { id: shift.id, status: "OPEN" },
        data: { status: "CLOSED", closedAt: new Date(), expectedCashPiasters,
          countedCashPiasters: input.countedCashPiasters, variancePiasters } });
      if (claim.count !== 1) throw new Error("الوردية اتقفلت في نفس اللحظة");
      if (variancePiasters !== 0) {
        await postJournal(t, actor.id, shift.id, shiftVarianceJournal(variancePiasters));
        await recordCash(t, { branchId: shift.branchId, shiftId: shift.id, kind: "VARIANCE",
          amountPiasters: variancePiasters, refType: "Shift", refId: shift.id, actorId: actor.id });
      }
      // المعدود بيطلع من الدرج لعهدة المالك/الخزنة — عهدة الوردية
      // الجاية ما بتتضخمش فوق نفس الفلوس في حساب النقدية.
      if (input.countedCashPiasters > 0)
        await postJournal(t, actor.id, shift.id, closingCashJournal(input.countedCashPiasters));
      const updated = await t.shift.findUniqueOrThrow({ where: { id: shift.id } });
      await writeAudit(t, { actorId: actor.id, action: "shift.close", entity: "Shift", entityId: shift.id,
        summary: `وردية اتقفلت: متوقع ${expectedCashPiasters / 100} ج معدود ${input.countedCashPiasters / 100} ج فرق ${variancePiasters / 100} ج` });
      return updated;
    }
    const cashPay = await t.salePayment.aggregate({ where: { method: "CASH", sale: { shiftId: shift.id } }, _sum: { amountPiasters: true } });
    const legacy = await t.sale.aggregate({ where: { shiftId: shift.id, paymentMethod: "CASH", payments: { none: {} } }, _sum: { totalPiasters: true } });
    const cashRefunds = await t.saleReturn.aggregate({ where: { shiftId: shift.id, refundMethod: "CASH" }, _sum: { totalPiasters: true } });
    const cash = { _sum: { totalPiasters: (cashPay._sum.amountPiasters ?? 0) + (legacy._sum.totalPiasters ?? 0) - (cashRefunds._sum.totalPiasters ?? 0) } };
    const now = new Date();
    // كل حركة درج بتتنسب لصاحبها جوه نافذة الوردية: ورديتين متداخلين في نفس
    // الفرع ما يعدّوش عربون/مصروف/رد حد فيهم مرتين.
    const win = { branchId: shift.branchId, gte: shift.openedAt, lte: now };
    const deposits = await t.cakeOrder.aggregate({ where: { branchId: win.branchId, createdById: shift.userId, createdAt: { gte: win.gte, lte: win.lte } }, _sum: { depositPiasters: true } });
    const balances = await t.cakeOrder.aggregate({ where: { branchId: win.branchId, collectedById: shift.userId, deliveredAt: { gte: win.gte, lte: win.lte } }, _sum: { collectedPiasters: true } });
    const expenses = await t.expense.aggregate({ where: { branchId: win.branchId, createdById: shift.userId, createdAt: { gte: win.gte, lte: win.lte } }, _sum: { amountPiasters: true } });
    const cakeRefunds = await t.cakeOrder.aggregate({ where: { branchId: win.branchId, cancelledById: shift.userId, cancelledAt: { gte: win.gte, lte: win.lte } }, _sum: { refundPiasters: true } });
    // كاش التوصيل اللي اتقبض في الوردية دي بالذات (shiftId وقت التسليم)
    const deliveryCash = await t.deliveryOrder.aggregate({
      where: { shiftId: shift.id, status: "DELIVERED", paymentMethod: "CASH" },
      _sum: { totalPiasters: true } });
    const cakeCash = (deposits._sum.depositPiasters ?? 0) + (balances._sum.collectedPiasters ?? 0)
      - (expenses._sum.amountPiasters ?? 0) - (cakeRefunds._sum.refundPiasters ?? 0)
      + (deliveryCash._sum.totalPiasters ?? 0);
    const { expectedCashPiasters, variancePiasters } = shiftVariance({
      openingCashPiasters: shift.openingCashPiasters,
      cashSalesPiasters: cash._sum.totalPiasters ?? 0,
      cashCollectedPiasters: cakeCash,
      countedCashPiasters: input.countedCashPiasters,
    });
    const claim = await t.shift.updateMany({
      where: { id: shift.id, status: "OPEN" },
      data: {
        status: "CLOSED", closedAt: new Date(), expectedCashPiasters,
        countedCashPiasters: input.countedCashPiasters, variancePiasters,
      },
    });
    if (claim.count !== 1) throw new Error("الوردية اتقفلت في نفس اللحظة");
    if (variancePiasters !== 0)
      await postJournal(t, actor.id, shift.id, shiftVarianceJournal(variancePiasters));
    if (input.countedCashPiasters > 0)
      await postJournal(t, actor.id, shift.id, closingCashJournal(input.countedCashPiasters));
    const updated = await t.shift.findUniqueOrThrow({ where: { id: shift.id } });
    await writeAudit(t, {
      actorId: actor.id, action: "shift.close", entity: "Shift", entityId: shift.id,
      summary: `وردية اتقفلت: متوقع ${expectedCashPiasters / 100} ج معدود ${input.countedCashPiasters / 100} ج فرق ${variancePiasters / 100} ج`,
    });
    return updated;
  });
}

/* ================= مخزون: هالك وتسوية (منتج وخامة) ================= */
export interface WasteInput {
  branchId: string; productId?: string; ingredientId?: string; qtyMilli: number; reason: string;
  managerApproved?: boolean; managerId?: string; idempotencyKey?: string;
}
export async function wasteInventory(client: PrismaClient, actor: Actor, input: WasteInput) {
  guard(actor, "inventory.waste");
  assertBranch(actor, input.branchId); qtyInt(input.qtyMilli);
  if (!input.reason?.trim() || input.reason.length > 300) throw new Error("اكتب سبب الهالك");
  if (!input.productId === !input.ingredientId) throw new Error("اختار صنف أو خامة واحدة للهالك");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "inventory.waste", input.idempotencyKey,
      { branchId: input.branchId, productId: input.productId ?? null,
        ingredientId: input.ingredientId ?? null, qtyMilli: input.qtyMilli,
        reason: input.reason });
    if (dupId) return { costPiasters: 0, duplicate: true };
    await assertActiveBranch(t, input.branchId);
    if (input.productId) {
      // الهالك ما ياكلش محجوز توصيل/تورت؛ المنتهي بس هو اللي يتهلك فوق المتاح.
      const expiredAgg = await t.inventoryBatch.aggregate({
        where: { branchId: input.branchId, productId: input.productId,
          qtyMilli: { gt: 0 }, expiresAt: { lte: new Date() } },
        _sum: { qtyMilli: true } });
      if (input.qtyMilli > (await availableQty(t, input.branchId, input.productId))
          + (expiredAgg._sum.qtyMilli ?? 0))
        throw new Error("الهالك هياكل مخزون محجوز لتوصيل/تورت — راجع الكمية");
      const prod = await t.product.findUnique({ where: { id: input.productId } });
      if (!prod) throw new Error("الصنف مش موجود");
      assertWholeUnits(prod.sellBy, input.qtyMilli, prod.name);
    } else {
      const ing = await t.ingredient.findUnique({ where: { id: input.ingredientId! } });
      if (!ing) throw new Error("الخامة مش موجودة");
      assertWholeUnits(ing.baseUnit, input.qtyMilli, ing.name);
    }
    const cost = await deductFefo(t, {
      branchId: input.branchId, productId: input.productId, ingredientId: input.ingredientId,
      qtyMilli: input.qtyMilli,
      kind: "WASTE", allowExpired: true, refType: "Waste",
      refId: input.productId ?? input.ingredientId!, actorId: actor.id, reason: input.reason,
    });
    // هالك فوق حد الدور (كاشير/مصنع/مدير) محتاج موافق متفحص — الخصم
    // بيتلغي مع الـtransaction لو مفيش موافقة سليمة.
    await verifyApprover(t, actor, cost, roleCap(actor.role, "wasteCostPiasters"),
      input.managerApproved, input.managerId, input.branchId);
    await bindIdempotency(t, actor, "inventory.waste", input.idempotencyKey,
      input.productId ?? input.ingredientId!);
    await postJournal(t, actor.id, input.productId ?? input.ingredientId!, wasteJournal(cost, !!input.ingredientId));
    await writeAudit(t, {
      actorId: actor.id, action: "inventory.waste",
      entity: input.ingredientId ? "Ingredient" : "Product",
      entityId: input.productId ?? input.ingredientId,
      summary: `هالك ${input.ingredientId ? "خامة " : ""}${input.qtyMilli / 1000} سبب: ${input.reason} تكلفة ${cost / 100} ج${input.managerId ? ` بموافقة مدير (${input.managerId})` : ""}`,
    });
    return { costPiasters: cost };
  });
}
/** إعدام خامة منتهية/تالفة = هالك بسبب صريح، نفس الطريق والقيد. */
export async function disposeIngredient(client: PrismaClient, actor: Actor, input: Omit<WasteInput, "productId">) {
  return wasteInventory(client, actor, { ...input, reason: input.reason?.trim() ? `إعدام: ${input.reason.trim()}` : "" });
}

export interface AdjustInput {
  branchId: string; productId?: string; ingredientId?: string; deltaQtyMilli: number; reason: string;
  /** تكلفة وحدة التسوية الموجبة — إجبارية لو مفيش مخزون حالي يتسعر منه */
  unitCostPiasters?: number; expiresAt?: Date | string; idempotencyKey?: string;
  managerApproved?: boolean; managerId?: string;
}
export async function adjustInventory(client: PrismaClient, actor: Actor, input: AdjustInput) {
  guard(actor, "inventory.adjust");
  assertBranch(actor, input.branchId);
  if (!Number.isInteger(input.deltaQtyMilli) || Math.abs(input.deltaQtyMilli) > MAX_QTY_MILLI) throw new Error("التسوية مش سليمة");
  if (!input.reason?.trim() || input.reason.length > 300) throw new Error("اكتب سبب التسوية");
  if (input.deltaQtyMilli === 0) throw new Error("التسوية بصفر ملّهاش معنى");
  if (!input.productId === !input.ingredientId) throw new Error("اختار صنف أو خامة واحدة للتسوية");
  if (input.unitCostPiasters !== undefined) posInt(input.unitCostPiasters, "تكلفة الوحدة مش سليمة");
  const itemId = input.productId ?? input.ingredientId!;
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "inventory.adjust", input.idempotencyKey,
      { branchId: input.branchId, productId: input.productId ?? null,
        ingredientId: input.ingredientId ?? null, deltaQtyMilli: input.deltaQtyMilli,
        reason: input.reason, unitCostPiasters: input.unitCostPiasters ?? null,
        expiresAt: input.expiresAt ? new Date(input.expiresAt).toISOString() : null });
    if (dupId) return { ok: true, duplicate: true };
    await assertActiveBranch(t, input.branchId);
    if (input.deltaQtyMilli < 0 && input.productId) {
      const expiredAgg = await t.inventoryBatch.aggregate({
        where: { branchId: input.branchId, productId: input.productId,
          qtyMilli: { gt: 0 }, expiresAt: { lte: new Date() } },
        _sum: { qtyMilli: true } });
      if (-input.deltaQtyMilli > (await availableQty(t, input.branchId, input.productId))
          + (expiredAgg._sum.qtyMilli ?? 0))
        throw new Error("التسوية هتاكل مخزون محجوز لتوصيل/تورت — راجع الكمية");
    }
    if (input.productId) {
      const prod = await t.product.findUnique({ where: { id: input.productId } });
      if (!prod) throw new Error("الصنف مش موجود");
      assertWholeUnits(prod.sellBy, Math.abs(input.deltaQtyMilli), prod.name);
    } else {
      const ing = await t.ingredient.findUnique({ where: { id: input.ingredientId! } });
      if (!ing) throw new Error("الخامة مش موجودة");
      assertWholeUnits(ing.baseUnit, Math.abs(input.deltaQtyMilli), ing.name);
    }
    if (input.deltaQtyMilli < 0) {
      const adjCost = await deductFefo(t, {
        branchId: input.branchId, productId: input.productId, ingredientId: input.ingredientId,
        qtyMilli: -input.deltaQtyMilli,
        kind: "ADJUST", allowExpired: true, refType: "Adjust", refId: itemId, actorId: actor.id, reason: input.reason,
      });
      await verifyApprover(t, actor, adjCost, roleCap(actor.role, "adjustValuePiasters"),
        input.managerApproved, input.managerId, input.branchId);
      await postJournal(t, actor.id, itemId, adjustJournal2(-adjCost, !!input.ingredientId));
    } else {
      let shelfLifeDays: number | null = null;
      if (input.productId) {
        const product = await t.product.findUnique({ where: { id: input.productId } });
        if (!product) throw new Error("الصنف مش موجود");
        shelfLifeDays = product.shelfLifeDays;
      } else if (!(await t.ingredient.findUnique({ where: { id: input.ingredientId! } }))) {
        throw new Error("الخامة مش موجودة");
      }
      const bs = await t.inventoryBatch.findMany({ where: { branchId: input.branchId,
        ...(input.productId ? { productId: input.productId } : { ingredientId: input.ingredientId }),
        qtyMilli: { gt: 0 } } });
      const q = bs.reduce((a, b) => a + b.qtyMilli, 0);
      // زيادة من غير مخزون حالي ما تتسعرش بصفر — التكلفة لازم تتقال صراحة،
      // وإلا المخزون بيزيد في الدفاتر ببلاش والقيد بيبقى كذب.
      if (q === 0 && !input.unitCostPiasters)
        throw new Error("مفيش مخزون حالي للتسعير — دخّل تكلفة الوحدة للتسوية الموجبة");
      const unitCostPiasters = input.unitCostPiasters
        ?? Math.round(bs.reduce((a, b) => a + b.qtyMilli * b.unitCostPiasters, 0) / q);
      const expiresAt = input.expiresAt ? new Date(input.expiresAt)
        : shelfLifeDays ? new Date(Date.now() + shelfLifeDays * 86400_000) : null;
      if (expiresAt && (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()
          || expiresAt.getTime() > Date.now() + 5 * 365 * 86400_000))
        throw new Error("تاريخ الصلاحية لازم يكون في المستقبل");
      const inv = await t.inventoryBatch.create({
        data: {
          branchId: input.branchId, productId: input.productId ?? null,
          ingredientId: input.ingredientId ?? null, qtyMilli: input.deltaQtyMilli,
          unitCostPiasters, totalCostPiasters: lineCostPiasters(input.deltaQtyMilli, unitCostPiasters),
          expiresAt,
        },
      });
      await t.stockMovement.create({
        data: {
          branchId: input.branchId, inventoryBatchId: inv.id,
          productId: input.productId ?? null, ingredientId: input.ingredientId ?? null,
          kind: "ADJUST", qtyMilli: input.deltaQtyMilli, refType: "Adjust",
          refId: itemId, reason: input.reason, actorId: actor.id,
        },
      });
      // الزيادة ليها قيد زي النقص بالظبط: مخزون مدين قصاد تسوية دائنة.
      const adjValue = lineCostPiasters(input.deltaQtyMilli, unitCostPiasters);
      if (adjValue > MAX_MONEY_PIASTERS) throw new Error("قيمة التسوية أكبر من حد العملية الواحدة");
      await verifyApprover(t, actor, adjValue, roleCap(actor.role, "adjustValuePiasters"),
        input.managerApproved, input.managerId, input.branchId);
      await postJournal(t, actor.id, itemId, adjustJournal2(adjValue, !!input.ingredientId));
    }
    await bindIdempotency(t, actor, "inventory.adjust", input.idempotencyKey, itemId);
    await writeAudit(t, {
      actorId: actor.id, action: "inventory.adjust",
      entity: input.ingredientId ? "Ingredient" : "Product", entityId: itemId,
      summary: `تسوية ${input.ingredientId ? "خامة " : ""}${input.deltaQtyMilli / 1000} سبب: ${input.reason}`,
    });
    return { ok: true };
  });
}

/* ================= مصروفات ومشتريات ================= */
export async function createExpense(client: PrismaClient, actor: Actor, input: {
  branchId?: string; category: string; amountPiasters: number; note?: string;
  managerApproved?: boolean; managerId?: string; method?: string; idempotencyKey?: string;
}) {
  guard(actor, "expense.create");
  // مصروف المستخدم المرتبط بفرع بيتحسب على فرعه هو دايمًا — ما يترميش على فرع تاني.
  const branchId = actor.branchId && actor.role !== "OWNER" ? actor.branchId : (input.branchId ?? null);
  assertBranch(actor, branchId);
  if (!input.category?.trim() || input.category.length > 80) throw new Error("بند المصروف مش سليم");
  if (input.note && input.note.length > 300) throw new Error("ملحوظة المصروف طويلة زيادة");
  assertMoney(input.amountPiasters, "المبلغ لازم يكون أكبر من صفر");
  const method = payMethod(input.method);
  assertCashBranch(branchId, method);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "expense.create", input.idempotencyKey,
      { branchId, category: input.category.trim(), amountPiasters: input.amountPiasters,
        method, note: input.note ?? null });
    if (dupId) return t.expense.findUniqueOrThrow({ where: { id: dupId } });
    await verifyApprover(t, actor, input.amountPiasters, roleCap(actor.role, "expensePiasters"),
      input.managerApproved, input.managerId, branchId);
    const shift = branchId && method === "CASH" ? await drawerShift(t, actor, branchId, false) : null;
    const expense = await t.expense.create({
      data: { branchId, category: input.category.trim(), amountPiasters: input.amountPiasters, note: input.note ?? null, createdById: actor.id },
    });
    await postJournal(t, actor.id, expense.id, method === "CASH"
      ? expenseJournal(input.amountPiasters, input.category)
      : { source: "expense", summary: `مصروف ${input.category}`,
          lines: [{ account: ACC.expense, debitPiasters: input.amountPiasters, creditPiasters: 0 },
                  { account: ACC.card, debitPiasters: 0, creditPiasters: input.amountPiasters }] });
    if (branchId) await recordCashOut(t, { branchId, shiftId: shift?.id ?? null, kind: "EXPENSE",
      amountOutPiasters: input.amountPiasters, method, refType: "Expense", refId: expense.id, actorId: actor.id });
    await bindIdempotency(t, actor, "expense.create", input.idempotencyKey, expense.id);
    await writeAudit(t, { actorId: actor.id, action: "expense.create", entity: "Expense", entityId: expense.id,
      summary: `${input.category} ${input.amountPiasters / 100} ج${input.managerId ? ` بموافقة مدير (${input.managerId})` : ""}` });
    return expense;
  });
}

export async function createPurchase(client: PrismaClient, actor: Actor, input: {
  supplierId: string; branchId: string; idempotencyKey?: string;
  managerApproved?: boolean; managerId?: string;
  lines: { ingredientId: string; qtyMilli: number; unitCostPiasters: number; expiresAt?: Date | string }[];
}) {
  guard(actor, "purchase.create");
  assertBranch(actor, input.branchId);
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 100) throw new Error("أمر الشراء فاضي أو كبير زيادة");
  for (const l of input.lines) { qtyInt(l.qtyMilli); posInt(l.unitCostPiasters, "سعر مش سليم");
    if (l.expiresAt) { const ex = new Date(l.expiresAt).getTime();
      if (!Number.isFinite(ex) || ex <= Date.now() || ex > Date.now() + 5 * 365 * 86400_000)
        throw new Error("صلاحية الخامة لازم تكون في المستقبل"); } }
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const total = input.lines.reduce((a, l) => a + lineCostPiasters(l.qtyMilli, l.unitCostPiasters), 0);
    if (total > MAX_MONEY_PIASTERS) throw new Error("إجمالي الشراء أكبر من حد العملية الواحدة");
    const dupId = await claimIdempotency(t, actor, "purchase.create", input.idempotencyKey,
      { supplierId: input.supplierId, branchId: input.branchId,
        lines: [...input.lines].map((l) => ({ ingredientId: l.ingredientId,
          qtyMilli: l.qtyMilli, unitCostPiasters: l.unitCostPiasters,
          expiresAt: l.expiresAt ? new Date(l.expiresAt).toISOString() : null }))
          .sort((a, b) => a.ingredientId.localeCompare(b.ingredientId)
            || a.qtyMilli - b.qtyMilli || a.unitCostPiasters - b.unitCostPiasters) });
    if (dupId) return t.purchase.findUniqueOrThrow({ where: { id: dupId } });
    const supplier = await t.supplier.findUnique({ where: { id: input.supplierId } });
    if (!supplier || !supplier.active) throw new Error("المورد مش موجود أو متوقف");
    const branch = await t.branch.findUnique({ where: { id: input.branchId } });
    if (!branch || !branch.active) throw new Error("الفرع مش موجود أو متوقف");
    const ings = await t.ingredient.findMany({
      where: { id: { in: [...new Set(input.lines.map((l) => l.ingredientId))] }, active: true } });
    if (ings.length !== new Set(input.lines.map((l) => l.ingredientId)).size)
      throw new Error("في خامة مش موجودة أو متوقفة في الشراء");
    for (const l of input.lines)
      assertWholeUnits(ings.find((i) => i.id === l.ingredientId)!.baseUnit, l.qtyMilli);
    await verifyApprover(t, actor, total, roleCap(actor.role, "purchaseTotalPiasters"),
      input.managerApproved, input.managerId, input.branchId);
    const code = await nextCode(t, "شراء", t.purchase);
    const now = new Date();
    const purchase = await t.purchase.create({
      data: { code, supplierId: input.supplierId, branchId: input.branchId,
        totalPiasters: total, orderedTotalPiasters: total, createdById: actor.id,
        orderedAt: now, receivedAt: now, receivedById: actor.id,
        dueAt: new Date(now.getTime() + (supplier.paymentTermsDays ?? 0) * 86400_000) },
    });
    for (const l of input.lines) {
      const expiresAt = l.expiresAt ? new Date(l.expiresAt) : null;
      await t.purchaseLine.create({
        data: { purchaseId: purchase.id, ingredientId: l.ingredientId, qtyMilli: l.qtyMilli,
          receivedQtyMilli: l.qtyMilli, unitCostPiasters: l.unitCostPiasters,
          lineTotalPiasters: lineCostPiasters(l.qtyMilli, l.unitCostPiasters), expiresAt },
      });
      const inv = await t.inventoryBatch.create({
        data: { branchId: input.branchId, ingredientId: l.ingredientId, qtyMilli: l.qtyMilli,
          unitCostPiasters: l.unitCostPiasters,
          totalCostPiasters: lineCostPiasters(l.qtyMilli, l.unitCostPiasters), expiresAt },
      });
      await t.stockMovement.create({
        data: {
          branchId: input.branchId, inventoryBatchId: inv.id, ingredientId: l.ingredientId,
          kind: "PURCHASE_IN", qtyMilli: l.qtyMilli, refType: "Purchase", refId: purchase.id, actorId: actor.id,
        },
      });
      // تكلفة الخامة = متوسط مرجح لمخزونها الحالي + الشراء — مش آخر سعر
      // يمسح تاريخ المخزون الرخيص/الغالي اللي لسه في المخزن.
      const stock = await t.inventoryBatch.findMany({
        where: { ingredientId: l.ingredientId, qtyMilli: { gt: 0 } },
        select: { qtyMilli: true, unitCostPiasters: true, totalCostPiasters: true, consumedCostPiasters: true } });
      const stockQty = stock.reduce((a, b) => a + b.qtyMilli, 0);
      const stockValue = stock.reduce((a, b) => a + (b.totalCostPiasters > 0
        ? Math.max(0, b.totalCostPiasters - b.consumedCostPiasters)
        : lineCostPiasters(b.qtyMilli, b.unitCostPiasters)), 0);
      if (stockQty > 0)
        await t.ingredient.update({ where: { id: l.ingredientId },
          data: { costPiastersPerUnit: Math.round((stockValue * 1000) / stockQty) } });
    }
    await postJournal(t, actor.id, purchase.id, purchaseJournal(total));
    await bindIdempotency(t, actor, "purchase.create", input.idempotencyKey, purchase.id);
    await writeAudit(t, { actorId: actor.id, action: "purchase.create", entity: "Purchase", entityId: purchase.id, summary: `${code} إجمالي ${total / 100} ج` });
    return purchase;
  });
}

/** مرتجع شراء جزئي/كلي لمورد: خامات بتخرج FEFO والمستحق بيقل. */
export async function returnPurchase(client: PrismaClient, actor: Actor, input: {
  purchaseId: string; lines: { ingredientId: string; qtyMilli: number }[];
  reason?: string; idempotencyKey?: string;
}) {
  guard(actor, "purchase.create");
  if (!input.lines?.length || input.lines.length > 100) throw new Error("اختار خامات المرتجع");
  for (const l of input.lines) qtyInt(l.qtyMilli);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "purchase.return", input.idempotencyKey,
      { purchaseId: input.purchaseId,
        lines: [...input.lines].sort((a, b) => a.ingredientId.localeCompare(b.ingredientId)
          || a.qtyMilli - b.qtyMilli),
        reason: input.reason ?? null });
    if (dupId) return t.purchase.findUniqueOrThrow({ where: { id: dupId } });
    const purchase = await t.purchase.findUnique({
      where: { id: input.purchaseId }, include: { lines: true } });
    if (!purchase || purchase.status === "CANCELLED") throw new Error("أمر الشراء مش موجود أو ملغي");
    if (purchase.status === "ORDERED")
      throw new Error("الطلب لسه ما اتستلمش — إلغاؤه من غير مرتجع");
    if (purchase.branchId) assertBranch(actor, purchase.branchId);
    const branchId = purchase.branchId ?? actor.branchId;
    if (!branchId) throw new Error("فرع الشراء مش معروف — ما ينفعش مرتجع");
    // سطور نفس الخامة بتتجمع الأول، والسقف هو اللي اتشرى ناقص اللي
    // اترجع قبل كده — سطرين مكررين أو مرتجع تاني ما يعدّوش الكمية.
    const merged = new Map<string, number>();
    for (const l of input.lines)
      merged.set(l.ingredientId, (merged.get(l.ingredientId) ?? 0) + l.qtyMilli);
    const priorReturned = await t.stockMovement.groupBy({
      by: ["ingredientId"],
      where: { kind: "PURCHASE_RETURN", refType: "Purchase", refId: purchase.id },
      _sum: { qtyMilli: true } });
    const returnedQtyOf = (ingredientId: string) => Math.abs(
      priorReturned.find((x) => x.ingredientId === ingredientId)?._sum.qtyMilli ?? 0);
    const returnIngs = await t.ingredient.findMany({
      where: { id: { in: [...merged.keys()] } }, select: { id: true, baseUnit: true, name: true } });
    for (const [ingredientId, qtyMilli] of merged) {
      const ing = returnIngs.find((x) => x.id === ingredientId);
      if (ing) assertWholeUnits(ing.baseUnit, qtyMilli, ing.name);
    }
    let amount = 0, fefoCost = 0;
    for (const [ingredientId, qtyMilli] of merged) {
      const l = { ingredientId, qtyMilli };
      const boughtLines = purchase.lines.filter((x) => x.ingredientId === l.ingredientId);
      // السقف هو المستلم فعليًا (طلب جزئي الاستلام ما يرجعش اللي ما وصلش)
      const bought = boughtLines.reduce((a, x) => a
        + (x.receivedQtyMilli > 0 ? x.receivedQtyMilli
          : purchase.status === "PARTIALLY_RECEIVED" ? 0 : x.qtyMilli), 0);
      if (!bought || l.qtyMilli > bought - returnedQtyOf(l.ingredientId))
        throw new Error("مرتجع أكبر من اللي اتشرى ولسه ما اترجعش");
      fefoCost += await deductFefo(t, { branchId, ingredientId: l.ingredientId,
        qtyMilli: l.qtyMilli, kind: "PURCHASE_RETURN", refType: "Purchase",
        refId: purchase.id, actorId: actor.id, reason: input.reason?.slice(0, 200) });
      // المستحق بيقل بسعر الشراء نفسه تراكميًا — مش بتكلفة تشغيلة تانية
      // أغلى/أرخص طلعت FEFO، وإلا المورد يتحاسب على سعر ما باعش بيه.
      const boughtValue = boughtLines.reduce((a, x) => a + (x.qtyMilli > 0
        ? Math.round((x.lineTotalPiasters
            * (x.receivedQtyMilli > 0 ? x.receivedQtyMilli
              : purchase.status === "PARTIALLY_RECEIVED" ? 0 : x.qtyMilli)) / x.qtyMilli)
        : 0), 0);
      const priorQty = returnedQtyOf(l.ingredientId);
      const cumAmount = (q: number) => q >= bought ? boughtValue
        : Math.round((boughtValue * q) / bought);
      amount += cumAmount(priorQty + l.qtyMilli) - cumAmount(priorQty);
    }
    if (purchase.returnedPiasters + amount > purchase.totalPiasters)
      throw new Error("مرتجعات الشراء عدت إجماليه");
    const returnedPiasters = purchase.returnedPiasters + amount;
    const updated = await t.purchase.update({ where: { id: purchase.id }, data: {
      returnedPiasters,
      status: returnedPiasters >= purchase.totalPiasters
        && purchase.status !== "PARTIALLY_RECEIVED" ? "RETURNED" : purchase.status } });
    if (amount > 0 || fefoCost > 0)
      await postJournal(t, actor.id, purchase.id, purchaseReturnJournal(amount, fefoCost));
    await bindIdempotency(t, actor, "purchase.return", input.idempotencyKey, purchase.id);
    // اتدفع تمنه قبل المرتجع؟ المستحق بيقلب سالب = لينا فلوس عند المورد،
    // وده بيتقال صراحة وبيتسترد من شاشة دفع المورد مش بيتدفن.
    const [supPurchased, supPaid] = await Promise.all([
      t.purchase.aggregate({ where: { supplierId: purchase.supplierId, status: { not: "CANCELLED" } },
        _sum: { totalPiasters: true, returnedPiasters: true } }),
      t.supplierPayment.aggregate({ where: { supplierId: purchase.supplierId },
        _sum: { amountPiasters: true } })]);
    const supDue = (supPurchased._sum.totalPiasters ?? 0)
      - (supPurchased._sum.returnedPiasters ?? 0) - (supPaid._sum.amountPiasters ?? 0);
    await writeAudit(t, { actorId: actor.id, action: "purchase.return", entity: "Purchase",
      entityId: purchase.id,
      summary: `مرتجع شراء ${purchase.code} بقيمة ${amount / 100} ج — المستحق قل${supDue < 0 ? ` وبقى لينا ${-supDue / 100} ج عند المورد تتسترد` : ""}` });
    return updated;
  });
}

/** إلغاء شراء: البضاعة كلها ترجع والمستحق يتصفّر — لو اتستهلك منها
 *  حاجة الإلغاء الكلي بيترفض ويتعمل مرتجع جزئي. */
export async function cancelPurchase(client: PrismaClient, actor: Actor, purchaseId: string,
  reason?: string) {
  guard(actor, "purchase.create");
  const purchase = await client.purchase.findUnique({
    where: { id: purchaseId }, include: { lines: true } });
  if (!purchase || purchase.status === "CANCELLED") throw new Error("أمر الشراء مش موجود أو ملغي أصلًا");
  assertBranch(actor, purchase.branchId);
  // طلب لسه ما وصلش منه حاجة: إلغاء صريح من غير مرتجع ولا مخزون ولا قيد
  const receivedTotal = purchase.lines.reduce((a, l) => a + l.receivedQtyMilli, 0);
  if (purchase.status === "ORDERED"
      || (purchase.status === "PARTIALLY_RECEIVED" && receivedTotal === 0)) {
    return client.$transaction(async (tx) => {
      const t = tx as unknown as Tx;
      await serializeLedger(t);
      const claim = await t.purchase.updateMany({
        where: { id: purchaseId, status: purchase.status },
        data: { status: "CANCELLED", cancelledAt: new Date(),
          cancelReason: reason?.trim().slice(0, 200) || "إلغاء طلب شراء" } });
      if (claim.count !== 1) throw new Error("الطلب اتغيّر في نفس اللحظة");
      await writeAudit(t, { actorId: actor.id, action: "purchase.cancel",
        entity: "Purchase", entityId: purchaseId,
        summary: `اتلغى طلب شراء ${purchase.code} قبل الاستلام` });
      return t.purchase.findUniqueOrThrow({ where: { id: purchaseId } });
    });
  }
  // اللي اترجع قبل كده ما بيترجعش تاني — الإلغاء بيرجّع الباقي بس.
  const prior = await client.stockMovement.groupBy({
    by: ["ingredientId"],
    where: { kind: "PURCHASE_RETURN", refType: "Purchase", refId: purchaseId },
    _sum: { qtyMilli: true } });
  const boughtBy = new Map<string, number>();
  for (const l of purchase.lines)
    boughtBy.set(l.ingredientId, (boughtBy.get(l.ingredientId) ?? 0)
      + (l.receivedQtyMilli > 0 ? l.receivedQtyMilli
        : purchase.status === "PARTIALLY_RECEIVED" ? 0 : l.qtyMilli));
  const remaining = [...boughtBy].map(([ingredientId, qtyMilli]) => ({
    ingredientId,
    qtyMilli: qtyMilli - Math.abs(
      prior.find((x) => x.ingredientId === ingredientId)?._sum.qtyMilli ?? 0),
  })).filter((l) => l.qtyMilli > 0);
  if (!remaining.length && purchase.returnedPiasters < purchase.totalPiasters)
    throw new Error("الإلغاء ما كملش — اعمل مرتجع جزئي");
  const doReturn = remaining.length
    ? returnPurchase(client, actor, { purchaseId, lines: remaining,
        reason: reason ?? "إلغاء شراء" })
    : Promise.resolve(purchase);
  return doReturn.then(async (updated) => {
    if (updated.returnedPiasters < updated.totalPiasters)
      throw new Error("الإلغاء ما كملش — اعمل مرتجع جزئي");
    return client.$transaction(async (tx) => {
      const t = tx as unknown as Tx;
      const claim = await t.purchase.updateMany({
        where: { id: purchaseId, status: { not: "CANCELLED" } },
        data: { status: "CANCELLED", cancelledAt: new Date(),
          cancelReason: reason?.trim().slice(0, 200) || "إلغاء شراء" } });
      if (claim.count !== 1) throw new Error("الشراء اتغيّر في نفس اللحظة");
      await writeAudit(t, { actorId: actor.id, action: "purchase.cancel", entity: "Purchase",
        entityId: purchaseId, summary: `اتلغى شراء ${purchase.code} والبضاعة رجعت للمورد` });
      return t.purchase.findUniqueOrThrow({ where: { id: purchaseId } });
    });
  });
}

/* ================= مرتجع / تعليق فواتير ================= */
export async function createSaleReturn(client: PrismaClient, actor: Actor, input: {
  saleId: string; reason: string; refundMethod?: string; idempotencyKey: string;
  lines: { saleLineId: string; qtyMilli: number }[];
  managerApproved?: boolean; managerId?: string;
}) {
  guard(actor, "sale.return");
  if (!input.reason?.trim() || input.reason.length > 300) throw new Error("اكتب سبب المرتجع");
  if (!input.lines?.length || input.lines.length > 100) throw new Error("اختار صنف للمرتجع");
  if (!input.idempotencyKey || input.idempotencyKey.length > 128) throw new Error("مفتاح عدم تكرار المرتجع ناقص");
  const aggregated = new Map<string, number>();
  for (const r of input.lines) { qtyInt(r.qtyMilli, "كمية مرتجع مش سليمة");
    aggregated.set(r.saleLineId, (aggregated.get(r.saleLineId) ?? 0) + r.qtyMilli); }
  const payloadHash = payloadHashOf({ saleId: input.saleId, reason: input.reason.trim(),
    refundMethod: input.refundMethod ?? null,
    lines: [...aggregated].sort(([a], [b]) => a.localeCompare(b)) });
  const existing = await client.saleReturn.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (existing) {
    assertBranch(actor, existing.branchId);
    assertSamePayload(existing.payloadHash, payloadHash, "المرتجع");
    return { saleReturn: existing, duplicate: true };
  }
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dup = await t.saleReturn.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (dup) { assertSamePayload(dup.payloadHash, payloadHash, "المرتجع");
      return { saleReturn: dup, duplicate: true }; }
    const sale = await t.sale.findUnique({ where: { id: input.saleId }, include: { lines: true, payments: true } });
    if (!sale) throw new Error("الفاتورة مش موجودة");
    assertBranch(actor, sale.branchId);
    const refundMethod = input.refundMethod ?? (sale.payments[0]?.method ?? sale.paymentMethod);
    if (!["CASH","CARD","WALLET","CREDIT"].includes(refundMethod)) throw new Error("طريقة الرد مش معروفة");
    if (refundMethod === "CREDIT" && !sale.customerId)
      throw new Error("الرد لرصيد عميل محتاج عميل على الفاتورة الأصلية");
    // حساب مسبق تراكمي: المرتجع الجزئي بياخد فرق التراكميين فمجموع
    // الأجزاء = الكل بالقرش، والتكلفة كذلك.
    const priorLines = await t.saleReturnLine.findMany({
      where: { saleLineId: { in: [...aggregated.keys()] } },
      select: { saleLineId: true, amountPiasters: true, costPiasters: true } });
    const returnProducts = await t.product.findMany({
      where: { id: { in: sale.lines.map((l: any) => l.productId) } },
      select: { id: true, sellBy: true, name: true } });
    const plan = [...aggregated].map(([saleLineId, qtyMilli]) => {
      const line = sale.lines.find((l:any)=>l.id===saleLineId);
      if (!line) throw new Error("بند مش في الفاتورة دي");
      const rp = returnProducts.find((x) => x.id === line.productId);
      if (rp) assertWholeUnits(rp.sellBy, qtyMilli, rp.name);
      if (line.returnedQtyMilli + qtyMilli > line.qtyMilli) throw new Error("المرتجع أكبر من اللي اتباع");
      const subtotal = sale.subtotalPiasters || sale.totalPiasters + sale.discountPiasters;
      const priorAmount = priorLines.filter((x) => x.saleLineId === saleLineId)
        .reduce((a, x) => a + x.amountPiasters, 0);
      const priorCost = priorLines.filter((x) => x.saleLineId === saleLineId)
        .reduce((a, x) => a + x.costPiasters, 0);
      const amount = cumulativeReturnAmount(line.lineTotalPiasters,
        line.returnedQtyMilli + qtyMilli, line.qtyMilli, subtotal, sale.discountPiasters) - priorAmount;
      const cost = cumulativeReturnCost(line.lineCostPiasters,
        line.returnedQtyMilli + qtyMilli, line.qtyMilli) - priorCost;
      return { line, qtyMilli, amount, cost };
    });
    const total = plan.reduce((a, x) => a + x.amount, 0);
    await verifyApprover(t, actor, total, roleCap(actor.role, "returnTotalPiasters"),
      input.managerApproved, input.managerId, sale.branchId);
    const paidByMethod = sale.payments.filter((x:any)=>x.method===refundMethod)
        .reduce((a:number,x:any)=>a+x.amountPiasters,0)
      || (sale.paymentMethod===refundMethod ? sale.totalPiasters : 0);
    const priorRefunds = await t.saleReturn.aggregate({
      where: { saleId: sale.id, refundMethod }, _sum: { totalPiasters: true } });
    if ((priorRefunds._sum.totalPiasters ?? 0) + total > paidByMethod)
      throw new Error("الرد بالطريقة دي أكبر من اللي اتدفع بيها أصلًا");

    const shift = refundMethod === "CASH"
      ? await drawerShift(t, actor, sale.branchId) : null;
    const code = await nextCode(t, "مرتجع", t.saleReturn);
    const ret = await t.saleReturn.create({ data: { code, saleId: sale.id, branchId: sale.branchId, shiftId: shift?.id ?? null,
      refundMethod, totalPiasters: total, payloadHash,
      reason: input.reason.trim().slice(0,200), idempotencyKey: input.idempotencyKey, createdById: actor.id } });
    let costTotal = 0, restockedCost = 0;
    for (const { line, qtyMilli, amount, cost } of plan) {
      // التخصيص على تشغيلات البيع الأصلية ناقص اللي مرتجعات سابقة خدته من
      // نفس التشغيلات — نفس الكمية ما ترجعش مرتين، والمنتهي بيروح هالك
      // متسجل (restocked=false) ومش بيرجع مخزون قابل للبيع أبدًا.
      const moves = await t.stockMovement.findMany({
        where: { refType: "Sale", refId: sale.id, productId: line.productId, kind: "SALE" },
        orderBy: { createdAt: "asc" } });
      const priorAllocs = await t.saleReturnAllocation.findMany({
        where: { returnLine: { productId: line.productId, saleReturn: { saleId: sale.id } } },
        select: { inventoryBatchId: true, qtyMilli: true, costPiasters: true } });
      const priorByBatch = new Map<string, number>();
      const priorCostByBatch = new Map<string, number>();
      for (const a of priorAllocs) if (a.inventoryBatchId) {
        priorByBatch.set(a.inventoryBatchId, (priorByBatch.get(a.inventoryBatchId) ?? 0) + a.qtyMilli);
        priorCostByBatch.set(a.inventoryBatchId, (priorCostByBatch.get(a.inventoryBatchId) ?? 0) + a.costPiasters);
      }
      // تكلفة كل تشغيلة الأصلية من حركات البيع نفسها — المرتجع بياخد
      // تكلفة وحداته من تشغيلتها، مش نسبة من إجمالي سطر مخلوط الأسعار
      // كانت بتخصم من تشغيلة رخيصة أكتر من اللي اتستهلك منها فتقلب
      // consumedCost سالب وتخترع تكلفة مستقبلية.
      const soldByBatch = new Map<string, { qty: number; cost: number }>();
      for (const m of moves) if (m.inventoryBatchId) {
        const cur = soldByBatch.get(m.inventoryBatchId) ?? { qty: 0, cost: 0 };
        cur.qty += -m.qtyMilli; cur.cost += m.costPiasters;
        soldByBatch.set(m.inventoryBatchId, cur);
      }
      const retLine = await t.saleReturnLine.create({ data: { returnId: ret.id, saleLineId: line.id,
        productId: line.productId, qtyMilli, amountPiasters: amount, costPiasters: cost,
        restockedQtyMilli: 0 } });
      let left = qtyMilli, restockedQty = 0, restockedLineCost = 0, lineCost = 0;
      for (const [batchId, sold] of soldByBatch) {
        if (left <= 0) break;
        const priorQty = priorByBatch.get(batchId) ?? 0;
        const available = sold.qty - priorQty;
        if (available <= 0) continue;
        const take = Math.min(left, available);
        const batch = await t.inventoryBatch.findUnique({ where: { id: batchId } });
        const expired = !batch || (!!batch.expiresAt && batch.expiresAt < new Date());
        // تراكمي جوه التشغيلة نفسها: مجموع أجزائها = تكلفتها الأصلية
        // بالقرش، وعمره ما يعدي اللي اتستهلك منها فعلًا.
        const priorBatchCost = priorCostByBatch.get(batchId) ?? 0;
        const cumBatchCost = priorQty + take >= sold.qty ? sold.cost
          : Math.round((sold.cost * (priorQty + take)) / sold.qty);
        const takeCost = Math.max(0, Math.min(cumBatchCost - priorBatchCost,
          batch?.consumedCostPiasters ?? cumBatchCost - priorBatchCost));
        await t.saleReturnAllocation.create({ data: {
          returnLineId: retLine.id, inventoryBatchId: batchId, qtyMilli: take,
          restocked: !expired, unitCostPiasters: batch?.unitCostPiasters ?? 0,
          costPiasters: takeCost } });
        lineCost += takeCost;
        if (!expired && batch) {
          await t.inventoryBatch.update({ where: { id: batch.id }, data: {
            qtyMilli: { increment: take },
            consumedCostPiasters: { decrement: takeCost } } });
          await t.stockMovement.create({ data: { branchId: sale.branchId, inventoryBatchId: batch.id,
            productId: line.productId, kind: "RETURN_IN", qtyMilli: take, costPiasters: takeCost,
            refType: "SaleReturn", refId: ret.id, reason: input.reason, actorId: actor.id } });
          restockedQty += take;
          restockedLineCost += takeCost;
        }
        left -= take;
      }
      if (left > 0) {
        // بيع قديم من غير حركات تشغيلات: ما نخترعش مخزون — هالك متسجل
        // بتكلفته النسبية الباقية من السطر.
        const legacyCost = Math.max(0, cost - lineCost);
        await t.saleReturnAllocation.create({ data: {
          returnLineId: retLine.id, inventoryBatchId: null, qtyMilli: left,
          restocked: false, unitCostPiasters: 0, costPiasters: legacyCost } });
        lineCost += legacyCost;
      }
      await t.saleReturnLine.update({ where: { id: retLine.id }, data: {
        restockedQtyMilli: restockedQty, costPiasters: lineCost } });
      const upd = await t.saleLine.updateMany({
        where: { id: line.id, returnedQtyMilli: { lte: line.qtyMilli - qtyMilli } },
        data: { returnedQtyMilli: { increment: qtyMilli } } });
      if (upd.count !== 1) throw new Error("المرتجع اتسجل في نفس اللحظة — حدّث وحاول تاني");
      costTotal += lineCost; restockedCost += restockedLineCost;
    }
    const updated = await t.saleReturn.update({ where: { id: ret.id },
      data: { costPiasters: costTotal, restockedCostPiasters: restockedCost } });
    await postJournal(t, actor.id, ret.id, returnJournal(total, restockedCost, costTotal, refundMethod));
    await recordCashOut(t, { branchId: sale.branchId, shiftId: shift?.id ?? null, kind: "RETURN",
      amountOutPiasters: total, method: refundMethod, refType: "SaleReturn", refId: ret.id, actorId: actor.id });
    if (refundMethod === "CREDIT" && sale.customerId)
      await t.customer.update({ where: { id: sale.customerId },
        data: { creditPiasters: { increment: total } } });
    if (sale.customerId) {
      await t.customer.update({ where: { id: sale.customerId },
        data: { spentPiasters: { decrement: total } } });
      // استرجاع نقاط الولاء المكتسبة على الجزء المرتجع تراكميًا
      const earnTxns = await t.loyaltyTransaction.findMany({
        where: { customerId: sale.customerId, kind: "EARN", refType: "Sale", refId: sale.id } });
      const earned = earnTxns.reduce((a, x) => a + x.points, 0);
      if (earned > 0 && sale.totalPiasters > 0) {
        const priorReturns = await t.saleReturn.aggregate({
          where: { saleId: sale.id, id: { not: ret.id } }, _sum: { totalPiasters: true } });
        const cumBefore = Math.floor(earned * (priorReturns._sum.totalPiasters ?? 0) / sale.totalPiasters);
        const cumAfter = Math.floor(earned * ((priorReturns._sum.totalPiasters ?? 0) + total) / sale.totalPiasters);
        const claw = Math.max(0, cumAfter - cumBefore);
        if (claw > 0)
          await clawbackLoyalty(t, { customerId: sale.customerId, points: claw,
            refType: "SaleReturn", refId: ret.id, actorId: actor.id });
      }
    }
    // لو الفاتورة ليها مستند ETA، المرتجع بيولّد إشعار دائن في الطابور في
    // نفس الـtransaction — مش خطوة منفصلة تتنسي.
    const etaDoc = await t.etaDocument.findFirst({
      where: { saleId: sale.id, kind: { not: "CREDIT_NOTE" } } });
    if (etaDoc) await queueEtaCreditNoteTx(t, actor, sale, updated);
    await writeAudit(t, { actorId: actor.id, action: "sale.return", entity: "SaleReturn", entityId: ret.id,
      summary: `${code} من ${sale.code} رد ${total / 100} ج — ${input.reason}${input.managerId ? ` بموافقة مدير (${input.managerId})` : ""}` });
    return { saleReturn: updated, duplicate: false };
  });
}
export async function holdInvoice(client: PrismaClient, actor: Actor, input: { branchId: string; label?: string; cart: Record<string, number>; discountBps?: number; idempotencyKey?: string }) {
  guard(actor, "invoice.hold"); assertBranch(actor, input.branchId);
  // التعليق مش بيع: خصم فوق الحد يتعّلق عادي، وموافقة المدير بتتطلب عند الإتمام.
  if (!Number.isInteger(input.discountBps ?? 0) || (input.discountBps ?? 0) < 0 || (input.discountBps ?? 0) > 5000)
    throw new Error("نسبة الخصم مش سليمة");
  const entries = Object.entries(input.cart ?? {});
  if (!entries.length || entries.length > 100) throw new Error("مفيش فاتورة تتعّلق");
  for (const [, q] of entries) qtyInt(q, "كمية معلقة مش سليمة");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "invoice.hold", input.idempotencyKey,
      { branchId: input.branchId, cart: input.cart, discountBps: input.discountBps ?? 0, label: input.label ?? null });
    if (dupId) return t.heldInvoice.findUniqueOrThrow({ where: { id: dupId } });
    await assertActiveBranch(t, input.branchId);
    const prods = await t.product.findMany({
      where: { id: { in: entries.map(([id]) => id) }, active: true } });
    if (prods.length !== entries.length) throw new Error("في صنف مش موجود في المعلقة");
    for (const [id, q] of entries)
      assertWholeUnits(prods.find((p) => p.id === id)!.sellBy, q);
    const code = await nextCode(t, "معلقة", t.heldInvoice);
    const held = await t.heldInvoice.create({ data: { code, branchId: input.branchId, userId: actor.id,
      label: (input.label?.trim() || code).slice(0,60),
      cartJson: JSON.stringify(Object.fromEntries(entries)),
      priceSnapshotJson: JSON.stringify(Object.fromEntries(prods.map((p) => [p.id, p.pricePiasters]))),
      expiresAt: new Date(Date.now() + 24 * 3600_000),
      discountBps: input.discountBps ?? 0 } });
    await bindIdempotency(t, actor, "invoice.hold", input.idempotencyKey, held.id);
    await writeAudit(t, { actorId: actor.id, action: "invoice.hold", entity: "HeldInvoice", entityId: held.id, summary: `${code} اتعلّقت (${entries.length} صنف)` });
    return held;
  });
}
export async function recallInvoice(client: PrismaClient, actor: Actor, id: string) {
  guard(actor, "invoice.hold");
  const pre = await client.heldInvoice.findUnique({ where: { id } });
  if (pre && pre.status === "HELD" && pre.expiresAt && pre.expiresAt.getTime() < Date.now()) {
    assertBranch(actor, pre.branchId);
    if (pre.userId !== actor.id && actor.role !== "OWNER" && actor.role !== "ADMIN")
      throw new Error("دي فاتورة معلقة بتاعة كاشير تاني");
    // بره الـtransaction: التحديث لو جوه واترمى خطأ بعده بيتلغي معاها
    // والمنتهية بتفضل HELD للأبد.
    await client.heldInvoice.updateMany({ where: { id, status: "HELD" }, data: { status: "EXPIRED" } });
    throw new Error("الفاتورة المعلقة انتهت — اعمل فاتورة جديدة بالأسعار الحالية");
  }
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const held = await t.heldInvoice.findUnique({ where: { id } });
    if (!held || held.status !== "HELD") throw new Error("الفاتورة المعلقة مش موجودة");
    assertBranch(actor, held.branchId);
    if (held.userId !== actor.id && actor.role !== "OWNER" && actor.role !== "ADMIN") throw new Error("دي فاتورة معلقة بتاعة كاشير تاني");
    if (held.expiresAt && held.expiresAt.getTime() < Date.now())
      throw new Error("الفاتورة المعلقة انتهت — اعمل فاتورة جديدة بالأسعار الحالية");
    // الاستدعاء ما بيستهلكش: الاستهلاك بيحصل بنجاح البيع (heldInvoiceId)
    const snapshot = held.priceSnapshotJson
      ? JSON.parse(held.priceSnapshotJson) as Record<string, number> : {};
    const prods = await t.product.findMany({ where: { id: { in: Object.keys(snapshot) } } });
    const priceChanged = prods.some((p) => snapshot[p.id] !== undefined && snapshot[p.id] !== p.pricePiasters);
    await writeAudit(t, { actorId: actor.id, action: "invoice.recall", entity: "HeldInvoice", entityId: id,
      summary: `${held.code} اتستدعيت${priceChanged ? " — السعر اتغيّر من وقت التعليق" : ""}` });
    return { ...held, cart: JSON.parse(held.cartJson) as Record<string, number>,
      priceSnapshot: snapshot, priceChanged };
  });
}
export async function cancelHeldInvoice(client: PrismaClient, actor: Actor, id: string) {
  guard(actor, "invoice.hold");
  const held = await client.heldInvoice.findUnique({ where: { id } });
  if (!held || held.status !== "HELD") throw new Error("الفاتورة المعلقة مش موجودة");
  assertBranch(actor, held.branchId);
  if (held.userId !== actor.id && actor.role !== "OWNER" && actor.role !== "ADMIN") throw new Error("دي فاتورة معلقة بتاعة كاشير تاني");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const claim = await t.heldInvoice.updateMany({ where: { id, status: "HELD" }, data: { status: "CANCELLED" } });
    if (claim.count !== 1) throw new Error("المعلقة اتغيّرت في نفس اللحظة");
    await writeAudit(t, { actorId: actor.id, action: "invoice.cancelHeld", entity: "HeldInvoice",
      entityId: id, summary: `${held.code} المعلقة اتلغت` });
    return t.heldInvoice.findUniqueOrThrow({ where: { id } });
  });
}

/* ================= إلغاء تورتة برد العربون ================= */
export async function cancelCakeOrder(client: PrismaClient, actor: Actor, orderId: string, input: {
  refundPiasters: number; reason: string; refundMethod?: string; idempotencyKey?: string;
  managerApproved?: boolean; managerId?: string;
}) {
  guard(actor, "cake.cancel");
  nonNegInt(input.refundPiasters, "مبلغ الرد مش سليم");
  if (!input.reason?.trim() || input.reason.length > 200) throw new Error("اكتب سبب الإلغاء");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const order = await t.cakeOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new Error("الطلب مش موجود");
    assertBranch(actor, order.branchId);
    const refundMethod = payMethod(input.refundMethod, order.depositMethod || "CASH");
    // الرد بنفس طريقة قبض العربون — عربون فيزا ما يطلعش كاش من الدرج.
    if (input.refundPiasters > 0 && refundMethod !== (order.depositMethod || "CASH"))
      throw new Error("رد العربون لازم يكون بنفس طريقة دفعه الأصلية");
    // إعادة نفس المفتاح بعد الإلغاء بترجع الطلب نفسه، مش خطأ حالة.
    const dupId = await claimIdempotency(t, actor, "cake.cancel", input.idempotencyKey,
      { orderId, refundPiasters: input.refundPiasters, refundMethod, reason: input.reason.trim() });
    if (dupId) return t.cakeOrder.findUniqueOrThrow({ where: { id: dupId } });
    if (order.status === "DELIVERED" || order.status === "CANCELLED") throw new Error("الطلب ده ما بيتلغيش في حالته دي");
    if (input.refundPiasters > order.depositPiasters) throw new Error("الرد أكبر من العربون المدفوع");
    // جاهز واتعمل خلاص: الرد الكامل قرار إدارة بس
    if (order.status === "READY" && actor.role === "CASHIER" && input.refundPiasters > 0)
      throw new Error("التورتة جاهزة — رد العربون قرار المدير");
    await verifyApprover(t, actor, input.refundPiasters, roleCap(actor.role, "returnTotalPiasters"),
      input.managerApproved, input.managerId, order.branchId);
    const shift = input.refundPiasters > 0 && refundMethod === "CASH"
      ? await drawerShift(t, actor, order.branchId) : null;
    const claim = await t.cakeOrder.updateMany({ where: { id: orderId, status: order.status },
      data: { status: "CANCELLED", refundPiasters: input.refundPiasters, refundMethod,
        cancelReason: input.reason.trim(),
        cancelledAt: new Date(), cancelledById: actor.id } });
    if (claim.count !== 1) throw new Error("الطلب اتغيّر في نفس اللحظة — حدّث وحاول تاني");
    const updated = await t.cakeOrder.findUniqueOrThrow({ where: { id: orderId } });
    if (order.depositPiasters > 0) await postJournal(t, actor.id, order.id,
      cakeCancelJournal2(order.depositPiasters, input.refundPiasters, refundMethod));
    await recordCashOut(t, { branchId: order.branchId, shiftId: shift?.id ?? null, kind: "CAKE_REFUND",
      amountOutPiasters: input.refundPiasters, method: refundMethod,
      refType: "CakeOrder", refId: order.id, actorId: actor.id });
    await bindIdempotency(t, actor, "cake.cancel", input.idempotencyKey, order.id);
    await writeAudit(t, { actorId: actor.id, action: "cake.cancel", entity: "CakeOrder", entityId: orderId,
      summary: `${order.code} اتلغى: اترد ${input.refundPiasters / 100} ج من عربون ${order.depositPiasters / 100} ج — ${input.reason.trim()}` });
    return updated;
  });
}

/* ================= دفع مستحقات الموردين ================= */
export async function paySupplier(client: PrismaClient, actor: Actor, input: {
  supplierId: string; amountPiasters: number; method: string; note?: string;
  branchId?: string; idempotencyKey?: string; managerApproved?: boolean; managerId?: string;
}) {
  guard(actor, "supplier.pay");
  assertMoney(input.amountPiasters, "المبلغ لازم يكون أكبر من صفر");
  if (!["CASH", "BANK"].includes(input.method)) throw new Error("طريقة الدفع مش سليمة");
  if (input.note && input.note.length > 300) throw new Error("ملحوظة الدفع طويلة زيادة");
  const branchId = actor.branchId && actor.role !== "OWNER" ? actor.branchId : (input.branchId ?? null);
  if (branchId) assertBranch(actor, branchId);
  assertCashBranch(branchId, input.method);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t); // دفعتين في نفس اللحظة ما يعدوش المستحق مع بعض
    const dupId = await claimIdempotency(t, actor, "supplier.pay", input.idempotencyKey,
      { supplierId: input.supplierId, amountPiasters: input.amountPiasters, method: input.method,
        branchId, note: input.note ?? null });
    if (dupId) return t.supplierPayment.findUniqueOrThrow({ where: { id: dupId } });
    const supplier = await t.supplier.findUnique({ where: { id: input.supplierId } });
    if (!supplier || !supplier.active) throw new Error("المورد مش موجود أو متوقف");
    await verifyApprover(t, actor, input.amountPiasters, roleCap(actor.role, "purchaseTotalPiasters"),
      input.managerApproved, input.managerId, branchId);
    const [purchased, returned, paid] = await Promise.all([
      t.purchase.aggregate({ where: { supplierId: input.supplierId, status: { not: "CANCELLED" } },
        _sum: { totalPiasters: true } }),
      t.purchase.aggregate({ where: { supplierId: input.supplierId, status: { not: "CANCELLED" } },
        _sum: { returnedPiasters: true } }),
      t.supplierPayment.aggregate({ where: { supplierId: input.supplierId }, _sum: { amountPiasters: true } }),
    ]);
    const due = (purchased._sum.totalPiasters ?? 0) - (returned._sum.returnedPiasters ?? 0)
      - (paid._sum.amountPiasters ?? 0);
    if (due <= 0) throw new Error(due < 0
      ? `مفيش مستحق للمورد — لينا عنده ${-due / 100} ج تتسترد`
      : "مفيش مستحق للمورد دلوقتي — أي مبلغ أكبر من المستحق");
    if (input.amountPiasters > due) throw new Error(`المبلغ أكبر من المستحق (${due / 100} ج)`);
    const payment = await t.supplierPayment.create({ data: {
      supplierId: input.supplierId, amountPiasters: input.amountPiasters, method: input.method,
      note: input.note?.slice(0, 200) ?? null, createdById: actor.id } });
    await postJournal(t, actor.id, payment.id, supplierPaymentJournal(input.amountPiasters, input.method));
    if (branchId && input.method === "CASH") {
      const shift = await drawerShift(t, actor, branchId, false);
      await recordCashOut(t, { branchId, shiftId: shift?.id ?? null, kind: "SUPPLIER_PAY",
        amountOutPiasters: input.amountPiasters, refType: "SupplierPayment", refId: payment.id, actorId: actor.id });
    }
    await bindIdempotency(t, actor, "supplier.pay", input.idempotencyKey, payment.id);
    await writeAudit(t, { actorId: actor.id, action: "supplier.pay", entity: "Supplier", entityId: input.supplierId,
      summary: `اتدفع ${input.amountPiasters / 100} ج لـ${supplier.name} — باقي مستحق ${(due - input.amountPiasters) / 100} ج` });
    return payment;
  });
}

/** استرداد فلوس من مورد: مرتجع شراء كان اتدفع تمنه فبقى لينا رصيد
 *  عنده (مستحق سالب). الاسترداد حركة عكسية موثقة بقيد ودرج وتدقيق،
 *  بسقف الرصيد اللي لينا بالظبط — مش دفعة سالبة مخفية. */
export async function refundSupplier(client: PrismaClient, actor: Actor, input: {
  supplierId: string; amountPiasters: number; method: string; note?: string;
  branchId?: string; idempotencyKey?: string; managerApproved?: boolean; managerId?: string;
}) {
  guard(actor, "supplier.pay");
  assertMoney(input.amountPiasters, "المبلغ لازم يكون أكبر من صفر");
  if (!["CASH", "BANK"].includes(input.method)) throw new Error("طريقة الاسترداد مش سليمة");
  if (input.note && input.note.length > 300) throw new Error("ملحوظة الاسترداد طويلة زيادة");
  const branchId = actor.branchId && actor.role !== "OWNER" ? actor.branchId : (input.branchId ?? null);
  if (branchId) assertBranch(actor, branchId);
  assertCashBranch(branchId, input.method);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "supplier.refund", input.idempotencyKey,
      { supplierId: input.supplierId, amountPiasters: input.amountPiasters, method: input.method,
        branchId, note: input.note ?? null });
    if (dupId) return t.supplierPayment.findUniqueOrThrow({ where: { id: dupId } });
    const supplier = await t.supplier.findUnique({ where: { id: input.supplierId } });
    if (!supplier) throw new Error("المورد مش موجود");
    await verifyApprover(t, actor, input.amountPiasters, roleCap(actor.role, "purchaseTotalPiasters"),
      input.managerApproved, input.managerId, branchId);
    const [purchased, paid] = await Promise.all([
      t.purchase.aggregate({ where: { supplierId: input.supplierId, status: { not: "CANCELLED" } },
        _sum: { totalPiasters: true, returnedPiasters: true } }),
      t.supplierPayment.aggregate({ where: { supplierId: input.supplierId },
        _sum: { amountPiasters: true } }),
    ]);
    const receivable = (paid._sum.amountPiasters ?? 0)
      - ((purchased._sum.totalPiasters ?? 0) - (purchased._sum.returnedPiasters ?? 0));
    if (receivable <= 0) throw new Error("مفيش فلوس لينا عند المورد ده تتسترد");
    if (input.amountPiasters > receivable)
      throw new Error(`الاسترداد أكبر من اللي لينا عند المورد (${receivable / 100} ج)`);
    const payment = await t.supplierPayment.create({ data: {
      supplierId: input.supplierId, amountPiasters: -input.amountPiasters, method: input.method,
      note: input.note?.slice(0, 200) ?? "استرداد بعد مرتجع شراء مدفوع",
      createdById: actor.id } });
    await postJournal(t, actor.id, payment.id,
      supplierRefundJournal(input.amountPiasters, input.method));
    if (branchId && input.method === "CASH") {
      const shift = await drawerShift(t, actor, branchId, false);
      await recordCash(t, { branchId, shiftId: shift?.id ?? null, kind: "SUPPLIER_REFUND",
        amountPiasters: input.amountPiasters, refType: "SupplierPayment",
        refId: payment.id, actorId: actor.id });
    }
    await bindIdempotency(t, actor, "supplier.refund", input.idempotencyKey, payment.id);
    await writeAudit(t, { actorId: actor.id, action: "supplier.refund", entity: "Supplier",
      entityId: input.supplierId,
      summary: `اتسترد ${input.amountPiasters / 100} ج من ${supplier.name} — باقي لينا عنده ${(receivable - input.amountPiasters) / 100} ج` });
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
  idempotencyKey?: string;
}) {
  guard(actor, "product.manage"); assertGlobalScope(actor);
  const name = cleanName(input.name, "اسم الصنف");
  if (!["WEIGHT", "PIECE", "BOX"].includes(input.sellBy)) throw new Error("طريقة البيع مش سليمة");
  posInt(input.pricePiasters, "السعر لازم يكون أكبر من صفر");
  if (!Number.isInteger(input.shelfLifeDays) || input.shelfLifeDays < 1 || input.shelfLifeDays > 90) throw new Error("أيام الصلاحية مش سليمة");
  if (!Number.isInteger(input.minStockQtyMilli) || input.minStockQtyMilli < 0 || input.minStockQtyMilli > MAX_QTY_MILLI) throw new Error("الحد الأدنى مش سليم");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "product.create", input.idempotencyKey,
      { name, category: input.category.trim(), sellBy: input.sellBy,
        pricePiasters: input.pricePiasters, shelfLifeDays: input.shelfLifeDays,
        minStockQtyMilli: input.minStockQtyMilli });
    if (dupId) return t.product.findUniqueOrThrow({ where: { id: dupId } });
    if ((await t.product.findMany({ select: { name: true, normalizedName: true } }))
        .some((x) => (x.normalizedName ?? normalizeName(x.name)) === normalizeName(name)))
      throw new Error("في صنف بنفس الاسم أصلًا");
    const catName = cleanName(input.category, "القسم");
    const category = await t.category.upsert({ where: { name: catName }, create: { name: catName, sort: 99 }, update: {} });
    const code = `item-${(await t.product.count()) + 1}-${Date.now().toString(36)}`;
    const product = await t.product.create({ data: { code, name, normalizedName: normalizeName(name),
      categoryId: category.id, sellBy: input.sellBy,
      pricePiasters: input.pricePiasters, shelfLifeDays: input.shelfLifeDays, minStockQtyMilli: input.minStockQtyMilli } });
    await t.productPriceHistory.create({ data: {
      productId: product.id, pricePiasters: input.pricePiasters, createdById: actor.id } });
    await bindIdempotency(t, actor, "product.create", input.idempotencyKey, product.id);
    await writeAudit(t, { actorId: actor.id, action: "product.create", entity: "Product", entityId: product.id,
      summary: `صنف جديد: ${name} بسعر ${input.pricePiasters / 100} ج` });
    return product;
  });
}
export async function createSupplier(client: PrismaClient, actor: Actor, input: { name: string; phone?: string; idempotencyKey?: string }) {
  guard(actor, "product.manage"); assertGlobalScope(actor);
  const name = cleanName(input.name, "اسم المورد");
  if (input.phone && !/^[+0-9٠-٩\s-]{4,20}$/.test(input.phone)) throw new Error("رقم التليفون مش سليم");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "supplier.create", input.idempotencyKey, { name, phone: input.phone?.trim() ?? null });
    if (dupId) return t.supplier.findUniqueOrThrow({ where: { id: dupId } });
    if ((await t.supplier.findMany({ select: { name: true, normalizedName: true } }))
        .some((x) => (x.normalizedName ?? normalizeName(x.name)) === normalizeName(name)))
      throw new Error("في مورد بنفس الاسم أصلًا");
    const supplier = await t.supplier.create({ data: { name, normalizedName: normalizeName(name), phone: input.phone?.trim() || null } });
    await bindIdempotency(t, actor, "supplier.create", input.idempotencyKey, supplier.id);
    await writeAudit(t, { actorId: actor.id, action: "supplier.create", entity: "Supplier", entityId: supplier.id, summary: `مورد جديد: ${name}` });
    return supplier;
  });
}
export async function createBranch(client: PrismaClient, actor: Actor, input: { name: string; dailyTargetPiasters: number; idempotencyKey?: string }) {
  guard(actor, "product.manage"); assertGlobalScope(actor);
  const name = cleanName(input.name, "اسم الفرع");
  nonNegInt(input.dailyTargetPiasters, "الهدف مش سليم");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "branch.create", input.idempotencyKey, { name, dailyTargetPiasters: input.dailyTargetPiasters });
    if (dupId) return t.branch.findUniqueOrThrow({ where: { id: dupId } });
    if ((await t.branch.findMany({ select: { name: true, normalizedName: true } }))
        .some((x) => (x.normalizedName ?? normalizeName(x.name)) === normalizeName(name)))
      throw new Error("في فرع بنفس الاسم أصلًا");
    const code = `branch-${(await t.branch.count()) + 1}-${Date.now().toString(36)}`;
    const branch = await t.branch.create({ data: { code, name, normalizedName: normalizeName(name), kind: "SHOP", dailyTargetPiasters: input.dailyTargetPiasters } });
    await bindIdempotency(t, actor, "branch.create", input.idempotencyKey, branch.id);
    await writeAudit(t, { actorId: actor.id, action: "branch.create", entity: "Branch", entityId: branch.id,
      summary: `فرع جديد: ${name} بهدف يومي ${input.dailyTargetPiasters / 100} ج` });
    return branch;
  });
}
export type RecipeLineInput = { ingredientId?: string | null;
  componentProductId?: string | null; qtyMilli: number };
async function validateRecipeLines(t: Tx, productId: string,
  yieldQtyMilli: number, lines: RecipeLineInput[]) {
  const ingIds = lines.filter((l) => l.ingredientId).map((l) => l.ingredientId!);
  const compIds = lines.filter((l) => l.componentProductId).map((l) => l.componentProductId!);
  const [ings, comps, allRecipes] = await Promise.all([
    t.ingredient.findMany({ where: { id: { in: ingIds }, active: true } }),
    t.product.findMany({ where: { id: { in: compIds }, active: true } }),
    t.recipe.findMany({ where: { active: true }, include: { lines: true } })]);
  if (ings.length !== ingIds.length) throw new Error("في خامة مش موجودة في الوصفة");
  if (comps.length !== compIds.length) throw new Error("في مكوّن منتج مش موجود في الوصفة");
  for (const l of lines) {
    if (l.ingredientId)
      assertWholeUnits(ings.find((i) => i.id === l.ingredientId)!.baseUnit, l.qtyMilli);
    else assertWholeUnits(comps.find((c) => c.id === l.componentProductId)!.sellBy, l.qtyMilli);
  }
  // منع دورات + تفجير احتياج: الوصفة المقترحة فوق الحالية
  const map = new Map(allRecipes.map((r) => [r.productId, {
    yieldQtyMilli: r.yieldQtyMilli,
    lines: r.lines.map((x) => ({ ingredientId: x.ingredientId,
      componentProductId: x.componentProductId, qtyMilli: x.qtyMilli })) }]));
  map.set(productId, { yieldQtyMilli, lines: lines.map((l) => ({
    ingredientId: l.ingredientId ?? null,
    componentProductId: l.componentProductId ?? null, qtyMilli: l.qtyMilli })) });
  explodeComponentNeed({ productId, qtyMilli: yieldQtyMilli, recipes: map });
}
function checkRecipeLineShape(lines: RecipeLineInput[]) {
  if (!lines?.length || lines.length > 20) throw new Error("الوصفة محتاجة مكونات");
  const seen = new Set<string>();
  for (const l of lines) {
    qtyInt(l.qtyMilli, "كمية مكون مش سليمة");
    if (!!l.ingredientId === !!l.componentProductId)
      throw new Error("كل سطر وصفة خامة أو مكوّن منتج — مش الاتنين ومش فاضي");
    const k = l.ingredientId ?? `c:${l.componentProductId}`;
    if (seen.has(k)) throw new Error("مكون مكرر في الوصفة"); seen.add(k);
  }
}
export async function createRecipe(client: PrismaClient, actor: Actor, input: {
  productId: string; batchLabel: string; yieldQtyMilli: number;
  labourPiasters: number; packagingPiasters: number; overheadPiasters: number; expectedWasteBps: number;
  lines: RecipeLineInput[]; idempotencyKey?: string;
}) {
  guard(actor, "product.manage"); assertGlobalScope(actor);
  qtyInt(input.yieldQtyMilli, "ناتج التشغيلة مش سليم");
  for (const v of [input.labourPiasters, input.packagingPiasters, input.overheadPiasters]) nonNegInt(v, "تكلفة مش سليمة");
  if (!Number.isInteger(input.expectedWasteBps) || input.expectedWasteBps < 0 || input.expectedWasteBps > 5000) throw new Error("الهالك المتوقع مش سليم");
  checkRecipeLineShape(input.lines);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "recipe.create", input.idempotencyKey,
      { productId: input.productId, batchLabel: input.batchLabel,
        yieldQtyMilli: input.yieldQtyMilli, labourPiasters: input.labourPiasters,
        packagingPiasters: input.packagingPiasters, overheadPiasters: input.overheadPiasters,
        expectedWasteBps: input.expectedWasteBps,
        lines: [...input.lines].sort((a, b) =>
          (a.ingredientId ?? a.componentProductId!).localeCompare(b.ingredientId ?? b.componentProductId!)) });
    if (dupId) return t.recipe.findUniqueOrThrow({ where: { id: dupId } });
    const product = await t.product.findUnique({ where: { id: input.productId } });
    if (!product || !product.active) throw new Error("الصنف مش موجود");
    const existingRecipe = await t.recipe.findUnique({ where: { productId: input.productId } });
    if (existingRecipe?.active) throw new Error("الصنف ده عنده وصفة أصلًا");
    assertWholeUnits(product.sellBy, input.yieldQtyMilli, product.name);
    await validateRecipeLines(t, input.productId, input.yieldQtyMilli, input.lines);
    // وصفة متوقفة للصنف: productId فريد، فالإنشاء كان بيصطدم بالفريد
    // ويقفل الطريق. الإنشاء من جديد = إعادة تفعيل بنفس السجل بالبيانات
    // الجديدة ونسخة محفوظة، مش سجل تاني ولا خطأ خام.
    const recipeData = {
      batchLabel: cleanName(input.batchLabel, "وصف التشغيلة"),
      yieldQtyMilli: input.yieldQtyMilli, labourPiasters: input.labourPiasters,
      packagingPiasters: input.packagingPiasters, overheadPiasters: input.overheadPiasters,
      expectedWasteBps: input.expectedWasteBps, active: true };
    let recipe;
    if (existingRecipe) {
      await t.recipeLine.deleteMany({ where: { recipeId: existingRecipe.id } });
      recipe = await t.recipe.update({ where: { id: existingRecipe.id }, data: {
        ...recipeData, version: { increment: 1 },
        lines: { create: input.lines.map((l) => ({ ingredientId: l.ingredientId ?? null,
            componentProductId: l.componentProductId ?? null, qtyMilli: l.qtyMilli })) } } });
    } else {
      recipe = await t.recipe.create({ data: { productId: input.productId, ...recipeData,
        lines: { create: input.lines.map((l) => ({ ingredientId: l.ingredientId ?? null,
            componentProductId: l.componentProductId ?? null, qtyMilli: l.qtyMilli })) } } });
    }
    await t.recipeVersion.create({ data: { recipeId: recipe.id, version: recipe.version,
      snapshotJson: JSON.stringify({ ...input, productId: input.productId,
        ...(existingRecipe ? { reactivated: true } : {}) }), createdById: actor.id } });
    await bindIdempotency(t, actor, "recipe.create", input.idempotencyKey, recipe.id);
    await writeAudit(t, { actorId: actor.id, action: "recipe.create", entity: "Recipe", entityId: recipe.id,
      summary: `${existingRecipe ? "وصفة اتفعّلت من جديد" : "وصفة جديدة"} لـ${product.name}: ناتج ${input.yieldQtyMilli / 1000} من ${input.lines.length} مكون` });
    return recipe;
  });
}

/** تعديل صنف/إيقافه: السعر بيتحفظ في تاريخ الأسعار، والاسم المطبع فريد. */
export async function updateProduct(client: PrismaClient, actor: Actor, id: string, input: {
  name?: string; pricePiasters?: number; shelfLifeDays?: number;
  minStockQtyMilli?: number; active?: boolean; category?: string;
  tareGrams?: number;
}) {
  guard(actor, "product.manage"); assertGlobalScope(actor);
  if (input.pricePiasters !== undefined) posInt(input.pricePiasters, "السعر لازم يكون أكبر من صفر");
  if (input.shelfLifeDays !== undefined
      && (!Number.isInteger(input.shelfLifeDays) || input.shelfLifeDays < 1 || input.shelfLifeDays > 90))
    throw new Error("أيام الصلاحية مش سليمة");
  if (input.minStockQtyMilli !== undefined
      && (!Number.isInteger(input.minStockQtyMilli) || input.minStockQtyMilli < 0
        || input.minStockQtyMilli > MAX_QTY_MILLI)) throw new Error("الحد الأدنى مش سليم");
  if (input.tareGrams !== undefined && (!Number.isInteger(input.tareGrams)
      || input.tareGrams < 0 || input.tareGrams > 100000))
    throw new Error("وزن التارة مش سليم");
  const name = input.name !== undefined ? cleanName(input.name, "اسم الصنف") : undefined;
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const product = await t.product.findUnique({ where: { id } });
    if (!product) throw new Error("الصنف مش موجود");
    if (name && (await t.product.findMany({ where: { id: { not: id } },
          select: { name: true, normalizedName: true } }))
        .some((x) => (x.normalizedName ?? normalizeName(x.name)) === normalizeName(name)))
      throw new Error("في صنف بنفس الاسم أصلًا");
    let categoryId: string | undefined;
    if (input.category) {
      const catName = cleanName(input.category, "القسم");
      categoryId = (await t.category.upsert({
        where: { name: catName }, create: { name: catName, sort: 99 }, update: {} })).id;
    }
    const updated = await t.product.update({ where: { id }, data: {
      ...(name ? { name, normalizedName: normalizeName(name) } : {}),
      ...(input.pricePiasters !== undefined ? { pricePiasters: input.pricePiasters } : {}),
      ...(input.shelfLifeDays !== undefined ? { shelfLifeDays: input.shelfLifeDays } : {}),
      ...(input.minStockQtyMilli !== undefined ? { minStockQtyMilli: input.minStockQtyMilli } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
      ...(input.tareGrams !== undefined ? { tareGrams: input.tareGrams } : {}),
      ...(categoryId ? { categoryId } : {}) } });
    if (input.pricePiasters !== undefined && input.pricePiasters !== product.pricePiasters)
      await t.productPriceHistory.create({ data: {
        productId: id, pricePiasters: input.pricePiasters, createdById: actor.id } });
    await writeAudit(t, { actorId: actor.id,
      action: input.active === false ? "product.deactivate" : "product.update",
      entity: "Product", entityId: id,
      summary: `اتعدّل صنف ${updated.name}${input.pricePiasters !== undefined ? ` — السعر بقى ${input.pricePiasters / 100} ج` : ""}${input.active === false ? " واتوقف" : ""}` });
    return updated;
  });
}
export async function updateIngredient(client: PrismaClient, actor: Actor, id: string, input: {
  name?: string; costPiastersPerUnit?: number; minStockQtyMilli?: number; active?: boolean;
}) {
  guard(actor, "ingredient.manage"); assertGlobalScope(actor);
  if (input.costPiastersPerUnit !== undefined) posInt(input.costPiastersPerUnit, "التكلفة مش سليمة");
  if (input.minStockQtyMilli !== undefined
      && (!Number.isInteger(input.minStockQtyMilli) || input.minStockQtyMilli < 0
        || input.minStockQtyMilli > MAX_QTY_MILLI)) throw new Error("الحد الأدنى مش سليم");
  const name = input.name !== undefined ? cleanName(input.name, "اسم الخامة") : undefined;
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const ing = await t.ingredient.findUnique({ where: { id } });
    if (!ing) throw new Error("الخامة مش موجودة");
    if (name && (await t.ingredient.findMany({ where: { id: { not: id } },
          select: { name: true, normalizedName: true } }))
        .some((x) => (x.normalizedName ?? normalizeName(x.name)) === normalizeName(name)))
      throw new Error("في خامة بنفس الاسم أصلًا");
    const updated = await t.ingredient.update({ where: { id }, data: {
      ...(name ? { name, normalizedName: normalizeName(name) } : {}),
      ...(input.costPiastersPerUnit !== undefined ? { costPiastersPerUnit: input.costPiastersPerUnit } : {}),
      ...(input.minStockQtyMilli !== undefined ? { minStockQtyMilli: input.minStockQtyMilli } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}) } });
    await writeAudit(t, { actorId: actor.id,
      action: input.active === false ? "ingredient.deactivate" : "ingredient.update",
      entity: "Ingredient", entityId: id, summary: `اتعدّلت خامة ${updated.name}` });
    return updated;
  });
}
export async function updateSupplier(client: PrismaClient, actor: Actor, id: string, input: {
  name?: string; phone?: string; active?: boolean; paymentTermsDays?: number;
}) {
  if (input.paymentTermsDays !== undefined
      && (!Number.isInteger(input.paymentTermsDays)
        || input.paymentTermsDays < 0 || input.paymentTermsDays > 365))
    throw new Error("أجل الدفع بالأيام مش سليم");
  guard(actor, "product.manage"); assertGlobalScope(actor);
  if (input.phone && !/^[+0-9٠-٩\s-]{4,20}$/.test(input.phone)) throw new Error("رقم التليفون مش سليم");
  const name = input.name !== undefined ? cleanName(input.name, "اسم المورد") : undefined;
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const supplier = await t.supplier.findUnique({ where: { id } });
    if (!supplier) throw new Error("المورد مش موجود");
    if (name && (await t.supplier.findMany({ where: { id: { not: id } },
          select: { name: true, normalizedName: true } }))
        .some((x) => (x.normalizedName ?? normalizeName(x.name)) === normalizeName(name)))
      throw new Error("في مورد بنفس الاسم أصلًا");
    const updated = await t.supplier.update({ where: { id }, data: {
      ...(name ? { name, normalizedName: normalizeName(name) } : {}),
      ...(input.phone !== undefined ? { phone: input.phone.trim() || null } : {}),
      ...(input.paymentTermsDays !== undefined
        ? { paymentTermsDays: input.paymentTermsDays } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}) } });
    await writeAudit(t, { actorId: actor.id,
      action: input.active === false ? "supplier.deactivate" : "supplier.update",
      entity: "Supplier", entityId: id, summary: `اتعدّل مورد ${updated.name}` });
    return updated;
  });
}
/** تعديل وصفة = نسخة جديدة محفوظة، والقديمة بتفضل قابلة للتفسير. */
export async function updateRecipe(client: PrismaClient, actor: Actor, recipeId: string, input: {
  batchLabel?: string; yieldQtyMilli?: number; labourPiasters?: number;
  packagingPiasters?: number; overheadPiasters?: number; expectedWasteBps?: number;
  lines?: RecipeLineInput[]; active?: boolean;
}) {
  guard(actor, "product.manage"); assertGlobalScope(actor);
  if (input.yieldQtyMilli !== undefined) qtyInt(input.yieldQtyMilli, "ناتج التشغيلة مش سليم");
  for (const v of [input.labourPiasters, input.packagingPiasters, input.overheadPiasters])
    if (v !== undefined) nonNegInt(v, "تكلفة مش سليمة");
  if (input.expectedWasteBps !== undefined
      && (!Number.isInteger(input.expectedWasteBps) || input.expectedWasteBps < 0 || input.expectedWasteBps > 5000))
    throw new Error("الهالك المتوقع مش سليم");
  if (input.lines) checkRecipeLineShape(input.lines);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const recipe = await t.recipe.findUnique({
      where: { id: recipeId }, include: { product: true, lines: true } });
    if (!recipe) throw new Error("الوصفة مش موجودة");
    if (input.yieldQtyMilli !== undefined)
      assertWholeUnits(recipe.product.sellBy, input.yieldQtyMilli, recipe.product.name);
    if (input.lines)
      await validateRecipeLines(t, recipe.productId,
        input.yieldQtyMilli ?? recipe.yieldQtyMilli, input.lines);
    const version = recipe.version + 1;
    const updated = await t.recipe.update({ where: { id: recipeId }, data: {
      version,
      ...(input.batchLabel ? { batchLabel: cleanName(input.batchLabel, "وصف التشغيلة") } : {}),
      ...(input.yieldQtyMilli !== undefined ? { yieldQtyMilli: input.yieldQtyMilli } : {}),
      ...(input.labourPiasters !== undefined ? { labourPiasters: input.labourPiasters } : {}),
      ...(input.packagingPiasters !== undefined ? { packagingPiasters: input.packagingPiasters } : {}),
      ...(input.overheadPiasters !== undefined ? { overheadPiasters: input.overheadPiasters } : {}),
      ...(input.expectedWasteBps !== undefined ? { expectedWasteBps: input.expectedWasteBps } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}) } });
    if (input.lines) {
      await t.recipeLine.deleteMany({ where: { recipeId } });
      for (const l of input.lines)
        await t.recipeLine.create({ data: { recipeId, ingredientId: l.ingredientId ?? null,
          componentProductId: l.componentProductId ?? null, qtyMilli: l.qtyMilli } });
    }
    await t.recipeVersion.create({ data: { recipeId, version,
      snapshotJson: JSON.stringify({ ...input, productId: recipe.productId }), createdById: actor.id } });
    await writeAudit(t, { actorId: actor.id, action: "recipe.update", entity: "Recipe",
      entityId: recipeId, summary: `وصفة ${recipe.product.name} بقت نسخة ${version}` });
    return updated;
  });
}

/* ================= إنشاء تشغيلي: موظف / سلفة / خامة / عميل ================= */
const cleanPhone = (phone: string) => {
  const v = (phone ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[\s-]/g, "");
  if (!/^\+?\d{9,15}$/.test(v)) throw new Error("رقم التليفون مش سليم");
  return v;
};
export async function createEmployee(client: PrismaClient, actor: Actor, input: {
  name: string; role: string; branchId?: string; monthlyPiasters: number;
  restWeekday?: number; phone?: string; userId?: string; idempotencyKey?: string;
  /** تاريخ تعيين فعلي لو الموظف شغال من قبل إدخاله النظام — الحضور
   *  والمرتب قبله بيترفضوا، فمن غيره الموظف القديم ما يقدرش يكمّل
   *  حضور الشهر اللي فات منه. */
  hiredAt?: Date | string;
}) {
  guard(actor, "employee.manage");
  const name = cleanName(input.name, "اسم الموظف");
  const role = cleanName(input.role, "وظيفة الموظف");
  assertMoney(input.monthlyPiasters, "المرتب الشهري لازم يكون أكبر من صفر");
  const restWeekday = input.restWeekday ?? 5;
  if (!Number.isInteger(restWeekday) || restWeekday < 0 || restWeekday > 6)
    throw new Error("يوم الراحة الأسبوعي مش سليم");
  const phone = input.phone ? cleanPhone(input.phone) : null;
  const hiredAt = input.hiredAt ? new Date(input.hiredAt) : null;
  if (hiredAt && (Number.isNaN(hiredAt.getTime())
      || hiredAt.getTime() > Date.now() + 86400_000
      || hiredAt.getTime() < Date.now() - 50 * 365 * 86400_000))
    throw new Error("تاريخ التعيين مش سليم");
  if (actor.role === "ADMIN" && actor.branchId && !input.branchId)
    input = { ...input, branchId: actor.branchId };
  if (input.branchId) assertBranch(actor, input.branchId);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "employee.create", input.idempotencyKey,
      { name, role, branchId: input.branchId ?? null, monthlyPiasters: input.monthlyPiasters,
        restWeekday, phone, userId: input.userId ?? null,
        hiredAt: input.hiredAt ? new Date(input.hiredAt).toISOString() : null });
    if (dupId) return t.employee.findUniqueOrThrow({ where: { id: dupId } });
    if (input.branchId) {
      const branch = await t.branch.findUnique({ where: { id: input.branchId } });
      if (!branch || !branch.active) throw new Error("الفرع مش موجود أو متوقف");
    }
    if (input.userId) {
      const user = await t.user.findUnique({ where: { id: input.userId } });
      if (!user || !user.active) throw new Error("مستخدم النظام مش موجود");
      if (input.branchId && user.branchId && user.branchId !== input.branchId)
        throw new Error("مستخدم النظام من فرع تاني غير فرع الموظف");
      if (await t.employee.findUnique({ where: { userId: input.userId } }))
        throw new Error("المستخدم ده مربوط بموظف أصلًا");
    }
    const sameBranch = await t.employee.findMany({ where: { active: true,
      ...(input.branchId ? { branchId: input.branchId } : {}) }, select: { name: true } });
    if (sameBranch.some((e) => normalizeName(e.name) === normalizeName(name)))
      throw new Error("في موظف بنفس الاسم في الفرع ده أصلًا");
    const code = await nextCode(t, "موظف", t.employee);
    const employee = await t.employee.create({ data: {
      code, name, role, branchId: input.branchId ?? null, userId: input.userId ?? null,
      phone, monthlyPiasters: input.monthlyPiasters, restWeekday,
      ...(hiredAt ? { hiredAt } : {}) } });
    await bindIdempotency(t, actor, "employee.create", input.idempotencyKey, employee.id);
    await writeAudit(t, { actorId: actor.id, action: "employee.create", entity: "Employee",
      entityId: employee.id,
      summary: `موظف جديد: ${name} (${role}) مرتب ${input.monthlyPiasters / 100} ج` });
    return employee;
  });
}

/** إنهاء خدمة موظف: بيوقف الحضور والسلف، بس مرتبه الأخير المستحق
 *  بيضل باين وقابل للصرف (payPayroll) لحد ما يخلص — مش بيضيع. */
export async function terminateEmployee(client: PrismaClient, actor: Actor, employeeId: string) {
  guard(actor, "employee.manage");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const employee = await t.employee.findUnique({ where: { id: employeeId } });
    if (!employee) throw new Error("الموظف مش موجود");
    assertEmployeeScope(actor, employee.branchId);
    if (!employee.active) return employee;
    const updated = await t.employee.update({ where: { id: employeeId },
      data: { active: false } });
    await writeAudit(t, { actorId: actor.id, action: "employee.terminate",
      entity: "Employee", entityId: employeeId,
      summary: `انتهت خدمة ${employee.name} — المرتب الأخير المستحق بيتصرف عادي` });
    return updated;
  });
}

/** تعديل موظف/إعادة تفعيله: نفس تحقق الإنشاء ونطاق الفرعين القديم
 *  والجديد — قبل كده غلطة مرتب أو فرع كانت طريق مسدود إلا الإنهاء. */
export async function updateEmployee(client: PrismaClient, actor: Actor, employeeId: string, input: {
  name?: string; role?: string; branchId?: string | null; monthlyPiasters?: number;
  restWeekday?: number; phone?: string | null; active?: boolean;
}) {
  guard(actor, "employee.manage");
  const name = input.name !== undefined ? cleanName(input.name, "اسم الموظف") : undefined;
  const role = input.role !== undefined ? cleanName(input.role, "وظيفة الموظف") : undefined;
  if (input.monthlyPiasters !== undefined)
    assertMoney(input.monthlyPiasters, "المرتب الشهري لازم يكون أكبر من صفر");
  if (input.restWeekday !== undefined
      && (!Number.isInteger(input.restWeekday) || input.restWeekday < 0 || input.restWeekday > 6))
    throw new Error("يوم الراحة الأسبوعي مش سليم");
  const phone = input.phone ? cleanPhone(input.phone) : input.phone === null ? null : undefined;
  if (input.branchId) assertBranch(actor, input.branchId);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const employee = await t.employee.findUnique({ where: { id: employeeId } });
    if (!employee) throw new Error("الموظف مش موجود");
    assertEmployeeScope(actor, employee.branchId);
    const branchId = input.branchId !== undefined ? input.branchId : employee.branchId;
    if (actor.role === "ADMIN" && actor.branchId && branchId !== actor.branchId)
      throw new Error("المدير المربوط بفرع ما ينقلش موظف بره فرعه");
    if (branchId) {
      const branch = await t.branch.findUnique({ where: { id: branchId } });
      if (!branch || !branch.active) throw new Error("الفرع مش موجود أو متوقف");
    }
    // مفيش جدول تاريخ مرتبات في المخطط، فتغيير المرتب بيكتب فوق حساب
    // الفترة الجارية كلها بأثر رجعي. لو الفترة دي اتصرف منها مرتب أو
    // اتاخدت سلفة، التغيير بيترفض لحد أول الفترة الجاية (قبل أي صرف/
    // سلفة فيها) — وإلا الباقي المستحق يتحرك صامت بعد ما اتدفع جزء.
    if (input.monthlyPiasters !== undefined
        && input.monthlyPiasters !== employee.monthlyPiasters) {
      const periodKey = cairoPeriodKey(new Date());
      const [paidNow, advanceNow] = await Promise.all([
        t.payrollPayment.findFirst({ where: { employeeId, periodKey } }),
        t.payrollAdvance.findFirst({ where: { employeeId, periodKey } })]);
      if (paidNow || advanceNow)
        throw new Error("مرتب الفترة دي اتصرف/اتاخدت سلفة عليه — تغيير المرتب من أول الفترة الجاية قبل أي صرف");
    }
    const finalName = name ?? employee.name;
    const sameBranch = await t.employee.findMany({ where: { active: true,
      id: { not: employeeId }, ...(branchId ? { branchId } : {}) }, select: { name: true } });
    if (sameBranch.some((e) => normalizeName(e.name) === normalizeName(finalName)))
      throw new Error("في موظف بنفس الاسم في الفرع ده أصلًا");
    const updated = await t.employee.update({ where: { id: employeeId }, data: {
      ...(name ? { name } : {}), ...(role ? { role } : {}),
      ...(input.branchId !== undefined ? { branchId } : {}),
      ...(input.monthlyPiasters !== undefined ? { monthlyPiasters: input.monthlyPiasters } : {}),
      ...(input.restWeekday !== undefined ? { restWeekday: input.restWeekday } : {}),
      ...(phone !== undefined ? { phone } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}) } });
    await writeAudit(t, { actorId: actor.id,
      action: input.active === true && !employee.active ? "employee.reactivate" : "employee.update",
      entity: "Employee", entityId: employeeId,
      summary: `اتعدّل موظف ${updated.name}${input.monthlyPiasters !== undefined ? ` — المرتب بقى ${input.monthlyPiasters / 100} ج` : ""}${input.active === true && !employee.active ? " واتفعّل من جديد" : ""}` });
    return updated;
  });
}

export async function createPayrollAdvance(client: PrismaClient, actor: Actor, input: {
  employeeId: string; amountPiasters: number; periodKey?: string; note?: string;
  method?: string; idempotencyKey?: string;
}) {
  guard(actor, "payroll.advance");
  assertMoney(input.amountPiasters, "مبلغ السلفة لازم يكون أكبر من صفر");
  if (input.note && input.note.length > 300) throw new Error("ملحوظة السلفة طويلة زيادة");
  const method = input.method ?? "CASH";
  if (!["CASH", "BANK"].includes(method)) throw new Error("طريقة صرف السلفة مش سليمة");
  const periodKey = input.periodKey ?? cairoPeriodKey(new Date());
  const prevPeriod = cairoPeriodKey(new Date(Date.now() - 32 * 86400_000));
  if (!isRealPeriodKey(periodKey) || periodKey > cairoPeriodKey(new Date()) || periodKey < prevPeriod)
    throw new Error("فترة السلفة لازم تكون الشهر ده أو اللي فات");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "payroll.advance", input.idempotencyKey,
      { employeeId: input.employeeId, amountPiasters: input.amountPiasters, periodKey,
        method, note: input.note?.trim() ?? null });
    if (dupId) return t.payrollAdvance.findUniqueOrThrow({ where: { id: dupId } });
    const employee = await t.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee || !employee.active) throw new Error("الموظف مش موجود أو متوقف");
    assertEmployeeScope(actor, employee.branchId);
    if (periodKey < cairoPeriodKey(employee.hiredAt))
      throw new Error("فترة السلفة قبل تعيين الموظف");
    assertCashBranch(employee.branchId, method);
    const [prior, paid, summary] = await Promise.all([
      t.payrollAdvance.aggregate({ where: { employeeId: employee.id, periodKey },
        _sum: { amountPiasters: true } }),
      t.payrollPayment.aggregate({ where: { employeeId: employee.id, periodKey },
        _sum: { amountPiasters: true, advanceClearPiasters: true } }),
      payrollSummary(t, employee, periodKey)]);
    // السقف = اللي لسه ما اتدفعش من المرتب: سلف الفترة + فائض مترحل
    // من فترات فاتت + مدفوع فعلي — المترحل دين على مرتب الفترة دي.
    const taken = (prior._sum.amountPiasters ?? 0) + summary.carriedPiasters
      + (paid._sum.amountPiasters ?? 0);
    if (taken + input.amountPiasters > employee.monthlyPiasters)
      throw new Error("السلفة هتعدي المرتب — اللي باقي من مرتب الفترة أقل");
    const advance = await t.payrollAdvance.create({ data: {
      employeeId: employee.id, periodKey, amountPiasters: input.amountPiasters,
      note: input.note?.trim().slice(0, 200) || null, createdById: actor.id } });
    await postJournal(t, actor.id, advance.id, method === "CASH"
      ? payrollAdvanceJournal(input.amountPiasters)
      : { source: "payroll-advance", summary: "سلفة موظف على المرتب",
          lines: [{ account: ACC.advances, debitPiasters: input.amountPiasters, creditPiasters: 0 },
                  { account: ACC.card, debitPiasters: 0, creditPiasters: input.amountPiasters }] });
    if (employee.branchId && method === "CASH") {
      const shift = await drawerShift(t, actor, employee.branchId, false);
      await recordCashOut(t, { branchId: employee.branchId, shiftId: shift?.id ?? null, kind: "ADVANCE",
        amountOutPiasters: input.amountPiasters, refType: "PayrollAdvance", refId: advance.id, actorId: actor.id });
    }
    await bindIdempotency(t, actor, "payroll.advance", input.idempotencyKey, advance.id);
    await writeAudit(t, { actorId: actor.id, action: "payroll.advance", entity: "Employee",
      entityId: employee.id,
      summary: `سلفة ${input.amountPiasters / 100} ج لـ${employee.name} على مرتب ${periodKey}` });
    return advance;
  });
}

export async function createIngredient(client: PrismaClient, actor: Actor, input: {
  name: string; baseUnit: string; costPiastersPerUnit: number; minStockQtyMilli?: number;
  idempotencyKey?: string;
}) {
  guard(actor, "ingredient.manage"); assertGlobalScope(actor);
  const name = cleanName(input.name, "اسم الخامة");
  if (!["KG", "LITER", "PIECE"].includes(input.baseUnit)) throw new Error("وحدة الخامة مش سليمة");
  posInt(input.costPiastersPerUnit, "تكلفة الخامة لازم تكون أكبر من صفر");
  nonNegInt(input.minStockQtyMilli ?? 0, "الحد الأدنى مش سليم");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "ingredient.create", input.idempotencyKey,
      { name, baseUnit: input.baseUnit, costPiastersPerUnit: input.costPiastersPerUnit,
        minStockQtyMilli: input.minStockQtyMilli ?? 0 });
    if (dupId) return t.ingredient.findUniqueOrThrow({ where: { id: dupId } });
    if ((await t.ingredient.findMany({ select: { name: true, normalizedName: true } }))
        .some((x) => (x.normalizedName ?? normalizeName(x.name)) === normalizeName(name)))
      throw new Error("في خامة بنفس الاسم أصلًا");
    const code = `ing-${(await t.ingredient.count()) + 1}-${Date.now().toString(36)}`;
    const ingredient = await t.ingredient.create({ data: {
      code, name, normalizedName: normalizeName(name), baseUnit: input.baseUnit,
      costPiastersPerUnit: input.costPiastersPerUnit,
      minStockQtyMilli: input.minStockQtyMilli ?? 0 } });
    await bindIdempotency(t, actor, "ingredient.create", input.idempotencyKey, ingredient.id);
    await writeAudit(t, { actorId: actor.id, action: "ingredient.create", entity: "Ingredient",
      entityId: ingredient.id,
      summary: `خامة جديدة: ${name} بتكلفة ${input.costPiastersPerUnit / 100} ج/${input.baseUnit === "KG" ? "كجم" : input.baseUnit === "LITER" ? "لتر" : "قطعة"}` });
    return ingredient;
  });
}

export async function createCustomer(client: PrismaClient, actor: Actor, input: {
  name: string; phone: string; address?: string; branchId?: string; idempotencyKey?: string;
}) {
  guard(actor, "customer.create");
  const name = cleanName(input.name, "اسم العميل");
  const phone = cleanPhone(input.phone);
  const address = input.address?.trim().slice(0, 300) || null;
  // الكاشير يسجل عميل فرعه هو؛ الإدارة تختار الفرع أو تسيبه عام.
  const branchId = actor.role === "CASHIER" ? actor.branchId : (input.branchId ?? actor.branchId ?? null);
  if (actor.role === "CASHIER" && !branchId) throw new Error("المستخدم مش مربوط بفرع — المدير يربطه الأول");
  if (branchId) assertBranch(actor, branchId);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "customer.create", input.idempotencyKey,
      { name, phone, address, branchId });
    if (dupId) return t.customer.findUniqueOrThrow({ where: { id: dupId } });
    if (branchId) {
      const branch = await t.branch.findUnique({ where: { id: branchId } });
      if (!branch || !branch.active) throw new Error("الفرع مش موجود أو متوقف");
    }
    const existing = await t.customer.findUnique({ where: { phone } });
    if (existing && existing.active) throw new Error("العميل ده مسجل أصلًا بنفس الرقم");
    if (existing && actor.branchId && actor.role !== "OWNER"
        && existing.branchId && existing.branchId !== actor.branchId)
      throw new Error("العميل ده مسجل في فرع تاني");
    // إعادة تفعيل عميل متوقف ما بتكتبش فوق اسمه وعنوانه الأصليين
    const customer = existing
      ? await t.customer.update({ where: { id: existing.id },
          data: { active: true, branchId: existing.branchId ?? branchId,
            address: existing.address ?? address } })
      : await t.customer.create({ data: { name, phone, address, branchId } });
    await bindIdempotency(t, actor, "customer.create", input.idempotencyKey, customer.id);
    await writeAudit(t, { actorId: actor.id, action: "customer.create", entity: "Customer",
      entityId: customer.id, summary: `عميل جديد: ${name}` });
    return customer;
  });
}

/* ================= نمو: حضور ومرتبات ================= */
export async function markAttendance(client: PrismaClient, actor: Actor, input: {
  employeeId: string; status: string; date?: string;
  lateMinutes?: number; overtimeMinutes?: number; note?: string; overridePaidPeriod?: boolean;
}) {
  guard(actor, "attendance.mark");
  if (!(ATTENDANCE_STATUSES as readonly string[]).includes(input.status))
    throw new Error("حالة الحضور مش معروفة");
  const date = input.date ?? cairoDateKey(new Date());
  if (!isRealDateKey(date)) throw new Error("تاريخ الحضور مش سليم");
  if (input.note && input.note.length > 300) throw new Error("ملحوظة الحضور طويلة زيادة");
  const today = cairoDateKey(new Date());
  if (date > today) throw new Error("ما ينفعش تسجل حضور في المستقبل");
  if (date < cairoDateKey(new Date(Date.now() - 62 * 86400_000)))
    throw new Error("الحضور القديم أوي ما بيتعدلش من هنا — راجع الإدارة");
  const lateMinutes = input.status === "LATE" ? (input.lateMinutes ?? 0) : 0;
  // غائب/إجازة ما لهمش إضافي — الإضافي لحاضر/متأخر بس
  const overtimeMinutes = (input.status === "PRESENT" || input.status === "LATE")
    ? (input.overtimeMinutes ?? 0) : 0;
  for (const [v, msg] of [[lateMinutes, "دقائق التأخير"], [overtimeMinutes, "دقائق الإضافي"]] as const)
    if (!Number.isInteger(v) || v < 0 || v > 720) throw new Error(`${msg} مش سليمة`);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const employee = await t.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee || !employee.active) throw new Error("الموظف مش موجود أو متوقف");
    assertEmployeeScope(actor, employee.branchId);
    if (date < cairoDateKey(employee.hiredAt))
      throw new Error("الحضور ده قبل تاريخ تعيين الموظف");
    // فترة اتصرف مرتبها: الحضور مقفول عشان ما يطلعش فرق مستحق صامت —
    // المالك بس يقدر يعدّل بتصريح صريح وبيتسجل في التدقيق.
    const paidPeriod = await t.payrollPayment.findFirst({
      where: { employeeId: employee.id, periodKey: date.slice(0, 7) } });
    if (paidPeriod && !(actor.role === "OWNER" && input.overridePaidPeriod))
      throw new Error("مرتب الفترة دي اتصرف — تعديل الحضور مقفول، المالك يراجع الفرق كمستحق");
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
export async function payrollSummary(t: Tx, employee: { id: string; monthlyPiasters: number; restWeekday: number; hiredAt?: Date }, periodKey: string) {
  const hiredKey = employee.hiredAt ? cairoDateKey(employee.hiredAt) : null;
  const [records, advances, payments, priorAdvances, priorPayments] = await Promise.all([
    t.attendanceRecord.findMany({ where: { employeeId: employee.id, date: { startsWith: periodKey } } }),
    t.payrollAdvance.aggregate({ where: { employeeId: employee.id, periodKey }, _sum: { amountPiasters: true } }),
    t.payrollPayment.aggregate({ where: { employeeId: employee.id, periodKey },
      _sum: { amountPiasters: true, advanceClearPiasters: true } }),
    t.payrollAdvance.groupBy({ by: ["periodKey"],
      where: { employeeId: employee.id, periodKey: { lt: periodKey } },
      _sum: { amountPiasters: true } }),
    t.payrollPayment.groupBy({ by: ["periodKey"],
      where: { employeeId: employee.id, periodKey: { lt: periodKey } },
      _sum: { advanceClearPiasters: true } }),
  ]);
  // فائض سلف الفترات اللي فاتت فوق مستحقها بيترحل ويخصم هنا.
  let carriedPiasters = 0, unsettledPiasters = 0;
  if (priorAdvances.length) {
    const priorRecords = await t.attendanceRecord.findMany({
      where: { employeeId: employee.id, date: { lt: `${periodKey}-99` } },
      select: { date: true, status: true, lateMinutes: true, overtimeMinutes: true } });
    const carry = advanceCarry(priorAdvances.map((a) => ({
      periodKey: a.periodKey, advancesPiasters: a._sum.amountPiasters ?? 0,
      clearedPiasters: priorPayments.find((x) => x.periodKey === a.periodKey)
        ?._sum.advanceClearPiasters ?? 0,
      grossPiasters: payrollFromRecords({ monthlyPiasters: employee.monthlyPiasters,
        restWeekday: employee.restWeekday, periodKey: a.periodKey,
        records: priorRecords.filter((r) => r.date.startsWith(a.periodKey)
          && (!hiredKey || r.date >= hiredKey)),
        advancesPiasters: 0 }).grossPiasters,
    })), periodKey);
    carriedPiasters = carry.carriedPiasters;
    unsettledPiasters = carry.unsettledPiasters;
  }
  const periodAdvancesPiasters = advances._sum.amountPiasters ?? 0;
  const advancesPiasters = periodAdvancesPiasters + carriedPiasters;
  const paidPiasters = payments._sum.amountPiasters ?? 0;
  const clearedPiasters = payments._sum.advanceClearPiasters ?? 0;
  // نفس حساب شاشة النمو بالحرف (payrollFromRecords) — مفيش رقمين للمستحق.
  const net = payrollFromRecords({
    monthlyPiasters: employee.monthlyPiasters, restWeekday: employee.restWeekday,
    periodKey,
    // سجلات قبل التعيين (لو دخلت من طريق قديم) ما بتتحسبش مستحق
    records: hiredKey ? records.filter((r) => r.date >= hiredKey) : records,
    advancesPiasters,
  });
  return { ...net, advancesPiasters, periodAdvancesPiasters, carriedPiasters,
    unsettledPiasters, paidPiasters, clearedPiasters,
    remainingPiasters: Math.max(0, net.netPiasters - paidPiasters) };
}

export async function payPayroll(client: PrismaClient, actor: Actor, input: {
  employeeId: string; amountPiasters?: number; method?: string; periodKey?: string;
  idempotencyKey?: string;
}) {
  guard(actor, "payroll.pay");
  const periodKey = input.periodKey ?? cairoPeriodKey(new Date());
  if (!isRealPeriodKey(periodKey) || periodKey > cairoPeriodKey(new Date()))
    throw new Error("فترة المرتب مش سليمة");
  const method = input.method ?? "CASH";
  if (!["CASH", "BANK"].includes(method)) throw new Error("طريقة دفع المرتب مش سليمة");
  if (input.amountPiasters !== undefined && input.amountPiasters !== 0)
    assertMoney(input.amountPiasters, "مبلغ المرتب مش سليم");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t); // صرفين في نفس اللحظة ما يعدوش الباقي المستحق
    const dupId = await claimIdempotency(t, actor, "payroll.pay", input.idempotencyKey,
      { employeeId: input.employeeId, amountPiasters: input.amountPiasters ?? null, periodKey, method });
    if (dupId) {
      const payment = await t.payrollPayment.findUniqueOrThrow({ where: { id: dupId } });
      return { payment, netPiasters: 0, remainingPiasters: 0, duplicate: true };
    }
    const employee = await t.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee) throw new Error("الموظف مش موجود");
    // منتهي الخدمة: مرتبه الأخير بيتصرف، الحضور والسلف بس اللي وقفوا.
    assertEmployeeScope(actor, employee.branchId);
    if (periodKey < cairoPeriodKey(employee.hiredAt))
      throw new Error("فترة المرتب قبل تعيين الموظف");
    const sum = await payrollSummary(t, employee, periodKey);
    const uncleared = Math.max(0, sum.advancesPiasters - sum.clearedPiasters);
    // سلفة غطت المستحق كله: الصافي صفر بس التسوية لسه واجبة — قفل
    // السلفة قصاد المستحق من غير كاش، وإلا بتفضل معلقة والفائض يضيع.
    const settleOnly = sum.remainingPiasters <= 0 && uncleared > 0 && sum.grossPiasters > 0
      && sum.paidPiasters === 0;
    if (sum.remainingPiasters <= 0 && !settleOnly)
      throw new Error(sum.advanceExcessPiasters > 0
        ? "مفيش مستحق الفترة دي — فائض السلفة هيترحل للفترة الجاية"
        : "صافي مرتب الفترة دي اتدفع كله");
    const amount = settleOnly ? 0 : (input.amountPiasters ?? sum.remainingPiasters);
    if (amount > sum.remainingPiasters)
      throw new Error(`المبلغ أكبر من الباقي المستحق (${sum.remainingPiasters / 100} ج)`);
    const advanceClear = settleOnly
      ? Math.min(uncleared, sum.grossPiasters)
      : advanceClearFor(amount, sum.remainingPiasters, uncleared);
    const payment = await t.payrollPayment.create({ data: {
      employeeId: employee.id, periodKey, amountPiasters: amount,
      advanceClearPiasters: advanceClear, method, createdById: actor.id } });
    await postJournal(t, actor.id, payment.id, payrollPaymentJournal(amount, advanceClear, method));
    if (method === "CASH" && amount > 0) assertCashBranch(employee.branchId, method);
    if (employee.branchId && method === "CASH" && amount > 0) {
      const shift = await drawerShift(t, actor, employee.branchId, false);
      await recordCashOut(t, { branchId: employee.branchId, shiftId: shift?.id ?? null, kind: "PAYROLL",
        amountOutPiasters: amount, refType: "PayrollPayment", refId: payment.id, actorId: actor.id });
    }
    await bindIdempotency(t, actor, "payroll.pay", input.idempotencyKey, payment.id);
    await writeAudit(t, { actorId: actor.id, action: "payroll.pay", entity: "Employee", entityId: employee.id,
      summary: settleOnly
        ? `تسوية سلفة ${employee.name} ${periodKey}: اتقفل ${advanceClear / 100} ج قصاد المستحق من غير دفع${sum.advanceExcessPiasters > 0 ? ` — فائض ${sum.advanceExcessPiasters / 100} ج بيترحل` : ""}`
        : `مرتب ${employee.name} ${periodKey}${employee.active ? "" : " (أخير — منتهية خدمته)"}: اتدفع ${amount / 100} ج — باقي ${(sum.remainingPiasters - amount) / 100} ج` });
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
  prepaidPiasters?: number;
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
  const prepaidPiasters = input.prepaidPiasters ?? 0;
  nonNegInt(prepaidPiasters, "المقدم مش سليم");
  if (deliveryFeePiasters > 50000) throw new Error("رسوم التوصيل كبيرة زيادة");
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 50)
    throw new Error("طلب التوصيل فاضي أو كبير زيادة");
  const merged = new Map<string, number>();
  for (const l of input.lines) { qtyInt(l.qtyMilli);
    merged.set(l.productId, (merged.get(l.productId) ?? 0) + l.qtyMilli); }
  for (const q of merged.values()) qtyInt(q);
  if (input.note && input.note.length > 300) throw new Error("ملحوظة الطلب طويلة زيادة");
  if (input.idempotencyKey && (input.idempotencyKey.length < 4 || input.idempotencyKey.length > 128))
    throw new Error("مفتاح عدم تكرار الطلب مش سليم");
  const payloadHash = payloadHashOf({ branchId: input.branchId, customerName, phone, address,
    channel, paymentMethod, deliveryFeePiasters, prepaidPiasters,
    note: input.note?.trim() ?? null,
    lines: [...merged].sort(([a], [b]) => a.localeCompare(b)) });
  if (input.idempotencyKey) {
    const existing = await client.deliveryOrder.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (existing) {
      if (existing.branchId !== input.branchId) throw new Error("مفتاح الطلب مستخدم قبل كده");
      assertSamePayload(existing.payloadHash, payloadHash, "طلب التوصيل");
      return { order: existing, duplicate: true };
    }
  }
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t); // حجزين متوازيين ما يعدوش نفس المخزون
    if (input.idempotencyKey) {
      const dup = await t.deliveryOrder.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (dup) { assertSamePayload(dup.payloadHash, payloadHash, "طلب التوصيل");
        return { order: dup, duplicate: true }; }
    }
    const branch = await t.branch.findUnique({ where: { id: input.branchId } });
    if (!branch || !branch.active) throw new Error("الفرع مش موجود أو متوقف");
    const products = await t.product.findMany({ where: { id: { in: [...merged.keys()] }, active: true } });
    if (products.length !== merged.size) throw new Error("في صنف مش موجود أو متوقف");
    // توافر بعد خصم محجوز الطلبات المفتوحة — الحجز حقيقي مش وعد
    for (const p of products) {
      assertWholeUnits(p.sellBy, merged.get(p.id)!, p.name);
      if (await availableQty(t, input.branchId, p.id) < merged.get(p.id)!)
        throw new Error(`المخزون مش كفاية لطلب ${p.name} في الفرع ده`);
    }
    const knownCustomer = await t.customer.findUnique({ where: { phone } });
    // طلب التوصيل ما بيكتبش فوق سجل العميل: الاسم والعنوان على الطلب
    // نفسه، وسجل العميل بيتكمّل الناقص بس. العميل المتوقف ما بيتلينكش،
    // وعميل فرع تاني ما بيتلينكش ولا بيتعدّل ولا بيكسب نقاط من فرع
    // غير فرعه (عزل فروع) — الطلب نفسه بيتنفذ ببياناته المكتوبة.
    const customer = !knownCustomer
      ? await t.customer.create({ data: { name: customerName, phone, address, branchId: input.branchId } })
      : knownCustomer.active
          && (!knownCustomer.branchId || knownCustomer.branchId === input.branchId)
        ? await t.customer.update({ where: { id: knownCustomer.id }, data: {
            ...(knownCustomer.address ? {} : { address }),
            ...(knownCustomer.branchId ? {} : { branchId: input.branchId }) } })
        : null;
    const subtotalPiasters = products.reduce((a, p) =>
      a + Math.round((merged.get(p.id)! / 1000) * p.pricePiasters), 0);
    if (subtotalPiasters + deliveryFeePiasters > MAX_MONEY_PIASTERS)
      throw new Error("إجمالي طلب التوصيل أكبر من حد العملية الواحدة");
    if (prepaidPiasters > subtotalPiasters + deliveryFeePiasters)
      throw new Error("المقدم أكبر من إجمالي الطلب");
    const code = await nextCode(t, "توصيل", t.deliveryOrder);
    const order = await t.deliveryOrder.create({ data: {
      code, customerId: customer?.id ?? null, customerName, phone, address,
      branchId: input.branchId, channel, subtotalPiasters, deliveryFeePiasters,
      totalPiasters: subtotalPiasters + deliveryFeePiasters, paymentMethod,
      prepaidPiasters, paidPiasters: prepaidPiasters,
      payloadHash, idempotencyKey: input.idempotencyKey ?? null,
      note: input.note?.trim().slice(0, 300) || null, createdById: actor.id,
      lines: { create: products.map((p) => ({
        productId: p.id, qtyMilli: merged.get(p.id)!, unitPricePiasters: p.pricePiasters,
        lineTotalPiasters: Math.round((merged.get(p.id)! / 1000) * p.pricePiasters) })) },
    } });
    if (prepaidPiasters > 0) {
      await postJournal(t, actor.id, order.id, deliveryPrepaidJournal(prepaidPiasters, paymentMethod));
      const shift = paymentMethod === "CASH"
        ? await drawerShift(t, actor, input.branchId) : null;
      await recordCash(t, { branchId: input.branchId, shiftId: shift?.id ?? null,
        kind: "DELIVERY_PREPAID", amountPiasters: prepaidPiasters, method: paymentMethod,
        refType: "DeliveryOrder", refId: order.id, actorId: actor.id });
    }
    await writeAudit(t, { actorId: actor.id, action: "delivery.create", entity: "DeliveryOrder", entityId: order.id,
      summary: `${code} ${channel === "ONLINE" ? "أونلاين" : "توصيل"} إجمالي ${order.totalPiasters / 100} ج لـ${customerName}${prepaidPiasters > 0 ? ` — مقدم ${prepaidPiasters / 100} ج` : ""}` });
    return { order, duplicate: false };
  });
}

export async function advanceDeliveryOrder(client: PrismaClient, actor: Actor, orderId: string,
  input?: { collectedPiasters?: number } & AdvanceOpts) {
  if (input?.collectedPiasters !== undefined)
    nonNegInt(input.collectedPiasters, "مبلغ قبض السائق مش سليم");
  guard(actor, "delivery.advance");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "delivery.advance", input?.idempotencyKey,
      { orderId, expectedStatus: input?.expectedStatus ?? null,
        collectedPiasters: input?.collectedPiasters ?? null });
    if (dupId) return t.deliveryOrder.findUniqueOrThrow({ where: { id: dupId } });
    const order = await t.deliveryOrder.findUnique({ where: { id: orderId }, include: { lines: true } });
    if (!order) throw new Error("طلب التوصيل مش موجود");
    assertBranch(actor, order.branchId);
    if (input?.expectedStatus && order.status !== input.expectedStatus)
      throw new Error("الطلب اتقدّم أصلًا — حدّث الشاشة قبل ما تدوس تاني");
    const next = DELIVERY_NEXT[order.status];
    if (!next) throw new Error("الطلب في حالة ما بتتقدمش");
    // قبض السائق الفعلي: الافتراضي الباقي المستحق، والناقص بيتسجل
    // مستحق عند العميل مش مقبوض كامل بالعافية.
    const duePiasters = Math.max(0, order.totalPiasters - order.prepaidPiasters);
    const collectedPiasters = next === "DELIVERED"
      ? (input?.collectedPiasters ?? duePiasters) : 0;
    if (collectedPiasters > duePiasters)
      throw new Error("قبض السائق أكبر من الباقي المستحق على الطلب");
    const shortPiasters = next === "DELIVERED" ? duePiasters - collectedPiasters : 0;
    const now = new Date();
    // كاش التسليم بيتنسب لوردية اللي سلّم — الكاشير لازم ورديته مفتوحة.
    let shiftId: string | null = null;
    if (next === "DELIVERED") {
      const shift = await t.shift.findFirst({
        where: { branchId: order.branchId, userId: actor.id, status: "OPEN" },
        orderBy: { openedAt: "desc" } });
      if (!shift && actor.role === "CASHIER" && order.paymentMethod === "CASH"
          && collectedPiasters > 0)
        throw new Error("افتح وردية في فرعك الأول قبل قبض كاش التوصيل");
      shiftId = shift?.id ?? null;
    }
    // انتقال حالة مشروط قبل أي خصم/قيد: تقدمين في نفس اللحظة واحد بس يعدي.
    const claim = await t.deliveryOrder.updateMany({
      where: { id: order.id, status: order.status },
      data: { status: next,
        ...(next === "OUT_FOR_DELIVERY" ? { dispatchedAt: now } : {}),
        ...(next === "DELIVERED" ? { deliveredAt: now,
          paidPiasters: order.prepaidPiasters + collectedPiasters, shortPiasters,
          deliveredById: actor.id, shiftId } : {}) } });
    if (claim.count !== 1) throw new Error("الطلب اتقدّم في نفس اللحظة — حدّث وحاول تاني");
    let costPiasters = order.costPiasters;
    if (next === "OUT_FOR_DELIVERY") {
      for (const l of order.lines) {
        const agg = await t.inventoryBatch.aggregate({
          where: { branchId: order.branchId, productId: l.productId, qtyMilli: { gt: 0 },
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
          _sum: { qtyMilli: true } });
        const reservedByOthers = await reservedQty(t, order.branchId, l.productId, order.id);
        if ((agg._sum.qtyMilli ?? 0) - reservedByOthers < l.qtyMilli)
          throw new Error("المخزون اتحجز لطلبات تانية — الطلب ده ما يخرجش دلوقتي");
      }
      // الخروج للتوصيل هو لحظة حركة المخزون FEFO — قبل كده الطلب حجز بس.
      costPiasters = 0;
      for (const l of order.lines) {
        const lineCost = await deductFefo(t, {
          branchId: order.branchId, productId: l.productId, qtyMilli: l.qtyMilli,
          kind: "DELIVERY", refType: "DeliveryOrder", refId: order.id, actorId: actor.id });
        costPiasters += lineCost;
        await t.deliveryLine.update({ where: { id: l.id }, data: { lineCostPiasters: lineCost } });
      }
      await t.deliveryOrder.update({ where: { id: order.id }, data: { costPiasters } });
      if (costPiasters > 0)
        await postJournal(t, actor.id, order.id, deliveryDispatchJournal(costPiasters));
    }
    if (next === "DELIVERED") {
      await postJournal(t, actor.id, order.id,
        deliveryDeliveredJournal(order.subtotalPiasters, order.deliveryFeePiasters,
          costPiasters, order.paymentMethod,
          { prepaidPiasters: order.prepaidPiasters, collectedPiasters }));
      await recordCash(t, { branchId: order.branchId, shiftId, kind: "DELIVERY",
        amountPiasters: collectedPiasters, method: order.paymentMethod,
        refType: "DeliveryOrder", refId: order.id, actorId: actor.id });
      if (order.customerId) {
        // النقاط على المدفوع فعليًا بس — الناقص ما بيكسبش نقاط
        const paidNow = order.prepaidPiasters + collectedPiasters;
        const points = pointsForSpend(paidNow);
        await t.customer.update({ where: { id: order.customerId }, data: {
          points: { increment: points }, visits: { increment: 1 },
          spentPiasters: { increment: paidNow }, lastVisitAt: now } });
        if (points > 0) {
          await t.loyaltyTransaction.create({ data: {
            customerId: order.customerId, kind: "EARN", points,
            valuePiasters: pointsValuePiasters(points),
            refType: "DeliveryOrder", refId: order.id, createdById: actor.id } });
          await postJournal(t, actor.id, order.id, loyaltyEarnJournal(pointsValuePiasters(points)));
        }
      }
    }
    const updated = await t.deliveryOrder.findUniqueOrThrow({ where: { id: order.id } });
    await bindIdempotency(t, actor, "delivery.advance", input?.idempotencyKey, order.id);
    await writeAudit(t, { actorId: actor.id, action: "delivery.advance", entity: "DeliveryOrder", entityId: order.id,
      summary: `${order.code} بقى ${{ PREPARING: "بيتحضّر", OUT_FOR_DELIVERY: "خرج للتوصيل", DELIVERED: `اتسلّم واتقبض ${(order.prepaidPiasters + collectedPiasters) / 100} ج${shortPiasters > 0 ? ` — ناقص ${shortPiasters / 100} ج مستحق عند العميل` : ""}` }[next] ?? next}` });
    return updated;
  });
}

/** إلغاء طلب توصيل: قبل الخروج مجرد حالة، وبعد الخروج البضاعة بترجع
 *  لتشغيلاتها الأصلية وقيد الخروج بيتلغي بقيد عكسي — كله في transaction. */
export async function cancelDeliveryOrder(client: PrismaClient, actor: Actor, orderId: string, reason?: string) {
  guard(actor, "delivery.cancel");
  const cleanReason = reason?.trim().slice(0, 300) || null;
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const order = await t.deliveryOrder.findUnique({ where: { id: orderId }, include: { lines: true } });
    if (!order) throw new Error("طلب التوصيل مش موجود");
    assertBranch(actor, order.branchId);
    if (order.status === "DELIVERED") throw new Error("الطلب اتسلّم واتقبض — ما بيتلغيش، اعمل مرتجع بيع");
    // المرتجع اترد مدفوعه خلاص (شامل المقدم) — إلغاؤه كان بيرد المقدم
    // مرة تانية. الإلغاء للحالات المفتوحة بس.
    if (order.status === "RETURNED") throw new Error("الطلب مرتجع واترد مدفوعه — ما بيتلغيش تاني");
    if (order.status === "CANCELLED") throw new Error("الطلب ملغي أصلًا");
    if (!["NEW", "PREPARING", "OUT_FOR_DELIVERY"].includes(order.status))
      throw new Error("الطلب في حالة ما بتتلغيش");
    const dispatched = order.status === "OUT_FOR_DELIVERY";
    const claim = await t.deliveryOrder.updateMany({
      where: { id: order.id, status: order.status },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: actor.id,
        cancelReason: cleanReason } });
    if (claim.count !== 1) throw new Error("الطلب اتغيّر في نفس اللحظة — حدّث وحاول تاني");
    if (order.prepaidPiasters > 0) {
      // المقدم بيرجع بنفس طريقته وقيد التزامه بيقفل — إلغاء ما يبتلعش مقدم
      const shift = order.paymentMethod === "CASH"
        ? await drawerShift(t, actor, order.branchId) : null;
      await postJournal(t, actor.id, order.id, { source: "delivery-prepaid-refund",
        summary: "رد مقدم طلب توصيل ملغي",
        lines: [{ account: ACC.deliveryDeposit, debitPiasters: order.prepaidPiasters, creditPiasters: 0 },
          { account: order.paymentMethod === "CASH" ? ACC.cash : ACC.card,
            debitPiasters: 0, creditPiasters: order.prepaidPiasters }] });
      await recordCashOut(t, { branchId: order.branchId, shiftId: shift?.id ?? null,
        kind: "DELIVERY_PREPAID_REFUND", amountOutPiasters: order.prepaidPiasters,
        method: order.paymentMethod, refType: "DeliveryOrder", refId: order.id, actorId: actor.id });
    }
    if (dispatched) {
      const moves = await t.stockMovement.findMany({
        where: { refType: "DeliveryOrder", refId: order.id, kind: "DELIVERY" },
        orderBy: { createdAt: "asc" } });
      let restockedCost = 0, wastedCost = 0;
      for (const m of moves) {
        if (!m.inventoryBatchId) continue;
        const qty = -m.qtyMilli;
        const batch = await t.inventoryBatch.findUnique({ where: { id: m.inventoryBatchId } });
        const moveCost = m.costPiasters > 0 ? m.costPiasters
          : batch ? lineCostPiasters(qty, batch.unitCostPiasters) : 0;
        if (batch?.expiresAt && batch.expiresAt.getTime() <= Date.now()) {
          // رجع منتهي: هالك مش مخزون بيع
          wastedCost += moveCost;
          await t.stockMovement.create({ data: {
            branchId: order.branchId, inventoryBatchId: m.inventoryBatchId,
            productId: m.productId, kind: "WASTE", qtyMilli: -qty,
            refType: "DeliveryOrder", refId: order.id,
            reason: "رجع من توصيل ملغي منتهي الصلاحية", actorId: actor.id } });
          continue;
        }
        restockedCost += moveCost;
        await t.inventoryBatch.update({ where: { id: m.inventoryBatchId },
          data: { qtyMilli: { increment: qty },
            consumedCostPiasters: { decrement: moveCost } } });
        await t.stockMovement.create({ data: {
          branchId: order.branchId, inventoryBatchId: m.inventoryBatchId,
          productId: m.productId, kind: "DELIVERY_CANCEL_IN", qtyMilli: qty,
          refType: "DeliveryOrder", refId: order.id,
          reason: cleanReason, actorId: actor.id } });
      }
      if (restockedCost > 0)
        await postJournal(t, actor.id, order.id, deliveryCancelJournal(restockedCost));
      if (wastedCost > 0)
        await postJournal(t, actor.id, order.id,
          { source: "waste", summary: "هالك توصيل ملغي منتهي",
            lines: [{ account: ACC.waste, debitPiasters: wastedCost, creditPiasters: 0 },
                    { account: ACC.deliveryTransit, debitPiasters: 0, creditPiasters: wastedCost }] });
    }
    const updated = await t.deliveryOrder.findUniqueOrThrow({ where: { id: order.id } });
    await writeAudit(t, { actorId: actor.id, action: "delivery.cancel", entity: "DeliveryOrder",
      entityId: order.id,
      summary: `${order.code} اتلغى${dispatched ? " والبضاعة رجعت للمخزون وقيد الخروج اتعكس" : ""}${cleanReason ? ` — ${cleanReason}` : ""}` });
    return updated;
  });
}

/** مرتجع طلب توصيل متسلّم: رد فلوس، بضاعة ترجع لتشغيلاتها (المنتهي
 *  هالك)، نقاط بتتسترجع، وإشعار دائن ETA لو فيه مستند. */
export async function returnDeliveryOrder(client: PrismaClient, actor: Actor, orderId: string,
  input?: { reason?: string; refundMethod?: string; idempotencyKey?: string;
    managerApproved?: boolean; managerId?: string }) {
  guard(actor, "delivery.cancel");
  const refundMethod = input?.refundMethod ? payMethod(input.refundMethod) : null;
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const order = await t.deliveryOrder.findUnique({
      where: { id: orderId }, include: { lines: true } });
    if (!order) throw new Error("طلب التوصيل مش موجود");
    assertBranch(actor, order.branchId);
    // إعادة نفس المفتاح بعد المرتجع بترجع الطلب نفسه، مش خطأ حالة.
    const dupId = await claimIdempotency(t, actor, "delivery.return", input?.idempotencyKey,
      { orderId, refundMethod: refundMethod ?? null, reason: input?.reason?.trim() ?? null });
    if (dupId) return t.deliveryOrder.findUniqueOrThrow({ where: { id: dupId } });
    if (order.status !== "DELIVERED") throw new Error("مرتجع التوصيل للطلبات المتسلّمة بس");
    // الرد بنفس طريقة القبض الأصلية — كاش ما يطلعش من الدرج قصاد كارت.
    const refund = refundMethod ?? order.paymentMethod;
    if (refund !== order.paymentMethod)
      throw new Error("رد مرتجع التوصيل لازم يكون بنفس طريقة الدفع الأصلية");
    await verifyApprover(t, actor, order.paidPiasters, roleCap(actor.role, "returnTotalPiasters"),
      input?.managerApproved, input?.managerId, order.branchId);
    const shift = refund === "CASH" ? await drawerShift(t, actor, order.branchId) : null;
    const claim = await t.deliveryOrder.updateMany({
      where: { id: order.id, status: "DELIVERED" },
      data: { status: "RETURNED", cancelledAt: new Date(), cancelledById: actor.id,
        cancelReason: input?.reason?.trim().slice(0, 300) || "مرتجع توصيل" } });
    if (claim.count !== 1) throw new Error("الطلب اتغيّر في نفس اللحظة");
    const moves = await t.stockMovement.findMany({
      where: { refType: "DeliveryOrder", refId: order.id, kind: "DELIVERY" },
      orderBy: { createdAt: "asc" } });
    let restockedCost = 0;
    for (const m of moves) {
      if (!m.inventoryBatchId) continue;
      const qty = -m.qtyMilli;
      const batch = await t.inventoryBatch.findUnique({ where: { id: m.inventoryBatchId } });
      const expired = !batch || (!!batch.expiresAt && batch.expiresAt.getTime() <= Date.now());
      const moveCost = m.costPiasters > 0 ? m.costPiasters
        : batch ? lineCostPiasters(qty, batch.unitCostPiasters) : 0;
      if (!expired && batch) {
        restockedCost += moveCost;
        await t.inventoryBatch.update({ where: { id: batch.id }, data: {
          qtyMilli: { increment: qty }, consumedCostPiasters: { decrement: moveCost } } });
        await t.stockMovement.create({ data: {
          branchId: order.branchId, inventoryBatchId: batch.id, productId: m.productId,
          kind: "RETURN_IN", qtyMilli: qty, refType: "DeliveryOrder", refId: order.id,
          reason: input?.reason?.slice(0, 200) ?? null, actorId: actor.id } });
      }
    }
    await postJournal(t, actor.id, order.id,
      deliveryReturnJournal(order.totalPiasters, order.paidPiasters, order.shortPiasters,
        restockedCost, order.costPiasters, refund));
    await recordCashOut(t, { branchId: order.branchId, shiftId: shift?.id ?? null, kind: "RETURN",
      amountOutPiasters: order.paidPiasters, method: refund,
      refType: "DeliveryOrder", refId: order.id, actorId: actor.id });
    if (order.customerId) {
      const points = pointsForSpend(order.paidPiasters);
      await t.customer.update({ where: { id: order.customerId },
        data: { spentPiasters: { decrement: order.paidPiasters } } });
      await clawbackLoyalty(t, { customerId: order.customerId, points,
        refType: "DeliveryOrder", refId: order.id, actorId: actor.id });
    }
    // مرتجع قبل تجهيز مستند ETA: الأصلي والإشعار الدائن بيتجهزوا معًا
    // في نفس الـtransaction — قبل كده الطلب المرتجع كان بيضيع من الطابور.
    await queueEtaDeliveryDocTx(t, actor, order, "RECEIPT");
    await queueEtaDeliveryCreditNoteTx(t, actor, order);
    await bindIdempotency(t, actor, "delivery.return", input?.idempotencyKey, order.id);
    await writeAudit(t, { actorId: actor.id, action: "delivery.return", entity: "DeliveryOrder",
      entityId: order.id, summary: `${order.code} مرتجع توصيل — اترد المدفوع ${order.paidPiasters / 100} ج${order.shortPiasters > 0 ? ` واتلغى مستحق ${order.shortPiasters / 100} ج` : ""}` });
    return t.deliveryOrder.findUniqueOrThrow({ where: { id: order.id } });
  });
}

/* ================= نمو: ولاء ================= */
export async function redeemLoyalty(client: PrismaClient, actor: Actor, input: {
  customerId: string; points: number; idempotencyKey?: string;
}) {
  guard(actor, "loyalty.redeem");
  if (!Number.isInteger(input.points) || input.points <= 0 || input.points > MAX_POINTS)
    throw new Error("عدد النقاط مش سليم");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "loyalty.redeem", input.idempotencyKey,
      { customerId: input.customerId, points: input.points });
    const customer = await t.customer.findUnique({ where: { id: input.customerId } });
    if (!customer || !customer.active) throw new Error("العميل مش موجود أو متوقف");
    if (dupId) return { customer, valuePiasters: pointsValuePiasters(input.points), duplicate: true };
    if (actor.branchId && actor.role !== "OWNER" && customer.branchId && customer.branchId !== actor.branchId)
      throw new Error("العميل ده مسجل في فرع تاني");
    if (input.points > customer.points)
      throw new Error(`النقاط أكبر من رصيد العميل (${customer.points} نقطة)`);
    const valuePiasters = pointsValuePiasters(input.points);
    // النقاط بتتحول لرصيد عميل قابل للصرف فعلًا في البيع (CREDIT) —
    // الخصم والإضافة في نفس التحديث المشروط.
    const dec = await t.customer.updateMany({
      where: { id: customer.id, points: { gte: input.points } },
      data: { points: { decrement: input.points },
        creditPiasters: { increment: valuePiasters } } });
    if (dec.count !== 1) throw new Error("رصيد النقاط اتغيّر في نفس اللحظة — حاول تاني");
    await t.loyaltyTransaction.create({ data: {
      customerId: customer.id, kind: "REDEEM", points: -input.points, valuePiasters,
      note: "استبدال برصيد عميل", createdById: actor.id } });
    await postJournal(t, actor.id, customer.id, loyaltyRedeemJournal(valuePiasters));
    await bindIdempotency(t, actor, "loyalty.redeem", input.idempotencyKey, customer.id);
    await writeAudit(t, { actorId: actor.id, action: "loyalty.redeem", entity: "Customer", entityId: customer.id,
      summary: `${customer.name} استبدل ${input.points} نقطة بـ${valuePiasters / 100} ج رصيد — باقي ${customer.points - input.points} نقطة` });
    return { customer: { ...customer, points: customer.points - input.points,
      creditPiasters: customer.creditPiasters + valuePiasters }, valuePiasters };
  });
}

/* ================= نمو: طابور مستندات ETA ================= */
async function etaConfig(t: Tx, branchId?: string | null): Promise<EtaConfig> {
  const rows = await t.setting.findMany({ where: { key: { startsWith: "eta." } } });
  const get = (k: string) => rows.find((r) => r.key === k)?.value || null;
  // كود فرع ETA لكل فرع لوحده (eta.branchCode.<branchId>) ويرجع للعام
  return { taxId: get("eta.taxId"),
    branchCode: (branchId ? get(`eta.branchCode.${branchId}`) : null) ?? get("eta.branchCode"),
    activityCode: get("eta.activityCode"), certificateReady: get("eta.cert") === "1",
    itemCodesRegistered: get("eta.itemCodes") === "1",
    governate: (branchId ? get(`eta.governate.${branchId}`) : null) ?? get("eta.governate"),
    regionCity: (branchId ? get(`eta.regionCity.${branchId}`) : null) ?? get("eta.regionCity") };
}
const unitTypeOf = (sellBy: string) => (sellBy === "WEIGHT" ? "KGM" : "EA");

async function etaDocInput(t: Tx, doc: { kind: string; saleId: string | null; deliveryOrderId: string | null; saleReturnId?: string | null },
  receiver?: { receiverName?: string | null; receiverTaxId?: string | null }): Promise<EtaDocumentInput & { branchId: string | null }> {
  if (doc.saleReturnId) {
    const ret = await t.saleReturn.findUnique({ where: { id: doc.saleReturnId },
      include: { sale: true, lines: true } });
    if (!ret) throw new Error("المرتجع مش موجود");
    const products = await t.product.findMany({
      where: { id: { in: ret.lines.map((l) => l.productId) } } });
    const byId = new Map(products.map((x) => [x.id, x]));
    return { kind: "CREDIT_NOTE", internalId: `${ret.sale.code}-CN-${ret.code}`,
      issuedAt: ret.createdAt, totalPiasters: ret.totalPiasters, discountPiasters: 0,
      receiverName: receiver?.receiverName ?? null,
      receiverTaxId: receiver?.receiverTaxId ?? null, branchId: ret.branchId,
      lines: ret.lines.map((l) => { const prod = byId.get(l.productId);
        return { description: prod?.name ?? "مرتجع", itemCode: prod?.code ?? l.productId,
          unitType: unitTypeOf(prod?.sellBy ?? "PIECE"), qtyMilli: l.qtyMilli,
          unitPricePiasters: l.qtyMilli ? Math.round((l.amountPiasters * 1000) / l.qtyMilli) : 0,
          lineTotalPiasters: l.amountPiasters }; }) };
  }
  if (doc.saleId) {
    const sale = await t.sale.findUnique({ where: { id: doc.saleId },
      include: { lines: { include: { product: true } } } });
    if (!sale) throw new Error("الفاتورة مش موجودة");
    // فاتورة أوفلاين: تاريخ الإصدار وقت البيع على الجهاز مش وقت المزامنة
    return { kind: doc.kind, internalId: sale.code,
      issuedAt: sale.clientCreatedAt ?? sale.createdAt,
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
    if (doc.kind === "CREDIT_NOTE" ? order.status !== "RETURNED"
        : !["DELIVERED", "RETURNED"].includes(order.status))
      throw new Error("مستند ETA بعد تسليم طلب التوصيل بس");
    return { kind: doc.kind,
      internalId: doc.kind === "CREDIT_NOTE" ? `${order.code}-CN` : order.code,
      issuedAt: doc.kind === "CREDIT_NOTE"
        ? (order.cancelledAt ?? order.deliveredAt ?? order.createdAt)
        : (order.deliveredAt ?? order.createdAt),
      totalPiasters: order.totalPiasters, deliveryFeePiasters: order.deliveryFeePiasters,
      receiverName: receiver?.receiverName ?? order.customerName,
      receiverTaxId: receiver?.receiverTaxId ?? null, branchId: order.branchId,
      lines: order.lines.map((l) => ({ description: l.product.name, itemCode: l.product.code,
        unitType: unitTypeOf(l.product.sellBy), qtyMilli: l.qtyMilli,
        unitPricePiasters: l.unitPricePiasters, lineTotalPiasters: l.lineTotalPiasters })) };
  }
  throw new Error("المستند لازم يتربط بفاتورة أو طلب توصيل متسلّم");
}

/** مستلم مستند موجود من الـpayload بتاعه — الإشعار الدائن والتحويل
 *  بين إيصال وفاتورة بيحتفظوا بيه بدل ما يرجع عميل نقدي. */
function etaReceiverOf(payloadJson: string):
  { receiverName: string | null; receiverTaxId: string | null } {
  try {
    const old = JSON.parse(payloadJson) as { receiver?: { name?: string; id?: string } };
    return { receiverName: old.receiver?.name || null,
      receiverTaxId: old.receiver?.id || null };
  } catch { return { receiverName: null, receiverTaxId: null }; }
}
/** إعادة بناء مستند قائم بنوع/مستلم جديدين (إيصال بقى فاتورة شركة
 *  برقم تسجيل، أو تصحيح مستلم) — نفس السجل، payload وحالة جداد. */
async function rebuildEtaDocumentTx(t: Tx, actor: Actor,
  doc: { id: string; code: string; saleId: string | null; deliveryOrderId: string | null },
  kind: string,
  receiver: { receiverName?: string | null; receiverTaxId?: string | null }) {
  const docInput = await etaDocInput(t,
    { kind, saleId: doc.saleId, deliveryOrderId: doc.deliveryOrderId }, receiver);
  const cfg = await etaConfig(t, docInput.branchId);
  const payload = buildEtaPayload(cfg, docInput);
  const verdict = validateEtaDocument(cfg, docInput);
  const updated = await t.etaDocument.update({ where: { id: doc.id }, data: {
    kind, branchId: docInput.branchId, internalId: docInput.internalId,
    status: verdict.status, totalPiasters: docInput.totalPiasters,
    payloadJson: JSON.stringify(payload), payloadHash: etaPayloadHash(payload),
    attempts: { increment: 1 }, lastError: verdict.error,
    nextRetryAt: verdict.status === "READY" ? null : new Date(Date.now() + 3600_000) } });
  await writeAudit(t, { actorId: actor.id, action: "eta.rebuild", entity: "EtaDocument",
    entityId: doc.id,
    summary: `${doc.code} اتعاد تجهيزه ${kind === "INVOICE" ? "فاتورة شركة" : kind === "RECEIPT" ? "إيصال" : "إشعار دائن"} (${verdict.status}) — لسه ما اتبعتش للمصلحة` });
  return updated;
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
  if (kind === "CREDIT_NOTE")
    throw new Error("الإشعار الدائن بيطلع من المرتجع نفسه — ما بيتعملش يدوي");
  if (!["RECEIPT", "INVOICE"].includes(kind)) throw new Error("نوع المستند مش معروف");
  if (input.receiverName && input.receiverName.length > 120) throw new Error("اسم المستلم طويل زيادة");
  if (input.receiverTaxId && !/^\d{9}$/.test(input.receiverTaxId))
    throw new Error("رقم تسجيل المستلم ٩ أرقام");
  // إيصال برقم تسجيل شركة تناقض: البيع لشركة برقمها فاتورة (I) مش
  // إيصال (R) — النوع الصريح الغلط بيترفض بدل ما يتبني مستند غلط.
  if (kind === "RECEIPT" && input.receiverTaxId)
    throw new Error("بيع لشركة برقم تسجيله فاتورة شركة مش إيصال — اختار فاتورة");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dup = await t.etaDocument.findFirst({
      where: input.saleId ? { saleId: input.saleId, kind: { not: "CREDIT_NOTE" } }
        : { deliveryOrderId: input.deliveryOrderId, kind: { not: "CREDIT_NOTE" } } });
    if (dup) {
      if (actor.role === "ADMIN" && actor.branchId && dup.branchId
          && dup.branchId !== actor.branchId) throw new Error("المستند ده من فرع تاني");
      // بيع واحد = مستند أصلي واحد: إيصال وفاتورة مع بعض ازدواج
      // إبلاغ. الإيصال اللي لسه ما اتبعتش يتحول فاتورة شركة لو طلبها
      // برقم تسجيل، والفاتورة ما بتنزلش إيصال، والمتبعت ما بيتحولش.
      let document = dup;
      const oldReceiver = etaReceiverOf(dup.payloadJson);
      const receiver = {
        receiverName: input.receiverName ?? oldReceiver.receiverName,
        receiverTaxId: input.receiverTaxId ?? oldReceiver.receiverTaxId };
      if (dup.kind !== kind) {
        if (dup.status === "SUBMITTED")
          throw new Error(`المستند اتبعت خلاص ${dup.kind === "INVOICE" ? "فاتورة" : "إيصال"} — ما يتعملش مستند تاني لنفس البيع`);
        if (dup.kind === "INVOICE")
          throw new Error("المستند اتجهّز فاتورة شركة أصلًا — ما يتعملش إيصال تاني لنفس البيع");
        document = await rebuildEtaDocumentTx(t, actor, dup, kind, receiver);
      } else if ((input.receiverTaxId && input.receiverTaxId !== oldReceiver.receiverTaxId)
          || (input.receiverName && input.receiverName !== oldReceiver.receiverName)) {
        // نفس النوع بمستلم مصحح: بيتبني من جديد بدل ما التصحيح يضيع
        // في duplicate صامتة (فاتورة FAILED من غير رقم كانت بتقفل).
        if (dup.status === "SUBMITTED")
          throw new Error("المستند اتبعت خلاص — مستلمه ما بيتعدلش");
        document = await rebuildEtaDocumentTx(t, actor, dup, kind, receiver);
      }
      // طلب مرتجع مستنده الأصلي موجود وإشعاره ناقص: بيكمل هنا
      if (input.deliveryOrderId) {
        const order = await t.deliveryOrder.findUnique({ where: { id: input.deliveryOrderId } });
        if (order?.status === "RETURNED")
          await queueEtaDeliveryCreditNoteTx(t, actor, order);
      }
      if (input.saleId) {
        const sale = await t.sale.findUnique({ where: { id: input.saleId } });
        const returns = await t.saleReturn.findMany({
          where: { saleId: input.saleId, etaDocument: null } });
        if (sale) for (const ret of returns) await queueEtaCreditNoteTx(t, actor, sale, ret);
      }
      return { document, duplicate: true };
    }
    const docInput = await etaDocInput(t,
      { kind, saleId: input.saleId ?? null, deliveryOrderId: input.deliveryOrderId ?? null }, input);
    if (actor.role === "ADMIN" && actor.branchId && docInput.branchId
        && docInput.branchId !== actor.branchId)
      throw new Error("المستند ده من فرع تاني");
    const cfg = await etaConfig(t, docInput.branchId);
    const payload = buildEtaPayload(cfg, docInput);
    const verdict = validateEtaDocument(cfg, docInput);
    const code = await nextCode(t, "ETA", t.etaDocument);
    const document = await t.etaDocument.create({ data: {
      code, kind, saleId: input.saleId ?? null, deliveryOrderId: input.deliveryOrderId ?? null,
      branchId: docInput.branchId, internalId: docInput.internalId, status: verdict.status,
      totalPiasters: docInput.totalPiasters, payloadJson: JSON.stringify(payload),
      payloadHash: etaPayloadHash(payload), attempts: 1, lastError: verdict.error,
      nextRetryAt: verdict.status === "READY" ? null : new Date(Date.now() + 3600_000),
      createdById: actor.id } });
    await writeAudit(t, { actorId: actor.id, action: "eta.queue", entity: "EtaDocument", entityId: document.id,
      summary: `${code} مستند ${kind === "INVOICE" ? "فاتورة" : "إيصال"} ${docInput.internalId} اتجهّز في الطابور (${verdict.status}) — لسه ما اتبعتش للمصلحة` });
    // طلب توصيل مرتجع: الإشعار الدائن بيطلع مع الأصلي على طول
    if (input.deliveryOrderId) {
      const order = await t.deliveryOrder.findUnique({ where: { id: input.deliveryOrderId } });
      if (order?.status === "RETURNED")
        await queueEtaDeliveryCreditNoteTx(t, actor, order);
    }
    // مرتجعات حصلت قبل تجهيز المستند: إشعاراتها الدائنة بتتجهز معاه
    if (input.saleId) {
      const sale = await t.sale.findUnique({ where: { id: input.saleId } });
      const returns = await t.saleReturn.findMany({
        where: { saleId: input.saleId, etaDocument: null } });
      if (sale) for (const ret of returns) await queueEtaCreditNoteTx(t, actor, sale, ret);
    }
    return { document, duplicate: false };
  });
}

/** تجهيز جماعي: أقدم فواتير وطلبات توصيل متسلّمة من غير مستند الأول —
 *  الأقدم ما يستناش ورا الجديد للأبد. */
export async function queueEtaBacklog(client: PrismaClient, actor: Actor, limit = 100) {
  guard(actor, "eta.manage");
  const cap = Math.min(Math.max(1, Math.floor(limit) || 100), 200);
  const branchFilter = actor.role === "ADMIN" && actor.branchId
    ? { branchId: actor.branchId } : {};
  const [sales, orders] = await Promise.all([
    client.sale.findMany({ where: { ...branchFilter, etaDocuments: { none: { kind: { not: "CREDIT_NOTE" } } } },
      orderBy: { createdAt: "asc" }, take: cap, select: { id: true, createdAt: true } }),
    client.deliveryOrder.findMany({
      where: { ...branchFilter, status: { in: ["DELIVERED", "RETURNED"] },
        OR: [{ etaDocuments: { none: { kind: { not: "CREDIT_NOTE" } } } },
          { status: "RETURNED", etaDocuments: { none: { kind: "CREDIT_NOTE" } } }] },
      orderBy: { deliveredAt: "asc" }, take: cap, select: { id: true, deliveredAt: true } }),
  ]);
  const queue = [
    ...sales.map((x) => ({ at: x.createdAt.getTime(), saleId: x.id, deliveryOrderId: undefined as string | undefined })),
    ...orders.map((x) => ({ at: (x.deliveredAt ?? new Date(0)).getTime(), saleId: undefined as string | undefined, deliveryOrderId: x.id })),
  ].sort((a, b) => a.at - b.at);
  let queued = 0, failed = 0;
  for (const item of queue) { if (queued >= cap) break;
    try {
      const r = await queueEtaDocument(client, actor,
        item.saleId ? { saleId: item.saleId } : { deliveryOrderId: item.deliveryOrderId });
      if (!r.duplicate) queued++;
    } catch { failed++; } // مستند مسموم ما يوقفش الطابور كله
  }
  return { queued, failed };
}

/** إشعار دائن لمرتجع فاتورة ليها مستند ETA — بيتنادى جوه transaction
 *  المرتجع نفسه، مرة واحدة لكل مرتجع. */
async function queueEtaCreditNoteTx(t: Tx, actor: Actor,
  sale: { id: string; code: string }, ret: { id: string; code: string }) {
  const existing = await t.etaDocument.findUnique({ where: { saleReturnId: ret.id } });
  if (existing) return existing;
  // الإشعار الدائن على فاتورة شركة بيحمل مستلمها برقم تسجيله — مش
  // عميل نقدي — وإلا المصلحة ما تربطوش بالأصلي.
  const original = await t.etaDocument.findFirst({
    where: { saleId: sale.id, kind: { not: "CREDIT_NOTE" } } });
  const docInput = await etaDocInput(t,
    { kind: "CREDIT_NOTE", saleId: sale.id, deliveryOrderId: null, saleReturnId: ret.id },
    original ? etaReceiverOf(original.payloadJson) : undefined);
  const cfg = await etaConfig(t, docInput.branchId);
  const payload = buildEtaPayload(cfg, docInput);
  const verdict = validateEtaDocument(cfg, docInput);
  const code = await nextCode(t, "ETA", t.etaDocument);
  const document = await t.etaDocument.create({ data: {
    code, kind: "CREDIT_NOTE", saleId: sale.id, saleReturnId: ret.id,
    branchId: docInput.branchId, internalId: docInput.internalId, status: verdict.status,
    totalPiasters: docInput.totalPiasters, payloadJson: JSON.stringify(payload),
    payloadHash: etaPayloadHash(payload), attempts: 1, lastError: verdict.error,
    nextRetryAt: verdict.status === "READY" ? null : new Date(Date.now() + 3600_000),
    createdById: actor.id } });
  await writeAudit(t, { actorId: actor.id, action: "eta.creditNote", entity: "EtaDocument",
    entityId: document.id,
    summary: `${code} إشعار دائن لمرتجع ${ret.code} من فاتورة ${sale.code} اتجهّز في الطابور (${verdict.status}) — لسه ما اتبعتش للمصلحة` });
  return document;
}

/** مستند توصيل أصلي جوه transaction قائمة (مرتجع قبل التجهيز). */
async function queueEtaDeliveryDocTx(t: Tx, actor: Actor,
  order: { id: string; code: string }, kind: string) {
  const existing = await t.etaDocument.findFirst({
    where: { deliveryOrderId: order.id, kind: { not: "CREDIT_NOTE" } } });
  if (existing) return existing;
  const docInput = await etaDocInput(t,
    { kind, saleId: null, deliveryOrderId: order.id });
  const cfg = await etaConfig(t, docInput.branchId);
  const payload = buildEtaPayload(cfg, docInput);
  const verdict = validateEtaDocument(cfg, docInput);
  const code = await nextCode(t, "ETA", t.etaDocument);
  const document = await t.etaDocument.create({ data: {
    code, kind, deliveryOrderId: order.id,
    branchId: docInput.branchId, internalId: docInput.internalId, status: verdict.status,
    totalPiasters: docInput.totalPiasters, payloadJson: JSON.stringify(payload),
    payloadHash: etaPayloadHash(payload), attempts: 1, lastError: verdict.error,
    nextRetryAt: verdict.status === "READY" ? null : new Date(Date.now() + 3600_000),
    createdById: actor.id } });
  await writeAudit(t, { actorId: actor.id, action: "eta.queue", entity: "EtaDocument",
    entityId: document.id,
    summary: `${code} مستند توصيل ${order.code} اتجهّز في الطابور (${verdict.status}) — لسه ما اتبعتش للمصلحة` });
  return document;
}

/** إشعار دائن لمرتجع توصيل ليه مستند ETA — مرة واحدة لكل طلب. */
async function queueEtaDeliveryCreditNoteTx(t: Tx, actor: Actor,
  order: { id: string; code: string }) {
  const existing = await t.etaDocument.findFirst({
    where: { deliveryOrderId: order.id, kind: "CREDIT_NOTE" } });
  if (existing) return existing;
  const original = await t.etaDocument.findFirst({
    where: { deliveryOrderId: order.id, kind: { not: "CREDIT_NOTE" } } });
  const docInput = await etaDocInput(t,
    { kind: "CREDIT_NOTE", saleId: null, deliveryOrderId: order.id },
    original ? etaReceiverOf(original.payloadJson) : undefined);
  const cfg = await etaConfig(t, docInput.branchId);
  const payload = buildEtaPayload(cfg, docInput);
  const verdict = validateEtaDocument(cfg, docInput);
  const code = await nextCode(t, "ETA", t.etaDocument);
  const document = await t.etaDocument.create({ data: {
    code, kind: "CREDIT_NOTE", deliveryOrderId: order.id,
    branchId: docInput.branchId, internalId: docInput.internalId, status: verdict.status,
    totalPiasters: docInput.totalPiasters, payloadJson: JSON.stringify(payload),
    payloadHash: etaPayloadHash(payload), attempts: 1, lastError: verdict.error,
    nextRetryAt: verdict.status === "READY" ? null : new Date(Date.now() + 3600_000),
    createdById: actor.id } });
  await writeAudit(t, { actorId: actor.id, action: "eta.creditNote", entity: "EtaDocument",
    entityId: document.id,
    summary: `${code} إشعار دائن لمرتجع توصيل ${order.code} اتجهّز في الطابور (${verdict.status}) — لسه ما اتبعتش للمصلحة` });
  return document;
}

/** إعادة تجهيز/تحقق من مستند: بيحدّث الـpayload والحالة، ومش بيبعت حاجة
 *  للمصلحة لحد ما بيانات الاعتماد وشهادة التوقيع تتربط وتتختبر فعليًا. */
export async function retryEtaDocument(client: PrismaClient, actor: Actor, id: string,
  correction?: { receiverName?: string; receiverTaxId?: string }) {
  guard(actor, "eta.manage");
  if (correction?.receiverName && correction.receiverName.length > 120)
    throw new Error("اسم المستلم طويل زيادة");
  if (correction?.receiverTaxId && !/^\d{9}$/.test(correction.receiverTaxId))
    throw new Error("رقم تسجيل المستلم ٩ أرقام");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const doc = await t.etaDocument.findUnique({ where: { id } });
    if (!doc) throw new Error("مستند ETA مش موجود");
    if (actor.role === "ADMIN" && actor.branchId && doc.branchId
        && doc.branchId !== actor.branchId) throw new Error("المستند ده من فرع تاني");
    if (doc.status === "SUBMITTED") throw new Error("المستند ده اتبعت قبل كده");
    const receiver: { receiverName?: string | null; receiverTaxId?: string | null } =
      etaReceiverOf(doc.payloadJson);
    // تصحيح مستند FAILED: بيانات مستلم جديدة بتحل محل القديمة
    if (correction?.receiverName) receiver.receiverName = correction.receiverName;
    if (correction?.receiverTaxId) receiver.receiverTaxId = correction.receiverTaxId;
    // رقم تسجيل شركة على إيصال بيحوله فاتورة شركة — النوع بيتحفظ
    // مع الـpayload، مش إيصال (R) بمستلم شركة (B) متناقض.
    const kind = doc.kind === "CREDIT_NOTE" ? doc.kind
      : receiver.receiverTaxId ? "INVOICE" : doc.kind;
    const docInput = await etaDocInput(t, { ...doc, kind }, receiver);
    const cfg = await etaConfig(t, docInput.branchId);
    const payload = buildEtaPayload(cfg, docInput);
    const verdict = validateEtaDocument(cfg, docInput);
    const updated = await t.etaDocument.update({ where: { id }, data: {
      kind, status: verdict.status, totalPiasters: docInput.totalPiasters,
      payloadJson: JSON.stringify(payload), payloadHash: etaPayloadHash(payload),
      attempts: { increment: 1 }, lastError: verdict.error,
      nextRetryAt: verdict.status === "READY" ? null : new Date(Date.now() + 3600_000) } });
    await writeAudit(t, { actorId: actor.id, action: "eta.retry", entity: "EtaDocument", entityId: id,
      summary: `${doc.code} اتعاد تجهيزه (${verdict.status}) — ${verdict.status === "READY" ? "جاهز للإرسال، لسه ما اتبعتش" : verdict.error}` });
    return updated;
  });
}

/** إعادة تجهيز جماعية لطابور QUEUED: الأقدم الأول، بسقف واضح، وكل مستند
 *  بيتحقق من جديد (بيانات ETA ممكن تكون اكتملت من آخر مرة). */
export async function retryEtaQueue(client: PrismaClient, actor: Actor, limit = 50, force = false) {
  guard(actor, "eta.manage");
  const cap = Math.min(Math.max(1, Math.floor(limit) || 50), 200);
  const docs = await client.etaDocument.findMany({
    where: { status: "QUEUED",
      ...(actor.role === "ADMIN" && actor.branchId ? { branchId: actor.branchId } : {}),
      ...(force ? {} : { OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: new Date() } }] }) },
    orderBy: { createdAt: "asc" },
    take: cap, select: { id: true } });
  let ready = 0, queued = 0, failed = 0;
  for (const d of docs) {
    try {
      const r = await retryEtaDocument(client, actor, d.id);
      if (r.status === "READY") ready++;
      else if (r.status === "FAILED") failed++;
      else queued++;
    } catch { failed++; }
  }
  return { retried: docs.length, ready, queued, failed };
}

/* ================= إعدادات ذرّية (ETA / تشغيل / أسعار وأهداف) ================= */
export const SETTING_LABELS: Record<string, string> = {
  wasteLimitBps: "حد الهالك", "eta.taxId": "رقم التسجيل الضريبي",
  "eta.branchCode": "كود فرع الفاتورة الإلكترونية",
  "eta.activityCode": "كود نشاط الفاتورة الإلكترونية", "eta.cert": "حالة الشهادة الرقمية",
  "eta.itemCodes": "اعتماد أكواد أصناف ETA",
  "eta.governate": "محافظة مُصدر ETA", "eta.regionCity": "مدينة/منطقة مُصدر ETA",
  "ops.leadDays": "مهلة توريد الخامات", "ops.leadSigmaDays": "تذبذب مهلة التوريد",
  "ops.serviceLevel": "مستوى خدمة المخزون", "ops.orderCostPiasters": "تكلفة طلب الشراء",
  "ops.holdingRateBpsPerYear": "تكلفة الاحتفاظ بالمخزون",
  "ops.ingredientShelfLifeDays": "صلاحية الخامات الافتراضية",
  "ops.packQtyMilli": "حجم عبوة الشراء",
  "ops.factoryBatchesPerDay": "طاقة المصنع اليومية بالتشغيلات",
  "ops.planCashLimitPiasters": "حد سيولة خطة بكرة",
  "ops.weight.margin": "وزن المالك: الربح", "ops.weight.service": "وزن المالك: الخدمة",
  "ops.weight.waste": "وزن المالك: الهالك", "ops.weight.cash": "وزن المالك: السيولة",
  "ops.markdown.maxBps": "أقصى تخفيض آخر يوم", "ops.markdown.startHourCairo": "بداية تخفيض آخر يوم (ساعة القاهرة)",
  "ops.countRecountBps": "حد إعادة عدّ الجرد", "ops.summaryHourCairo": "ساعة الملخص الصباحي (القاهرة)",
  "ops.closeHourCairo": "ساعة إغلاق اليوم (القاهرة)",
};
const OPS_RANGES: Record<string, [number, number, boolean]> = {
  // [min, max, integer] — فاضي = مسح الإعداد (يرجع «مش مضبوط» بصدق)
  "ops.leadDays": [0.1, 60, false], "ops.leadSigmaDays": [0, 30, false],
  "ops.serviceLevel": [0.5, 0.999, false], "ops.orderCostPiasters": [0, 1_000_000_000, true],
  "ops.holdingRateBpsPerYear": [0, 10000, true],
  "ops.ingredientShelfLifeDays": [1, 3650, true], "ops.packQtyMilli": [1, MAX_QTY_MILLI, true],
  "ops.factoryBatchesPerDay": [1, 100000, true],
  "ops.planCashLimitPiasters": [0, 1_000_000_000, true],
  "ops.weight.margin": [0, 10, false], "ops.weight.service": [0, 10, false],
  "ops.weight.waste": [0, 10, false], "ops.weight.cash": [0, 10, false],
  "ops.markdown.maxBps": [0, 9000, true], "ops.markdown.startHourCairo": [0, 23, true],
  "ops.countRecountBps": [0, 10000, true], "ops.summaryHourCairo": [0, 23, true],
  "ops.closeHourCairo": [0, 23, true],
};
export function ownerWeightsFromSettings(
  get: (k: string) => string | undefined): DecisionWeights | null {
  const w = { margin: Number(get("ops.weight.margin")),
    service: Number(get("ops.weight.service")),
    waste: Number(get("ops.weight.waste")), cash: Number(get("ops.weight.cash")) };
  const any = ["margin", "service", "waste", "cash"].some(
    (k) => get(`ops.weight.${k}`) !== undefined && get(`ops.weight.${k}`) !== "");
  if (!any) return null;
  if (Object.values(w).some((v) => !Number.isFinite(v) || v < 0)
      || w.margin + w.service + w.waste + w.cash <= 0) return null;
  return w;
}
export function validateSetting(actor: Actor, key: string, value: string): void {
  const perBranch = /^eta\.(branchCode|governate|regionCity)\.[A-Za-z0-9_-]{1,64}$/.test(key);
  if (!(key in SETTING_LABELS) && !perBranch) throw new Error("إعداد مش معروف");
  // المدير المربوط بفرع: إعدادات ETA لفرعه بس، مش الإعدادات العامة
  if (actor.role === "ADMIN" && actor.branchId
      && ![`eta.branchCode.${actor.branchId}`, `eta.governate.${actor.branchId}`,
        `eta.regionCity.${actor.branchId}`].includes(key))
    throw new Error("المدير المربوط بفرع يعدّل إعدادات ETA لفرعه بس");
  if (typeof value !== "string" || value.length > 64) throw new Error("قيمة الإعداد طويلة");
  if ((key === "eta.cert" || key === "eta.itemCodes") && !["0", "1"].includes(value)) throw new Error("قيمة الشهادة/الأكواد غلط");
  if (key === "wasteLimitBps" && (!/^\d{1,5}$/.test(value) || Number(value) > 10000))
    throw new Error("حد الهالك نسبة من صفر لمية في المية");
  if (key === "eta.taxId" && value && !/^\d{9}$/.test(value)) throw new Error("رقم التسجيل الضريبي ٩ أرقام");
  if ((key.startsWith("eta.branchCode") || key === "eta.activityCode") && value && !/^\d{1,10}$/.test(value))
    throw new Error("الكود أرقام بس");
  if ((key.startsWith("eta.governate") || key.startsWith("eta.regionCity")) && value
      && !/^[\p{L}][\p{L} .'-]{1,40}$/u.test(value))
    throw new Error("المحافظة/المدينة حروف بس");
  const range = OPS_RANGES[key];
  if (range && value !== "") {
    const n = Number(value);
    if (!Number.isFinite(n) || n < range[0] || n > range[1] || (range[2] && !Number.isInteger(n)))
      throw new Error(`قيمة ${SETTING_LABELS[key]} بره المدى المقبول`);
  }
}
/** حفظ مجموعة إعدادات في transaction واحدة: الكل أو لا شيء —
 *  مفيش حفظ نصفي لبيانات ETA/التشغيل. */
export async function updateSettingsBatch(client: PrismaClient, actor: Actor,
  entries: { key: string; value: string }[]) {
  guard(actor, "settings.manage");
  if (!Array.isArray(entries) || !entries.length || entries.length > 20)
    throw new Error("مفيش إعدادات للحفظ");
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.key)) throw new Error("إعداد مكرر في نفس الحفظ");
    seen.add(e.key);
    validateSetting(actor, e.key, e.value);
  }
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    for (const e of entries) {
      if (e.value === "" && e.key.startsWith("ops."))
        await t.setting.deleteMany({ where: { key: e.key } });
      else
        await t.setting.upsert({ where: { key: e.key },
          create: { key: e.key, value: e.value }, update: { value: e.value } });
    }
    await writeAudit(t, { actorId: actor.id, action: "settings.update", entity: "Setting",
      entityId: entries.map((e) => e.key).join(",").slice(0, 120),
      summary: `اتحدّثت إعدادات: ${entries.map((e) => SETTING_LABELS[e.key] ?? "إعداد ETA لفرع").join("، ")}` });
    return entries.length;
  });
}
/** أسعار + أهداف فروع + حد هالك في transaction واحدة بتأكيد واحد. */
export async function updateCatalogSettings(client: PrismaClient, actor: Actor, input: {
  prices?: { id: string; pricePiasters: number }[];
  targets?: { id: string; targetPiasters: number }[];
  wasteLimitBps?: number;
}) {
  guard(actor, "settings.manage");
  const prices = input.prices ?? [], targets = input.targets ?? [];
  if (prices.length > 200 || targets.length > 50) throw new Error("تعديلات كتير في حفظ واحد");
  if (!prices.length && !targets.length && input.wasteLimitBps === undefined)
    throw new Error("مفيش تغييرات للحفظ");
  if (prices.length || input.wasteLimitBps !== undefined) {
    guard(actor, "product.manage"); assertGlobalScope(actor);
  }
  for (const p of prices) posInt(p.pricePiasters, "السعر لازم يكون أكبر من صفر");
  for (const t of targets) {
    if (!Number.isInteger(t.targetPiasters) || t.targetPiasters < 0 || t.targetPiasters > 1_000_000_000)
      throw new Error("الهدف مش سليم");
    if (actor.role === "ADMIN" && actor.branchId && actor.branchId !== t.id)
      throw new Error("المدير المربوط بفرع يعدّل هدف فرعه بس");
  }
  if (input.wasteLimitBps !== undefined)
    validateSetting(actor, "wasteLimitBps", String(input.wasteLimitBps));
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const changed: string[] = [];
    for (const p of prices) {
      const product = await t.product.findUnique({ where: { id: p.id } });
      if (!product) throw new Error("صنف مش موجود في قائمة الأسعار");
      if (product.pricePiasters === p.pricePiasters) continue;
      await t.product.update({ where: { id: p.id }, data: { pricePiasters: p.pricePiasters } });
      await t.productPriceHistory.create({ data: {
        productId: p.id, pricePiasters: p.pricePiasters, createdById: actor.id } });
      changed.push(`سعر ${product.name} ${p.pricePiasters / 100} ج`);
    }
    for (const tg of targets) {
      const branch = await t.branch.findUnique({ where: { id: tg.id } });
      if (!branch) throw new Error("فرع مش موجود في قائمة الأهداف");
      if (branch.dailyTargetPiasters === tg.targetPiasters) continue;
      await t.branch.update({ where: { id: tg.id },
        data: { dailyTargetPiasters: tg.targetPiasters } });
      changed.push(`هدف ${branch.name} ${tg.targetPiasters / 100} ج`);
    }
    if (input.wasteLimitBps !== undefined) {
      await t.setting.upsert({ where: { key: "wasteLimitBps" },
        create: { key: "wasteLimitBps", value: String(input.wasteLimitBps) },
        update: { value: String(input.wasteLimitBps) } });
      changed.push(`حد الهالك ${input.wasteLimitBps / 100}%`);
    }
    await writeAudit(t, { actorId: actor.id, action: "settings.catalog", entity: "Setting",
      summary: changed.length ? `اتحفظت الأسعار والأهداف: ${changed.join("، ")}`.slice(0, 500)
        : "حفظ أسعار وأهداف من غير تغيير فعلي" });
    return changed.length;
  });
}

/* ================= طلب فرع / إرسال متعدد السطور ================= */
/** طلب فرع بميعاد احتياج: تحويل PENDING من المصنع/فرع تاني لفرع الطالب،
 *  والاعتماد (approveTransfer) يقدر يقصّ الكميات. */
export async function createBranchRequest(client: PrismaClient, actor: Actor, input: {
  fromBranchId: string; toBranchId: string; neededBy: Date | string;
  note?: string; idempotencyKey?: string;
  lines: { productId: string; qtyMilli: number }[];
}) {
  if (!input.neededBy) throw new Error("طلب الفرع محتاج ميعاد احتياج");
  if (actor.branchId && actor.role !== "OWNER" && actor.role !== "FACTORY"
      && actor.branchId !== input.toBranchId)
    throw new Error("تطلب لفرعك بس");
  return createTransfer(client, actor, { ...input, source: "BRANCH_REQUEST" });
}

/** إرسال مباشر متعدد السطور في معاملة واحدة: إنشاء + خصم FEFO + IN_TRANSIT
 *  ذرّيًا (المرسل هو المعتمد — مالك/مدير/مصنع بس، الكاشير يطلب ويستلم). */
export async function sendTransfer(client: PrismaClient, actor: Actor, input: {
  fromBranchId: string; toBranchId: string; note?: string; idempotencyKey?: string;
  neededBy?: Date | string;
  lines: { productId: string; qtyMilli: number }[];
}) {
  guardTransferApprove(actor);
  assertBranch(actor, input.fromBranchId);
  if (input.fromBranchId === input.toBranchId) throw new Error("التحويل لنفس الفرع ملوش معنى");
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 100)
    throw new Error("الإرسال فاضي أو كبير زيادة");
  const neededBy = parseNeededBy(input.neededBy);
  const merged = new Map<string, number>();
  for (const l of input.lines) {
    qtyInt(l.qtyMilli);
    merged.set(l.productId, (merged.get(l.productId) ?? 0) + l.qtyMilli);
  }
  const lines = [...merged].map(([productId, qtyMilli]) => ({ productId, qtyMilli }));
  for (const l of lines) qtyInt(l.qtyMilli);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "transfer.send", input.idempotencyKey,
      { fromBranchId: input.fromBranchId, toBranchId: input.toBranchId, lines,
        neededBy: neededBy?.toISOString() ?? null, note: input.note ?? null });
    if (dupId) return t.transfer.findUniqueOrThrow({ where: { id: dupId } });
    const branches = await t.branch.findMany({
      where: { id: { in: [input.fromBranchId, input.toBranchId] }, active: true } });
    if (branches.length !== 2) throw new Error("فرع التحويل مش موجود أو متوقف");
    const prods = await t.product.findMany({
      where: { id: { in: lines.map((l) => l.productId) }, active: true } });
    if (prods.length !== lines.length) throw new Error("في صنف مش موجود أو متوقف في الإرسال");
    for (const l of lines) {
      assertWholeUnits(prods.find((p) => p.id === l.productId)!.sellBy, l.qtyMilli);
      if (await availableQty(t, input.fromBranchId, l.productId) < l.qtyMilli)
        throw new Error("المخزون المتاح أقل من الإرسال — فيه محجوز لتوصيل/تورت");
    }
    const code = await nextCode(t, "تح", t.transfer);
    const now = new Date();
    const transfer = await t.transfer.create({
      data: { code, fromBranchId: input.fromBranchId, toBranchId: input.toBranchId,
        note: input.note ?? null, createdById: actor.id, neededBy,
        status: "IN_TRANSIT", sentAt: now, approvedById: actor.id, approvedAt: now },
    });
    for (const l of lines) {
      const line = await t.transferLine.create({ data: {
        transferId: transfer.id, productId: l.productId,
        qtyMilli: l.qtyMilli, requestedQtyMilli: l.qtyMilli } });
      const ded = await deductFefoAlloc(t, {
        branchId: input.fromBranchId, productId: l.productId, qtyMilli: l.qtyMilli,
        kind: "TRANSFER_OUT", refType: "Transfer", refId: transfer.id, actorId: actor.id });
      for (const a of ded.allocations)
        await t.transferLineAllocation.create({ data: {
          transferLineId: line.id, qtyMilli: a.qtyMilli, costPiasters: a.costPiasters,
          unitCostPiasters: a.unitCostPiasters, expiresAt: a.expiresAt } });
      const expiries = ded.allocations.map((a) => a.expiresAt).filter(Boolean) as Date[];
      await t.transferLine.update({ where: { id: line.id }, data: {
        unitCostPiasters: Math.round((ded.costPiasters * 1000) / l.qtyMilli),
        expiresAt: expiries.length
          ? new Date(Math.min(...expiries.map((d) => d.getTime()))) : null } });
    }
    await bindIdempotency(t, actor, "transfer.send", input.idempotencyKey, transfer.id);
    await writeAudit(t, { actorId: actor.id, action: "transfer.send",
      entity: "Transfer", entityId: transfer.id,
      summary: `${code} اتبعت ${lines.length} سطر واتحرّك` });
    return transfer;
  });
}

/* ================= طلب شراء حقيقي: ORDERED ثم استلام ================= */
async function refreshIngredientCost(t: Tx, ingredientId: string) {
  const stock = await t.inventoryBatch.findMany({
    where: { ingredientId, qtyMilli: { gt: 0 } },
    select: { qtyMilli: true, unitCostPiasters: true,
      totalCostPiasters: true, consumedCostPiasters: true } });
  const stockQty = stock.reduce((a, b) => a + b.qtyMilli, 0);
  const stockValue = stock.reduce((a, b) => a + (b.totalCostPiasters > 0
    ? Math.max(0, b.totalCostPiasters - b.consumedCostPiasters)
    : lineCostPiasters(b.qtyMilli, b.unitCostPiasters)), 0);
  if (stockQty > 0)
    await t.ingredient.update({ where: { id: ingredientId },
      data: { costPiastersPerUnit: Math.round((stockValue * 1000) / stockQty) } });
}

/** إنشاء طلب شراء ORDERED من نقص/إعادة طلب: لا مخزون ولا دين ولا قيد
 *  لحد الاستلام. السعر الافتراضي من الخامة في القاعدة، والمتفاوض عليه
 *  يتبعت صريح. الاستحقاق التقديري = الوصول المتوقع + أجل المورد. */
export async function createPurchaseOrder(client: PrismaClient, actor: Actor, input: {
  supplierId: string; branchId: string; idempotencyKey?: string;
  managerApproved?: boolean; managerId?: string;
  expectedAt?: Date | string; note?: string; source?: string;
  lines: { ingredientId: string; qtyMilli: number; unitCostPiasters?: number }[];
}) {
  guard(actor, "purchase.create");
  assertBranch(actor, input.branchId);
  const source = input.source ?? "MANUAL";
  if (!["MANUAL", "REORDER"].includes(source)) throw new Error("مصدر الطلب مش معروف");
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 100)
    throw new Error("طلب الشراء فاضي أو كبير زيادة");
  for (const l of input.lines) {
    qtyInt(l.qtyMilli);
    if (l.unitCostPiasters !== undefined) posInt(l.unitCostPiasters, "سعر مش سليم");
  }
  const expectedAt = input.expectedAt ? new Date(input.expectedAt) : null;
  if (expectedAt && (!Number.isFinite(expectedAt.getTime())
      || expectedAt.getTime() < Date.now() - 86400_000
      || expectedAt.getTime() > Date.now() + 365 * 86400_000))
    throw new Error("ميعاد الوصول المتوقع مش سليم");
  if (input.note && input.note.length > 300) throw new Error("ملحوظة الطلب طويلة زيادة");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const supplier = await t.supplier.findUnique({ where: { id: input.supplierId } });
    if (!supplier || !supplier.active) throw new Error("المورد مش موجود أو متوقف");
    await assertActiveBranch(t, input.branchId);
    const ings = await t.ingredient.findMany({
      where: { id: { in: [...new Set(input.lines.map((l) => l.ingredientId))] },
        active: true } });
    if (ings.length !== new Set(input.lines.map((l) => l.ingredientId)).size)
      throw new Error("في خامة مش موجودة أو متوقفة في الطلب");
    const resolved = input.lines.map((l) => {
      const ing = ings.find((i) => i.id === l.ingredientId)!;
      assertWholeUnits(ing.baseUnit, l.qtyMilli, ing.name);
      const unitCostPiasters = l.unitCostPiasters ?? ing.costPiastersPerUnit;
      posInt(unitCostPiasters, `سعر ${ing.name} مش مضبوط — دخّله صريح`);
      return { ingredientId: l.ingredientId, qtyMilli: l.qtyMilli, unitCostPiasters };
    });
    const total = resolved.reduce((a, l) =>
      a + lineCostPiasters(l.qtyMilli, l.unitCostPiasters), 0);
    if (total > MAX_MONEY_PIASTERS) throw new Error("إجمالي الطلب أكبر من حد العملية الواحدة");
    const dupId = await claimIdempotency(t, actor, "purchase.order", input.idempotencyKey,
      { supplierId: input.supplierId, branchId: input.branchId, source,
        expectedAt: expectedAt?.toISOString() ?? null, note: input.note ?? null,
        lines: [...resolved].sort((a, b) =>
          a.ingredientId.localeCompare(b.ingredientId) || a.qtyMilli - b.qtyMilli) });
    if (dupId) return t.purchase.findUniqueOrThrow({ where: { id: dupId } });
    await verifyApprover(t, actor, total, roleCap(actor.role, "purchaseTotalPiasters"),
      input.managerApproved, input.managerId, input.branchId);
    const code = await nextCode(t, "شراء", t.purchase);
    const now = new Date();
    const purchase = await t.purchase.create({
      data: { code, supplierId: input.supplierId, branchId: input.branchId,
        status: "ORDERED", source, totalPiasters: 0, orderedTotalPiasters: total,
        note: input.note ?? null, orderedAt: now, expectedAt,
        dueAt: new Date((expectedAt ?? now).getTime()
          + (supplier.paymentTermsDays ?? 0) * 86400_000),
        createdById: actor.id },
    });
    for (const l of resolved)
      await t.purchaseLine.create({ data: { purchaseId: purchase.id,
        ingredientId: l.ingredientId, qtyMilli: l.qtyMilli,
        unitCostPiasters: l.unitCostPiasters,
        lineTotalPiasters: lineCostPiasters(l.qtyMilli, l.unitCostPiasters) } });
    await bindIdempotency(t, actor, "purchase.order", input.idempotencyKey, purchase.id);
    await writeAudit(t, { actorId: actor.id, action: "purchase.order",
      entity: "Purchase", entityId: purchase.id,
      summary: `${code} طلب شراء ${total / 100} ج مستني الاستلام` });
    return purchase;
  });
}

/** استلام ضد طلب شراء (جزئي أو كلي): المخزون والقيد والمستحق على
 *  المستلم بس، تراكميًا من غير ازدواج — إعادة الاستلام بنفس المفتاح
 *  مكررة آمنة، واستلام فوق المطلوب بيترفض. */
export async function receivePurchaseOrder(client: PrismaClient, actor: Actor, input: {
  purchaseId: string; idempotencyKey?: string;
  lines?: { lineId: string; receivedQtyMilli: number; expiresAt?: Date | string }[];
}) {
  guard(actor, "purchase.create");
  if (input.lines && (!input.lines.length || input.lines.length > 100))
    throw new Error("سطور الاستلام فاضية أو كبيرة زيادة");
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const dupId = await claimIdempotency(t, actor, "purchase.receive", input.idempotencyKey,
      { purchaseId: input.purchaseId,
        lines: input.lines ? [...input.lines].map((l) => ({
          lineId: l.lineId, receivedQtyMilli: l.receivedQtyMilli,
          expiresAt: l.expiresAt ? new Date(l.expiresAt).toISOString() : null }))
          .sort((a, b) => a.lineId.localeCompare(b.lineId)) : null });
    if (dupId) return t.purchase.findUniqueOrThrow({ where: { id: dupId } });
    const purchase = await t.purchase.findUnique({
      where: { id: input.purchaseId },
      include: { lines: true, supplier: true } });
    if (!purchase) throw new Error("طلب الشراء مش موجود");
    if (!["ORDERED", "PARTIALLY_RECEIVED"].includes(purchase.status))
      throw new Error("الطلب ده مش مستني استلام");
    if (!purchase.branchId) throw new Error("فرع الطلب مش معروف");
    assertBranch(actor, purchase.branchId);
    await assertActiveBranch(t, purchase.branchId);
    const plan = (input.lines ?? purchase.lines
      .filter((l) => l.receivedQtyMilli < l.qtyMilli)
      .map((l) => ({ lineId: l.id,
        receivedQtyMilli: l.qtyMilli - l.receivedQtyMilli,
        expiresAt: l.expiresAt ?? undefined })))
      .map((x) => {
        const line = purchase.lines.find((l) => l.id === x.lineId);
        if (!line) throw new Error("سطر استلام مش من الطلب ده");
        if (!Number.isInteger(x.receivedQtyMilli) || x.receivedQtyMilli <= 0
            || x.receivedQtyMilli > line.qtyMilli - line.receivedQtyMilli)
          throw new Error("كمية الاستلام أكبر من الباقي في الطلب");
        const expiresAt = x.expiresAt ? new Date(x.expiresAt) : line.expiresAt;
        if (expiresAt && (!Number.isFinite(expiresAt.getTime())
            || expiresAt.getTime() <= Date.now()
            || expiresAt.getTime() > Date.now() + 5 * 365 * 86400_000))
          throw new Error("صلاحية الخامة لازم تكون في المستقبل");
        return { line, qty: x.receivedQtyMilli, expiresAt };
      });
    if (!plan.length) throw new Error("مفيش حاجة تتستلم");
    if (new Set(plan.map((x) => x.line.id)).size !== plan.length)
      throw new Error("سطر استلام مكرر");
    const ings = await t.ingredient.findMany({
      where: { id: { in: plan.map((x) => x.line.ingredientId) } },
      select: { id: true, baseUnit: true, name: true, active: true } });
    let receivedValue = 0;
    for (const { line, qty, expiresAt } of plan) {
      const ing = ings.find((i) => i.id === line.ingredientId);
      if (!ing || !ing.active) throw new Error("في خامة متوقفة في الاستلام");
      assertWholeUnits(ing.baseUnit, qty, ing.name);
      // قيمة تراكمية: مجموع الأجزاء = قيمة السطر بالقرش عند الاكتمال
      const cumValue = (q: number) => q >= line.qtyMilli ? line.lineTotalPiasters
        : Math.round((line.lineTotalPiasters * q) / line.qtyMilli);
      const value = cumValue(line.receivedQtyMilli + qty)
        - cumValue(line.receivedQtyMilli);
      receivedValue += value;
      await t.purchaseLine.update({ where: { id: line.id }, data: {
        receivedQtyMilli: { increment: qty },
        ...(expiresAt ? { expiresAt } : {}) } });
      const inv = await t.inventoryBatch.create({ data: {
        branchId: purchase.branchId, ingredientId: line.ingredientId, qtyMilli: qty,
        unitCostPiasters: line.unitCostPiasters, totalCostPiasters: value, expiresAt } });
      await t.stockMovement.create({ data: {
        branchId: purchase.branchId, inventoryBatchId: inv.id,
        ingredientId: line.ingredientId, kind: "PURCHASE_IN", qtyMilli: qty,
        costPiasters: value, refType: "Purchase", refId: purchase.id,
        actorId: actor.id } });
      await refreshIngredientCost(t, line.ingredientId);
    }
    const freshLines = await t.purchaseLine.findMany({
      where: { purchaseId: purchase.id } });
    const complete = freshLines.every((l) => l.receivedQtyMilli >= l.qtyMilli);
    const now = new Date();
    const updated = await t.purchase.update({ where: { id: purchase.id }, data: {
      status: complete ? "RECEIVED" : "PARTIALLY_RECEIVED",
      totalPiasters: { increment: receivedValue },
      receivedAt: now, receivedById: actor.id,
      dueAt: new Date(now.getTime()
        + (purchase.supplier.paymentTermsDays ?? 0) * 86400_000) } });
    if (receivedValue > 0)
      await postJournal(t, actor.id, purchase.id, purchaseJournal(receivedValue));
    await bindIdempotency(t, actor, "purchase.receive", input.idempotencyKey, purchase.id);
    await writeAudit(t, { actorId: actor.id, action: "purchase.receive",
      entity: "Purchase", entityId: purchase.id,
      summary: `${purchase.code} اتستلم ${receivedValue / 100} ج${complete ? " واكتمل" : " جزئيًا"}` });
    return updated;
  });
}

/* ================= اعتماد قرار بكرة ================= */
export const DECISION_SCENARIO_IDS = ["balanced", "margin", "service-cash", "owner"] as const;

const cairoDateKeyOf = (d: Date) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
}).format(d);
const tomorrowCairoKey = () => cairoDateKeyOf(new Date(Date.now() + 86400_000));

/** اعتماد سيناريو قرار بكرة: الأرقام من حساب خادمي (ops من loadSnapshot
 *  في الأكشن — العميل بيبعت اسم السيناريو بس) وبتتتحقق هنا ضد القاعدة
 *  (أصناف/وصفات/خامات/فروع حية، مجاميع بتتحسب من السطور مش من DTO).
 *  بينشئ في معاملة واحدة: خطة محفوظة + مهام إنتاج (سطور) + تحويلات
 *  فروع مجمعة PENDING بميعاد احتياج + طلب/طلبات شراء ORDERED بنقص
 *  الخامات الصافي بعد المطلوب أصلًا. نفس اليوم/السيناريو = مكررة آمنة،
 *  وسيناريو تاني في نفس اليوم بيترفض صراحة بدل مهام مزدوجة. */
export async function approveDecisionPlan(client: PrismaClient, actor: Actor, input: {
  scenario: string; ops: OpsDTO;
  /** مدخلات القرار الخام من نفس حساب الاعتماد (buildDecisionInputs في
   *  queries) — خادمية فقط: بتتحفظ inputsJson لإعادة إنتاج التخصيص،
   *  وما بتطلعش في DTO ولا RAG. من غيرها الاعتماد مرفوض. */
  decisionInputs?: { items: DecisionItemInput[];
    ingredients: DecisionIngredientInput[];
    constraints?: DecisionConstraints;
    resources?: DecisionResourceInput[];
    ownerWeights?: DecisionWeights | null;
    branchNeeds?: { productId: string;
      needs: { branchId: string; needQtyMilli: number }[] }[] };
  overrideReason?: string; // تجاوز قبل الاعتماد — سبب وفاعل بيتسجلوا
  supplierId?: string;
  expectedAt?: Date | string; idempotencyKey?: string;
  managerApproved?: boolean; managerId?: string;
  planDate?: string; // داخلي/اختبار — الأكشن ما بيمررهاش من العميل
}) {
  if (!["OWNER", "ADMIN", "FACTORY"].includes(actor.role))
    throw new Error("اعتماد خطة بكرة للمالك/المدير/المصنع بس");
  if (!(DECISION_SCENARIO_IDS as readonly string[]).includes(input.scenario))
    throw new Error("سيناريو مش معروف");
  const planDate = input.planDate ?? tomorrowCairoKey();
  if (!isRealDateKey(planDate)) throw new Error("تاريخ الخطة مش سليم");
  const decision = input.ops?.decision;
  if (!decision) throw new Error("القرار مش محسوب لنطاقك — المدير المربوط بفرع ما يعتمدش خطة عامة");
  const sc = decision.scenarios.find((x) => x.id === input.scenario);
  if (!sc || !Array.isArray(sc.items) || !sc.items.length || sc.items.length > 200)
    throw new Error("سيناريو القرار فاضي أو مش موجود");
  const intOk = (n: unknown, max = 100000) =>
    Number.isInteger(n) && (n as number) >= 0 && (n as number) <= max;
  const seenProducts = new Set<string>();
  for (const it of sc.items) {
    if (!it.productId || seenProducts.has(it.productId)) throw new Error("سطور قرار مكررة");
    seenProducts.add(it.productId);
    if (!intOk(it.desiredBatches, 500) || !intOk(it.committedBatches, 500)
        || !intOk(it.allocatedBatches, 500)
        || it.allocatedBatches > Math.max(it.desiredBatches, it.committedBatches))
      throw new Error("تشغيلات القرار مش سليمة");
    if (!intOk(it.expectedShortageQtyMilli, MAX_QTY_MILLI)
        || !intOk(it.expectedLeftoverQtyMilli, MAX_QTY_MILLI))
      throw new Error("أرقام القرار مش سليمة");
  }
  const shortfalls = (sc.ingredients ?? []).filter(
    (g) => (g.allocatedShortfallQtyMilli ?? g.purchaseShortfallQtyMilli) > 0);
  for (const g of shortfalls)
    if (!g.ingredientId || !intOk(g.allocatedShortfallQtyMilli ?? g.purchaseShortfallQtyMilli, MAX_QTY_MILLI)
        || !intOk(g.stockQtyMilli, MAX_QTY_MILLI) || !intOk(g.usedQtyMilli, MAX_QTY_MILLI))
      throw new Error("نقص خامات القرار مش سليم");
  const cashOut = sc.totals?.cashOutPiasters;
  if (!intOk(cashOut, MAX_MONEY_PIASTERS)) throw new Error("نقد الخطة مش سليم");
  const revenue = sc.totals.expectedRevenuePiasters;
  const profit = sc.totals.expectedProfitPiasters;
  if ((revenue !== null && !Number.isInteger(revenue))
      || (profit !== null && !Number.isInteger(profit)))
    throw new Error("أرقام الخطة مش سليمة");
  // إعادة إنتاج قبل الحفظ: المدخلات المحفوظة لازم تطلّع نفس التخصيص
  // المعتمد بالحرف — مدخلات من حساب تاني أو ملعوب فيها تترفض هنا،
  // مش تتكتشف بعدين لما حد يعيد التشغيل ويلاقي خطة تانية.
  if (!input.decisionInputs?.items?.length
      || !Array.isArray(input.decisionInputs.ingredients))
    throw new Error("مدخلات القرار مش موجودة — الاعتماد من حساب خادمي كامل بس");
  const weights = input.scenario === "owner"
    ? input.decisionInputs.ownerWeights ?? undefined
    : DECISION_SCENARIOS.find((x) => x.id === input.scenario)?.weights;
  if (!weights) throw new Error("أوزان المالك مش مضبوطة — سيناريو المالك مش متاح");
  const fullInputs: DecisionInput = { items: input.decisionInputs.items,
    ingredients: input.decisionInputs.ingredients,
    constraints: input.decisionInputs.constraints,
    resources: input.decisionInputs.resources, weights };
  const inputsJson = JSON.stringify(fullInputs);
  if (inputsJson.length > 200_000)
    throw new Error("مدخلات القرار أكبر من حد الحفظ");
  const replay = decideTomorrow(JSON.parse(inputsJson) as DecisionInput);
  // replay بيتحقق كل المخرجات مش allocated بس: مرغوب/ملتزم/قص/نقص/
  // فائض/خامات/موارد/مجاميع/قيود/تعارضات/أعلام طاقة وسيولة
  const replayItem = new Map(replay.items.map((r) => [r.id, r]));
  const itemsMismatch = replay.items.length !== sc.items.length
    || sc.items.some((it) => { const r = replayItem.get(it.productId);
      return !r || r.desiredBatches !== it.desiredBatches
        || r.committedBatches !== it.committedBatches
        || r.allocatedBatches !== it.allocatedBatches
        || r.expectedShortageQtyMilli !== it.expectedShortageQtyMilli
        || r.expectedLeftoverQtyMilli !== it.expectedLeftoverQtyMilli
        || (r.cutReason?.kind ?? null) !== (it.cutReason?.kind ?? null)
        || (r.cutReason?.ingredientName ?? null) !== (it.cutReason?.ingredientName ?? null)
        || (r.cutReason?.resourceName ?? null) !== ((it.cutReason as { resourceName?: string } | null)?.resourceName ?? null); });
  const replayIng = new Map(replay.ingredients.map((g) => [g.id, g]));
  const ingMismatch = (sc.ingredients ?? []).some((g) => {
    const r = replayIng.get(g.ingredientId);
    return !r || r.stockQtyMilli !== g.stockQtyMilli
      || r.usedQtyMilli !== g.usedQtyMilli
      || r.allocatedShortfallQtyMilli !== (g.allocatedShortfallQtyMilli ?? r.allocatedShortfallQtyMilli)
      || r.purchaseShortfallQtyMilli !== g.purchaseShortfallQtyMilli; });
  const resMismatch = JSON.stringify(replay.resources.map((r) =>
      [r.id, r.usedMilli, r.capacityMilliPerDay]))
    !== JSON.stringify(((sc as { resources?: typeof replay.resources }).resources ?? [])
      .map((r) => [r.id, r.usedMilli, r.capacityMilliPerDay]));
  const totalsMismatch = replay.totals.allocatedBatches !== sc.totals.allocatedBatches
    || replay.totals.desiredBatches !== sc.totals.desiredBatches
    || replay.totals.committedBatches !== sc.totals.committedBatches
    || replay.totals.cashOutPiasters !== sc.totals.cashOutPiasters
    || (actor.role !== "FACTORY"
      && (replay.totals.expectedRevenuePiasters !== sc.totals.expectedRevenuePiasters
        || replay.totals.expectedProfitPiasters !== sc.totals.expectedProfitPiasters));
  const bindKey = (b: { kind: string; ingredientName?: string; resourceName?: string }) =>
    `${b.kind}:${b.ingredientName ?? b.resourceName ?? ""}`;
  const bindMismatch = JSON.stringify(replay.bindingConstraints.map(bindKey).sort())
      !== JSON.stringify((sc.bindingConstraints ?? []).map(bindKey).sort())
    || JSON.stringify(replay.conflicts.map(bindKey).sort())
      !== JSON.stringify((sc.conflicts ?? []).map(bindKey).sort())
    || replay.capacitySet !== !!decision.capacitySet
    || replay.cashLimitSet !== !!decision.cashLimitSet;
  if (itemsMismatch || ingMismatch || resMismatch || totalsMismatch || bindMismatch)
    throw new Error("مدخلات القرار مش من نفس حساب الخطة — حدّث الخطة واعتمد تاني");

  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const existing = await t.decisionPlan.findFirst({
      where: { planDate, status: "APPROVED" },
      include: { lines: true, shortfalls: true, transfers: true, purchases: true } });
    if (existing) {
      if (existing.scenario !== input.scenario)
        throw new Error(`في خطة معتمدة أصلًا ليوم ${planDate} بسيناريو ${existing.scenario} — ما ينفعش خطة تانية فوقها`);
      return { plan: existing, lines: existing.lines, transfers: existing.transfers,
        purchases: existing.purchases, duplicate: true,
        purchaseSkippedReason: existing.purchaseSkippedReason };
    }
    const dupId = await claimIdempotency(t, actor, "decision.approve",
      input.idempotencyKey, { planDate, scenario: input.scenario });
    if (dupId) {
      const plan = await t.decisionPlan.findUniqueOrThrow({ where: { id: dupId },
        include: { lines: true, transfers: true, purchases: true } });
      return { plan, lines: plan.lines, transfers: plan.transfers,
        purchases: plan.purchases, duplicate: true,
        purchaseSkippedReason: plan.purchaseSkippedReason };
    }
    const factory = actor.role === "FACTORY" && actor.branchId
      ? await t.branch.findUnique({ where: { id: actor.branchId } })
      : await t.branch.findFirst({
          where: { kind: "FACTORY", active: true }, orderBy: { createdAt: "asc" } });
    if (!factory || !factory.active || factory.kind !== "FACTORY")
      throw new Error("مفيش فرع مصنع نشط لخطة الإنتاج");
    const products = await t.product.findMany({
      where: { id: { in: sc.items.map((i) => i.productId) }, active: true } });
    if (products.length !== sc.items.length)
      throw new Error("في صنف في القرار مش موجود أو متوقف — حدّث الخطة");
    const recipes = await t.recipe.findMany({
      where: { productId: { in: sc.items.map((i) => i.productId) }, active: true } });
    const recipeOf = new Map(recipes.map((r) => [r.productId, r]));
    for (const it of sc.items)
      if (it.allocatedBatches > 0 && !recipeOf.has(it.productId))
        throw new Error("صنف مخصص في الخطة من غير وصفة نشطة — حدّث الخطة");

    /* طلبات الشراء بتتجهز الأول عشان موافقة المدير على الإجمالي كله */
    const ingRows = shortfalls.length ? await t.ingredient.findMany({
      where: { id: { in: shortfalls.map((g) => g.ingredientId) }, active: true } }) : [];
    if (ingRows.length !== shortfalls.length)
      throw new Error("في خامة نقص مش موجودة أو متوقفة — حدّث الخطة");
    const onOrder = shortfalls.length ? await t.purchaseLine.findMany({
      where: { ingredientId: { in: shortfalls.map((g) => g.ingredientId) },
        purchase: { status: { in: ["ORDERED", "PARTIALLY_RECEIVED"] } } },
      select: { ingredientId: true, qtyMilli: true, receivedQtyMilli: true } }) : [];
    const onOrderOf = (id: string) => onOrder
      .filter((l) => l.ingredientId === id)
      .reduce((a, l) => a + Math.max(0, l.qtyMilli - l.receivedQtyMilli), 0);
    interface PoLine { ingredientId: string; qtyMilli: number; unitCostPiasters: number }
    const poBySupplier = new Map<string, PoLine[]>();
    const orderedOf = new Map<string, number>();
    const skipReasonOf = new Map<string, string>();
    const skipped: string[] = [];
    const skip = (id: string, name: string, reason: string) => {
      skipped.push(`${name}: ${reason}`); skipReasonOf.set(id, reason);
      orderedOf.set(id, 0); };
    for (const g of shortfalls) {
      const ing = ingRows.find((i) => i.id === g.ingredientId)!;
      let net = Math.max(0, (g.allocatedShortfallQtyMilli ?? g.purchaseShortfallQtyMilli)
        - onOrderOf(g.ingredientId));
      if (["PIECE", "BOX"].includes(ing.baseUnit)) net = Math.ceil(net / 1000) * 1000;
      if (net <= 0) { orderedOf.set(g.ingredientId, 0); continue; }
      if (ing.costPiastersPerUnit <= 0) { skip(g.ingredientId, ing.name, "سعرها مش مضبوط"); continue; }
      let supplierId = input.supplierId;
      if (!supplierId) {
        const last = await t.purchaseLine.findFirst({
          where: { ingredientId: g.ingredientId,
            purchase: { status: { in: ["RECEIVED", "RETURNED", "PARTIALLY_RECEIVED"] } } },
          orderBy: { purchase: { createdAt: "desc" } },
          include: { purchase: { select: { supplierId: true } } } });
        supplierId = last?.purchase.supplierId;
      }
      if (!supplierId) { skip(g.ingredientId, ing.name, "مفيش مورد معروف لها"); continue; }
      const supplierRow = await t.supplier.findUnique({ where: { id: supplierId } });
      if (!supplierRow || !supplierRow.active) {
        skip(g.ingredientId, ing.name, "المورد غير نشط"); continue;
      }
      orderedOf.set(g.ingredientId, net);
      const arr = poBySupplier.get(supplierId) ?? [];
      arr.push({ ingredientId: g.ingredientId, qtyMilli: net,
        unitCostPiasters: ing.costPiastersPerUnit });
      poBySupplier.set(supplierId, arr);
    }
    // مورد مختار غير نشط: سبب تخطي صريح لكل نقص وordered=0 — مش رفض
    // الخطة كلها ومش تخطي صامت
    const poTotal = [...poBySupplier.values()].flat()
      .reduce((a, l) => a + lineCostPiasters(l.qtyMilli, l.unitCostPiasters), 0);
    // شراء النقص للمخصص جوه نقد الخطة أصلًا (تكلفة خاماته) — الالتزام
    // الأكبر من الاتنين، مش مجموعهم بازدواج
    await verifyApprover(t, actor, Math.max(cashOut, poTotal),
      roleCap(actor.role, "purchaseTotalPiasters"),
      input.managerApproved, input.managerId, factory.id);

    const code = await nextCode(t, "خطة", t.decisionPlan);
    const plan = await t.decisionPlan.create({ data: {
      code, planDate, scenario: input.scenario, branchId: factory.id,
      approvedById: actor.id,
      desiredBatches: sc.items.reduce((a, i) => a + i.desiredBatches, 0),
      committedBatches: sc.items.reduce((a, i) => a + i.committedBatches, 0),
      allocatedBatches: sc.items.reduce((a, i) => a + i.allocatedBatches, 0),
      expectedRevenuePiasters: actor.role === "FACTORY" ? null : revenue,
      expectedProfitPiasters: actor.role === "FACTORY" ? null : profit,
      cashOutPiasters: cashOut,
      capacitySet: !!decision.capacitySet, cashLimitSet: !!decision.cashLimitSet,
      bindingJson: JSON.stringify(sc.bindingConstraints ?? []).slice(0, 4000),
      conflictsJson: JSON.stringify(sc.conflicts ?? []).slice(0, 4000),
      // بصمة مدخلات+مخرجات: تغيير أي مدخل أو مخرج يغيّر البصمة
      sourceHash: payloadHashOf({ planDate, scenario: input.scenario,
        inputs: fullInputs,
        outputs: { items: sc.items, ingredients: sc.ingredients,
          totals: sc.totals, bindingConstraints: sc.bindingConstraints ?? [],
          conflicts: sc.conflicts ?? [] } }),
      inputsJson,
      weightsJson: JSON.stringify(weights),
      purchaseSkippedReason: skipped.length ? skipped.join(" · ").slice(0, 500) : null,
    } });
    const lines = [];
    for (const it of sc.items) {
      lines.push(await t.decisionPlanLine.create({ data: {
        planId: plan.id, productId: it.productId,
        recipeId: recipeOf.get(it.productId)?.id ?? null, branchId: factory.id,
        desiredBatches: it.desiredBatches, committedBatches: it.committedBatches,
        allocatedBatches: it.allocatedBatches,
        cutReasonKind: it.cutReason?.kind ?? null,
        cutReasonIngredientName: it.cutReason?.ingredientName ?? null,
        expectedShortageQtyMilli: it.expectedShortageQtyMilli,
        expectedLeftoverQtyMilli: it.expectedLeftoverQtyMilli,
        status: it.allocatedBatches > 0 ? "PLANNED" : "SKIPPED" } }));
    }
    for (const g of shortfalls) {
      const ing = ingRows.find((i) => i.id === g.ingredientId)!;
      await t.decisionPlanShortfall.create({ data: {
        planId: plan.id, ingredientId: g.ingredientId,
        stockQtyMilli: g.stockQtyMilli, usedQtyMilli: g.usedQtyMilli,
        shortfallQtyMilli: g.allocatedShortfallQtyMilli ?? g.purchaseShortfallQtyMilli,
        orderedQtyMilli: orderedOf.get(g.ingredientId) ?? 0,
        skipReason: skipReasonOf.get(g.ingredientId) ?? null,
        unitCostPiasters: ing.costPiastersPerUnit } });
    }

    /* تحويلات فروع مجمعة: احتياج كل فرع من نفس حساب queries، بسقف
       اللي هيبقى موجود فعلًا (مخزون مصنع صالح + إنتاج مخصص صافي
       − معلّق صادر) وبتوزيع نسبي على الاحتياج. PENDING لحد ما
       الإنتاج يخلص ويتعتمد الإرسال. */
    const shops = await t.branch.findMany({
      where: { kind: "SHOP", active: true }, select: { id: true } });
    const shopIds = new Set(shops.map((b) => b.id));
    // احتياج فروع كل الأصناف من الحزمة الخادمية — مش forecast العرض
    // المقصوص لأول ١٢
    const branchNeedsOf = new Map((input.decisionInputs?.branchNeeds ?? [])
      .map((f) => [f.productId, f.needs]));
    const forecastOf = new Map((input.ops.forecast ?? [])
      .map((f) => [f.productId, f]));
    const factoryStock = await t.inventoryBatch.groupBy({
      by: ["productId"],
      where: { branchId: factory.id, productId: { in: sc.items.map((i) => i.productId) },
        qtyMilli: { gt: 0 },
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      _sum: { qtyMilli: true } });
    const pendingOut = await t.transferLine.groupBy({
      by: ["productId"],
      where: { productId: { in: sc.items.map((i) => i.productId) },
        transfer: { fromBranchId: factory.id, status: "PENDING" } },
      _sum: { qtyMilli: true } });
    const neededBy = cairoWallTime(planDate, 6); // DST قاهرة صحيح
    const linesByShop = new Map<string, { productId: string; qtyMilli: number }[]>();
    for (const it of sc.items) {
      const needs = (branchNeedsOf.get(it.productId)
          ?? forecastOf.get(it.productId)?.branchNeed ?? [])
        .filter((b) => shopIds.has(b.branchId) && b.needQtyMilli > 0);
      const totalNeed = needs.reduce((a, b) => a + b.needQtyMilli, 0);
      if (!totalNeed) continue;
      const recipe = recipeOf.get(it.productId);
      const netYield = recipe
        ? recipe.yieldQtyMilli * (1 - recipe.expectedWasteBps / 10000) : 0;
      const available = Math.max(0,
        (factoryStock.find((x) => x.productId === it.productId)?._sum.qtyMilli ?? 0)
        + Math.floor(it.allocatedBatches * netYield)
        - (pendingOut.find((x) => x.productId === it.productId)?._sum.qtyMilli ?? 0));
      const cap = Math.min(totalNeed, available);
      if (cap <= 0) continue;
      const product = products.find((p) => p.id === it.productId)!;
      for (const b of needs) {
        let qty = Math.floor((cap * b.needQtyMilli) / totalNeed);
        if (["PIECE", "BOX"].includes(product.sellBy))
          qty = Math.floor(qty / 1000) * 1000;
        if (qty < 100) continue;
        const arr = linesByShop.get(b.branchId) ?? [];
        arr.push({ productId: it.productId, qtyMilli: qty });
        linesByShop.set(b.branchId, arr);
      }
    }
    const transfers = [];
    for (const [shopId, tLines] of [...linesByShop.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))) {
      const tCode = await nextCode(t, "تح", t.transfer);
      const transfer = await t.transfer.create({ data: {
        code: tCode, fromBranchId: factory.id, toBranchId: shopId,
        status: "PENDING", source: "DECISION_PLAN", decisionPlanId: plan.id,
        neededBy, createdById: actor.id,
        note: `من خطة ${code} ليوم ${planDate}` } });
      for (const l of tLines)
        await t.transferLine.create({ data: { transferId: transfer.id,
          productId: l.productId, qtyMilli: l.qtyMilli,
          requestedQtyMilli: l.qtyMilli } });
      transfers.push(transfer);
    }

    const purchases = [];
    const expectedAt = input.expectedAt ? new Date(input.expectedAt) : null;
    for (const [supplierId, poLines] of [...poBySupplier.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))) {
      const supplier = await t.supplier.findUnique({ where: { id: supplierId } });
      if (!supplier || !supplier.active)
        throw new Error("مورد بقى غير نشط أثناء الاعتماد — حدّث الخطة");
      const total = poLines.reduce((a, l) =>
        a + lineCostPiasters(l.qtyMilli, l.unitCostPiasters), 0);
      const pCode = await nextCode(t, "شراء", t.purchase);
      const now = new Date();
      const purchase = await t.purchase.create({ data: {
        code: pCode, supplierId, branchId: factory.id, status: "ORDERED",
        source: "DECISION_PLAN", decisionPlanId: plan.id,
        totalPiasters: 0, orderedTotalPiasters: total,
        note: `نقص خامات خطة ${code} ليوم ${planDate}`,
        orderedAt: now, expectedAt,
        dueAt: new Date((expectedAt ?? now).getTime()
          + (supplier.paymentTermsDays ?? 0) * 86400_000),
        createdById: actor.id } });
      for (const l of poLines)
        await t.purchaseLine.create({ data: { purchaseId: purchase.id,
          ingredientId: l.ingredientId, qtyMilli: l.qtyMilli,
          unitCostPiasters: l.unitCostPiasters,
          lineTotalPiasters: lineCostPiasters(l.qtyMilli, l.unitCostPiasters) } });
      purchases.push(purchase);
    }

    if (input.overrideReason?.trim())
      await t.planOverride.create({ data: { planId: plan.id, planDate,
        scenario: input.scenario, field: "scenario",
        toValue: input.scenario,
        reason: input.overrideReason.trim().slice(0, 300),
        stage: "BEFORE_APPROVAL", actorId: actor.id } });
    await bindIdempotency(t, actor, "decision.approve", input.idempotencyKey, plan.id);
    await writeAudit(t, { actorId: actor.id, action: "decision.approve",
      entity: "DecisionPlan", entityId: plan.id,
      summary: `${code} خطة ${planDate} (${input.scenario}) اتعتمدت: ${plan.allocatedBatches} تشغيلة، ${transfers.length} تحويل، ${purchases.length} طلب شراء${skipped.length ? ` — نقص ما اتطلبش: ${skipped.join("، ")}` : ""}` });
    return { plan, lines, transfers, purchases, duplicate: false,
      purchaseSkippedReason: plan.purchaseSkippedReason };
  });
}

/** تنفيذ مهمة إنتاج من خطة معتمدة — نفس طريق الإنتاج العادي
 *  (خامات FEFO/قيود/تدقيق) وبيقفل سطر الخطة ذرّيًا. */
export async function executeDecisionPlanLine(client: PrismaClient, actor: Actor, input: {
  planLineId: string; actualQtyMilli: number; wasteReason?: string;
  idempotencyKey?: string; managerApproved?: boolean; managerId?: string;
  batches?: number; overrideReason?: string;
}) {
  const line = await client.decisionPlanLine.findUnique({
    where: { id: input.planLineId } });
  if (!line) throw new Error("مهمة الخطة مش موجودة");
  if (!line.recipeId) throw new Error("مهمة الخطة من غير وصفة");
  const remaining = line.allocatedBatches - line.executedBatches;
  if (remaining <= 0 || line.status === "DONE" || line.status === "SKIPPED")
    throw new Error("المهمة مش مستنية تنفيذ — اتنفذت كلها أو اتخطت");
  const total = input.batches ?? remaining;
  if (!Number.isInteger(total) || total < 1 || total > remaining)
    throw new Error("تشغيلات التنفيذ مش سليمة");
  if (total !== remaining && !input.overrideReason?.trim())
    throw new Error("تنفيذ مختلف عن المخصص محتاج سبب تجاوز");
  // سقف تشغيلات موحد: مهمة أكبر من السقف تتقسم دفعات، والناتج الفعلي
  // بيتوزع نسبيًا والباقي في آخر دفعة
  const chunks = splitBatchChunks(total);
  if (!Number.isInteger(input.actualQtyMilli) || input.actualQtyMilli < chunks.length)
    throw new Error("الناتج الفعلي أصغر من عدد دفعات التنفيذ — قلّل التشغيلات");
  let leftActual = input.actualQtyMilli;
  let last = null as Awaited<ReturnType<typeof createProductionBatch>> | null;
  for (const [i, chunk] of chunks.entries()) {
    const actual = i === chunks.length - 1 ? leftActual
      : Math.min(leftActual - (chunks.length - i - 1),
          Math.max(1, Math.round(input.actualQtyMilli * chunk / total)));
    leftActual -= actual;
    last = await createProductionBatch(client, actor, {
      recipeId: line.recipeId, branchId: line.branchId,
      batchCount: chunk, actualQtyMilli: actual,
      wasteReason: input.wasteReason,
      idempotencyKey: input.idempotencyKey
        ? `${input.idempotencyKey}:${i}` : undefined,
      managerApproved: input.managerApproved, managerId: input.managerId,
      decisionPlanLineId: line.id,
      overrideReason: i === 0 ? input.overrideReason : undefined });
  }
  return last!;
}

/** مهام إنتاج الخطة المعتمدة ليوم (النهاردة افتراضيًا) لشاشة الإنتاج. */
export async function decisionPlanTasks(client: PrismaClient, actor: Actor,
  planDate?: string) {
  if (!["OWNER", "ADMIN", "FACTORY"].includes(actor.role))
    throw new Error("مهام الخطة للمالك/المدير/المصنع بس");
  const date = planDate ?? cairoDateKeyOf(new Date());
  if (!isRealDateKey(date)) throw new Error("تاريخ مش سليم");
  const plan = await client.decisionPlan.findFirst({
    where: { planDate: date, status: "APPROVED" },
    include: { lines: { include: { product: { select: { name: true, sellBy: true } },
      recipe: { select: { batchLabel: true, yieldQtyMilli: true } } },
      orderBy: { createdAt: "asc" } } } });
  if (!plan) return plan;
  if (actor.role === "ADMIN" && actor.branchId && plan.branchId !== actor.branchId)
    throw new Error("خطة فرع تاني مش في نطاقك");
  // تنقية صريحة: inputsJson وأوزان وربح/إيراد ما يطلعوش للمصنع أبدًا
  const { inputsJson: _inputs, weightsJson: _w, ...rest } = plan;
  return actor.role === "FACTORY"
    ? { ...rest, expectedRevenuePiasters: null, expectedProfitPiasters: null }
    : rest;
}

/** انحراف الخطة عن المنفذ فعليًا: لكل صنف مرغوب/مخصص مقابل تشغيلات
 *  DONE في يوم الخطة (مرتبطة بالمهمة أو إنتاج حر في نفس اليوم)،
 *  ونسبة تنفيذ إجمالية. */
export async function decisionPlanDeviation(client: PrismaClient, actor: Actor,
  planId: string) {
  if (!["OWNER", "ADMIN", "FACTORY"].includes(actor.role))
    throw new Error("انحراف الخطة للمالك/المدير/المصنع بس");
  const plan = await client.decisionPlan.findUnique({
    where: { id: planId },
    include: { lines: { include: {
      product: { select: { name: true, sellBy: true } },
      executedBatchesList: { select: { id: true, batchCount: true,
        actualQtyMilli: true, wasteQtyMilli: true } } },
      orderBy: { createdAt: "asc" } } } });
  if (!plan) throw new Error("الخطة مش موجودة");
  const dayStart = cairoWallTime(plan.planDate, 0);
  const next = new Date(dayStart.getTime() + 36 * 3600_000);
  const dayEnd = cairoWallTime(cairoDateKeyOf(next), 0); // يوم قاهرة DST
  const runs = await client.productionBatch.groupBy({
    by: ["productId"],
    where: { status: "DONE", branchId: plan.branchId ?? undefined,
      productId: { in: plan.lines.map((l) => l.productId) },
      OR: [{ decisionPlanLineId: { in: plan.lines.map((l) => l.id) } },
        { createdAt: { gte: dayStart, lt: dayEnd } }] },
    _sum: { batchCount: true, actualQtyMilli: true, wasteQtyMilli: true } });
  const items = plan.lines.map((l) => {
    const run = runs.find((r) => r.productId === l.productId);
    const executedBatches = run?._sum.batchCount ?? 0;
    return {
      planLineId: l.id, productId: l.productId, productName: l.product.name,
      sellBy: l.product.sellBy, status: l.status,
      desiredBatches: l.desiredBatches, committedBatches: l.committedBatches,
      allocatedBatches: l.allocatedBatches, executedBatches,
      batchDeviation: executedBatches - l.allocatedBatches,
      actualQtyMilli: run?._sum.actualQtyMilli ?? 0,
      wasteQtyMilli: run?._sum.wasteQtyMilli ?? 0,
      cutReasonKind: l.cutReasonKind,
      cutReasonIngredientName: l.cutReasonIngredientName,
      linkedExecution: l.executedBatchesList.length > 0,
    };
  });
  const allocated = items.reduce((a, i) => a + i.allocatedBatches, 0);
  const executed = items.reduce((a, i) => a + i.executedBatches, 0);
  return {
    planId: plan.id, code: plan.code, planDate: plan.planDate,
    scenario: plan.scenario, status: plan.status,
    approvedById: plan.approvedById, approvedAt: plan.approvedAt,
    items,
    totals: { allocatedBatches: allocated, executedBatches: executed,
      batchDeviation: executed - allocated,
      executionPct: allocated > 0
        ? Math.round((executed / allocated) * 1000) / 10 : null },
  };
}

/* ================= نسخة ١٠٠: نفاد/موارد/تقويم/جرد/تجاوز/ندم ================= */
export async function recordStockout(client: PrismaClient, actor: Actor, input: {
  branchId: string; productId: string; qtyMilli?: number; idempotencyKey?: string;
}) {
  guard(actor, "sale.create"); assertBranch(actor, input.branchId);
  if (input.qtyMilli == null) throw new Error("كمية النفاد لازم تتقال صراحة");
  const qty = input.qtyMilli;
  qtyInt(qty, "كمية النفاد مش سليمة");
  const product = await client.product.findUnique({ where: { id: input.productId } });
  if (!product || !product.active) throw new Error("الصنف مش موجود");
  const avail = await client.inventoryBatch.aggregate({ where: {
    branchId: input.branchId, productId: input.productId, qtyMilli: { gt: 0 },
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    _sum: { qtyMilli: true } });
  if ((avail._sum.qtyMilli ?? 0) >= qty)
    throw new Error("الصنف متاح بالكمية دي — ده مش نفاد");
  const recent = await client.stockoutEvent.findFirst({ where: {
    branchId: input.branchId, productId: input.productId, actorId: actor.id,
    createdAt: { gte: new Date(Date.now() - 10 * 60000) } },
    orderBy: { createdAt: "desc" } });
  if (recent && !input.idempotencyKey) return recent;
  const key = input.idempotencyKey
    ? `cashier:${input.idempotencyKey}` : `cashier:${actor.id}:${Date.now()}:${input.productId}`;
  return client.stockoutEvent.upsert({ where: { idempotencyKey: key },
    create: { branchId: input.branchId, productId: input.productId,
      qtyMilli: qty, source: "CASHIER", censored: true, actorId: actor.id,
      idempotencyKey: key }, update: {} });
}
export async function recordPlanOverride(client: PrismaClient, actor: Actor, input: {
  planDate: string; scenario?: string; productId?: string; field: string;
  fromValue?: string; toValue?: string; reason: string;
  stage: "BEFORE_APPROVAL" | "EXECUTION";
}) {
  if (!["OWNER", "ADMIN", "FACTORY"].includes(actor.role))
    throw new Error("تجاوز الخطة للإدارة/المصنع بس");
  if (!isRealDateKey(input.planDate) || !input.reason?.trim()
      || !input.field?.trim()) throw new Error("التجاوز محتاج تاريخ وحقل وسبب");
  return client.planOverride.create({ data: {
    planDate: input.planDate, scenario: input.scenario ?? null,
    productId: input.productId ?? null, field: input.field.slice(0, 60),
    fromValue: input.fromValue ?? null, toValue: input.toValue ?? null,
    reason: input.reason.trim().slice(0, 300), stage: input.stage,
    actorId: actor.id } });
}
export async function overrideReport(client: PrismaClient, actor: Actor) {
  if (!["OWNER", "ADMIN"].includes(actor.role))
    throw new Error("تقرير التجاوزات للإدارة بس");
  const rows = await client.planOverride.findMany({
    orderBy: { createdAt: "desc" }, take: 500 });
  return summarizeOverrides(rows);
}
export async function upsertResource(client: PrismaClient, actor: Actor, input: {
  id?: string; name: string; kind: string; branchId?: string | null;
  capacityMilliPerDay?: number | null; unitLabel?: string; active?: boolean;
}) {
  guard(actor, "settings.manage"); assertGlobalScope(actor);
  const name = cleanName(input.name, "اسم المورد");
  if (!["CHEF", "OVEN", "PACKAGING", "OTHER"].includes(input.kind))
    throw new Error("نوع المورد مش معروف");
  if (input.capacityMilliPerDay != null)
    qtyInt(input.capacityMilliPerDay, "سعة المورد مش سليمة");
  const normalizedName = name.trim().toLowerCase();
  const data = { name, normalizedName, kind: input.kind,
    branchId: input.branchId ?? null,
    capacityMilliPerDay: input.capacityMilliPerDay ?? null,
    unitLabel: (input.unitLabel ?? "وحدة").slice(0, 30),
    active: input.active ?? true };
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const r = input.id
      ? await t.resource.update({ where: { id: input.id }, data })
      : await t.resource.upsert({ where: { normalizedName },
          create: data, update: data });
    await writeAudit(t, { actorId: actor.id, action: "resource.upsert",
      entity: "Resource", entityId: r.id,
      summary: `مورد ${name} سعته ${data.capacityMilliPerDay ?? "غير مقيدة معلنة"}` });
    return r;
  });
}
export async function setRecipeResourceUse(client: PrismaClient, actor: Actor,
  input: { recipeId: string; resourceId: string; qtyMilliPerBatch: number }) {
  guard(actor, "product.manage"); assertGlobalScope(actor);
  if (input.qtyMilliPerBatch < 0 || !Number.isInteger(input.qtyMilliPerBatch))
    throw new Error("استهلاك المورد مش سليم");
  const [recipe, resource] = await Promise.all([
    client.recipe.findUnique({ where: { id: input.recipeId } }),
    client.resource.findUnique({ where: { id: input.resourceId } })]);
  if (!recipe || !resource || !resource.active) throw new Error("وصفة/مورد مش موجود");
  if (input.qtyMilliPerBatch === 0)
    return client.recipeResourceUse.deleteMany({
      where: { recipeId: input.recipeId, resourceId: input.resourceId } });
  return client.recipeResourceUse.upsert({
    where: { recipeId_resourceId: { recipeId: input.recipeId, resourceId: input.resourceId } },
    create: input, update: { qtyMilliPerBatch: input.qtyMilliPerBatch } });
}
export async function upsertCalendarEvent(client: PrismaClient, actor: Actor,
  input: { name: string; dateKey: string; branchId?: string | null;
    factorBps?: number | null; note?: string; active?: boolean }) {
  guard(actor, "settings.manage"); assertGlobalScope(actor);
  const name = cleanName(input.name, "اسم الحدث");
  if (!isRealDateKey(input.dateKey)) throw new Error("تاريخ الحدث مش سليم");
  if (input.factorBps != null && (!Number.isInteger(input.factorBps)
      || input.factorBps < 0 || input.factorBps > 50000))
    throw new Error("عامل الحدث مش سليم");
  const existing = await client.calendarEvent.findFirst({ where: {
    name, dateKey: input.dateKey, branchId: input.branchId ?? null } });
  const data = { name, dateKey: input.dateKey,
    branchId: input.branchId ?? null, factorBps: input.factorBps ?? null,
    note: input.note?.slice(0, 200) ?? null, active: input.active ?? true,
    createdById: actor.id };
  return existing
    ? client.calendarEvent.update({ where: { id: existing.id }, data })
    : client.calendarEvent.create({ data });
}
/* جلسة جرد: عدّ أعمى (اللقطة خادمية، الواجهة ما تعرضهاش للعادّ)،
   إعادة عدّ فوق حد مالك، اعتماد يرحّل تسويات بنفس طريق adjustInventory. */
export async function startCountSession(client: PrismaClient, actor: Actor,
  input: { branchId: string }) {
  guard(actor, "inventory.adjust"); assertBranch(actor, input.branchId);
  return client.$transaction(async (tx) => {
    const t = tx as unknown as Tx;
    await serializeLedger(t);
    const open = await t.countSession.findFirst({ where: {
      branchId: input.branchId, status: { in: ["OPEN", "RECOUNT"] } } });
    if (open) return open;
    const [products, ingredients, stock] = await Promise.all([
      t.product.findMany({ where: { active: true }, select: { id: true } }),
      t.ingredient.findMany({ where: { active: true }, select: { id: true } }),
      t.inventoryBatch.groupBy({ by: ["productId", "ingredientId"],
        where: { branchId: input.branchId, qtyMilli: { gt: 0 } },
        _sum: { qtyMilli: true } })]);
    const sysOf = new Map<string, number>();
    for (const g of stock) sysOf.set(g.productId ?? `i:${g.ingredientId}`,
      g._sum.qtyMilli ?? 0);
    const code = await nextCode(t, "جرد", t.countSession);
    const session = await t.countSession.create({ data: {
      code, branchId: input.branchId, status: "OPEN",
      createdById: actor.id } });
    for (const p of products)
      await t.countLine.create({ data: { sessionId: session.id,
        productId: p.id, systemQtyMilli: sysOf.get(p.id) ?? 0 } });
    for (const i of ingredients)
      await t.countLine.create({ data: { sessionId: session.id,
        ingredientId: i.id, systemQtyMilli: sysOf.get(`i:${i.id}`) ?? 0 } });
    await writeAudit(t, { actorId: actor.id, action: "count.start",
      entity: "CountSession", entityId: session.id,
      summary: `${code} بدأت جرد أعمى` });
    return session;
  });
}
export async function submitCountLine(client: PrismaClient, actor: Actor,
  input: { sessionId: string; lineId: string; countedQtyMilli: number;
    recount?: boolean }) {
  guard(actor, "inventory.adjust");
  if (!Number.isInteger(input.countedQtyMilli) || input.countedQtyMilli < 0
      || input.countedQtyMilli > 100_000_000)
    throw new Error("العدّ مش سليم");
  const session = await client.countSession.findUnique({
    where: { id: input.sessionId } });
  if (!session || !["OPEN", "RECOUNT"].includes(session.status))
    throw new Error("جلسة الجرد مش مفتوحة");
  assertBranch(actor, session.branchId);
  const line = await client.countLine.findUnique({ where: { id: input.lineId } });
  if (!line || line.sessionId !== session.id) throw new Error("سطر الجرد مش موجود");
  const threshold = await client.setting.findUnique({
    where: { key: "ops.countRecountBps" } });
  const bps = Number(threshold?.value);
  const varianceBps = line.systemQtyMilli > 0
    ? Math.abs(input.countedQtyMilli - line.systemQtyMilli)
      / line.systemQtyMilli * 10000
    : (input.countedQtyMilli > 0 ? 10000 : 0);
  const needsRecount = !input.recount && Number.isFinite(bps) && bps > 0
    && varianceBps > bps;
  const updated = await client.countLine.update({ where: { id: line.id },
    data: input.recount
      ? { recountQtyMilli: input.countedQtyMilli, status: "RECOUNTED" }
      : { countedQtyMilli: input.countedQtyMilli,
          status: needsRecount ? "RECOUNT" : "COUNTED" } });
  if (needsRecount)
    await client.countSession.update({ where: { id: session.id },
      data: { status: "RECOUNT" } });
  await client.$transaction(async (tx) => writeAudit(tx as unknown as Tx,
    { actorId: actor.id, action: input.recount ? "count.recount" : "count.line",
      entity: "CountLine", entityId: line.id,
      summary: `عدّ جرد ${session.code}` })).catch(() => {});
  return { line: updated, needsRecount,
    thresholdSet: Number.isFinite(bps) && bps > 0 };
}
export async function approveCountSession(client: PrismaClient, actor: Actor,
  input: { sessionId: string; managerApproved?: boolean; managerId?: string }) {
  guard(actor, "inventory.adjust");
  const session = await client.countSession.findUnique({
    where: { id: input.sessionId }, include: { lines: true } });
  if (!session || !["OPEN", "RECOUNT"].includes(session.status))
    throw new Error("جلسة الجرد مش قابلة اعتماد");
  assertBranch(actor, session.branchId);
  if (session.lines.some((l) => l.status === "RECOUNT"))
    throw new Error("في سطور مستنية إعادة عدّ");
  if (session.lines.some((l) => l.countedQtyMilli == null))
    throw new Error("في سطور ما اتعدّتش");
  // حجز ذري قبل أي تسوية: اعتمادان متزامنان ما يرحّلوش مرتين،
  // وفشل في النص يرجّع الجلسة مفتوحة والتسويات اللي اترحلت
  // بمفاتيح عدم تكرار فالإعادة ما تكررش.
  const claimFirst = await client.countSession.updateMany({
    where: { id: session.id, status: { in: ["OPEN", "RECOUNT"] } },
    data: { status: "APPROVING" } });
  if (claimFirst.count !== 1) throw new Error("الجلسة بتتعتمد دلوقتي");
  let adjusted = 0;
  try {
  // الدلتا على المخزون الحالي لحظة الاعتماد مش لقطة الفتح:
  // بيع أثناء العدّ ما يتخصمش مرتين.
  const currentStock = await client.inventoryBatch.groupBy({
    by: ["productId", "ingredientId"],
    where: { branchId: session.branchId, qtyMilli: { gt: 0 } },
    _sum: { qtyMilli: true } });
  const currentOf = new Map<string, number>();
  for (const g of currentStock)
    currentOf.set(g.productId ?? `i:${g.ingredientId}`, g._sum.qtyMilli ?? 0);
  for (const l of session.lines) {
    const counted = l.recountQtyMilli ?? l.countedQtyMilli!;
    const current = currentOf.get(l.productId ?? `i:${l.ingredientId}`) ?? 0;
    const delta = counted - current;
    if (delta === 0) continue;
    await adjustInventory(client, actor, {
      branchId: session.branchId,
      productId: l.productId ?? undefined,
      ingredientId: l.ingredientId ?? undefined,
      deltaQtyMilli: delta, reason: `تسوية جرد ${session.code}`,
      managerApproved: input.managerApproved, managerId: input.managerId,
      idempotencyKey: `count:${session.id}:${l.id}` });
    adjusted++;
  }
  } catch (e) {
    await client.countSession.updateMany({
      where: { id: session.id, status: "APPROVING" },
      data: { status: session.status } }).catch(() => {});
    throw e;
  }
  const claim = await client.countSession.updateMany({
    where: { id: session.id, status: "APPROVING" },
    data: { status: "APPROVED", approvedById: actor.id, approvedAt: new Date() } });
  if (claim.count !== 1) throw new Error("الجلسة اتعتمدت في نفس اللحظة");
  return { adjusted };
}
/** Backtest ندم على خطط معتمدة فات يومها: طلب فعلي من مبيعات اليوم،
 *  نفاد مرقّب في نفس اليوم يستبعد السطر، حد أدنى معلن للعينة. */
export async function decisionBacktest(client: PrismaClient, actor: Actor) {
  if (!["OWNER", "ADMIN"].includes(actor.role))
    throw new Error("الندم للإدارة بس");
  const todayKey = cairoDateKeyNow();
  const plans = await client.decisionPlan.findMany({
    where: { status: "APPROVED", planDate: { lt: todayKey } },
    orderBy: { planDate: "desc" }, take: 14,
    include: { lines: { include: { product: true,
      recipe: { include: { lines: { include: { ingredient: true } } } } } } } });
  const lines = [];
  for (const plan of plans) {
    const from = cairoWallTime(plan.planDate, 0);
    const to = new Date(from.getTime() + 36 * 3600_000);
    const dayEnd = cairoWallTime(cairoDateKeyOf(to), 0);
    const [sold, stockouts, markdown] = await Promise.all([
      client.saleLine.groupBy({ by: ["productId"],
        where: { productId: { in: plan.lines.map((l) => l.productId) },
          sale: { branchId: plan.branchId ?? undefined,
            createdAt: { gte: from, lt: dayEnd } } },
        _sum: { qtyMilli: true } }),
      client.stockoutEvent.findMany({ where: {
        branchId: plan.branchId ?? undefined,
        createdAt: { gte: from, lt: dayEnd } },
        select: { productId: true } }),
      client.saleLine.findMany({ where: {
        productId: { in: plan.lines.map((l) => l.productId) },
        markdownBps: { gt: 0 },
        sale: { createdAt: { gte: from, lt: dayEnd } } },
        select: { productId: true, markdownBps: true } })]);
    const censored = new Set(stockouts.map((x) => x.productId));
    for (const l of plan.lines) {
      if (!l.recipe) continue;
      const netYield = Math.round(l.recipe.yieldQtyMilli
        * (1 - l.recipe.expectedWasteBps / 10000));
      const ingCash = l.recipe.lines.reduce((a, x) => a
        + (x.ingredient ? x.qtyMilli / 1000 * x.ingredient.costPiastersPerUnit : 0), 0);
      const batchCash = Math.round(ingCash + l.recipe.labourPiasters
        + l.recipe.packagingPiasters + l.recipe.overheadPiasters);
      lines.push({ productId: l.productId,
        allocatedBatches: l.allocatedBatches,
        desiredBatches: l.desiredBatches, netYieldQtyMilli: netYield,
        stockBeforeQtyMilli: 0,
        actualDemandQtyMilli: sold.find((x) => x.productId === l.productId)
          ?._sum.qtyMilli ?? 0,
        pricePiasters: l.product.pricePiasters,
        unitCostPiasters: netYield > 0 ? Math.round(batchCash * 1000 / netYield) : 0,
        batchCashPiasters: batchCash, censored: censored.has(l.productId),
        salvageBps: markdown.length ? 5000 : 10000 });
    }
  }
  return backtestRegret(lines, { minLines: 5 });
}

/** ملخص صباحي/قفل: فرع المدير المربوط إجباري، يوم قاهرة، مفتاح فريد
 *  يوم+نوع+فرع claim ذري — سباق إنشاءين واحد بس يعدي. */
export async function createSummaryMessage(client: PrismaClient, actor: Actor,
  input: { kind: "MORNING" | "CLOSE"; branchId?: string | null }) {
  if (input.kind === "MORNING" && !["OWNER", "ADMIN"].includes(actor.role))
    throw new Error("الملخص الصباحي للإدارة بس");
  const bound = actor.role === "ADMIN" && actor.branchId ? actor.branchId : null;
  const branchId = bound ?? input.branchId
    ?? (input.kind === "CLOSE" ? actor.branchId : null);
  if (bound && input.branchId && input.branchId !== bound)
    throw new Error("مدير مربوط بفرع: ملخص فرعك بس");
  if (input.kind === "CLOSE" && !branchId) throw new Error("اختار الفرع");
  if (branchId && !["OWNER", "ADMIN"].includes(actor.role)
      && branchId !== actor.branchId)
    throw new Error("تقرير القفل لفرعك بس");
  const todayKey = cairoDateKeyNow();
  const dayStart = cairoWallTime(todayKey, 0);
  const yesterdayKey = cairoDateKeyOf(new Date(dayStart.getTime() - 12 * 3600_000));
  const from = input.kind === "MORNING" ? cairoWallTime(yesterdayKey, 0) : dayStart;
  const to = input.kind === "MORNING" ? dayStart
    : cairoWallTime(cairoDateKeyOf(new Date(dayStart.getTime() + 36 * 3600_000)), 0);
  const summaryKey = `${input.kind}:${input.kind === "MORNING" ? yesterdayKey : todayKey}:${branchId ?? "all"}`;
  const existing = await client.workMessage.findUnique({ where: { summaryKey } });
  if (existing) return { message: existing, duplicate: true };
  const branch = branchId ? await client.branch.findUnique({ where: { id: branchId } }) : null;
  if (branchId && !branch) throw new Error("الفرع مش موجود");
  const where = { createdAt: { gte: from, lt: to }, ...(branchId ? { branchId } : {}) };
  const [sales, returns, waste, openMsgs, urgent, lateCakes, openShifts, owner] =
    await Promise.all([
      client.sale.aggregate({ where, _sum: { totalPiasters: true }, _count: true }),
      client.saleReturn.aggregate({ where, _sum: { totalPiasters: true }, _count: true }),
      client.stockMovement.aggregate({ where: { kind: "WASTE",
        createdAt: { gte: from, lt: to }, ...(branchId ? { branchId } : {}) }, _count: true }),
      client.workMessage.count({ where: { status: { not: "DONE" }, ...(branchId ? { branchId } : {}) } }),
      client.workMessage.count({ where: { status: "OPEN", priority: "URGENT", ...(branchId ? { branchId } : {}) } }),
      client.cakeOrder.count({ where: { status: { in: ["NEW", "PREP", "READY"] },
        pickupAt: { lt: new Date() }, ...(branchId ? { branchId } : {}) } }),
      client.shift.count({ where: { status: "OPEN", ...(branchId ? { branchId } : {}) } }),
      client.user.findFirst({ where: { role: "OWNER", active: true } })]);
  const egp = (p: number) => Math.round(p / 100).toLocaleString("ar-EG");
  const title = input.kind === "MORNING"
    ? `الملخص الصباحي — ${yesterdayKey}` : `قفل يوم ${branch!.name} — ${todayKey}`;
  const body = [
    `المبيعات ${egp(sales._sum.totalPiasters ?? 0)} ج في ${sales._count} فاتورة`,
    `مرتجعات ${egp(returns._sum.totalPiasters ?? 0)} ج (${returns._count})`,
    `حركات هالك مسجلة ${waste._count}`,
    `رسايل مفتوحة ${openMsgs} منها عاجل ما اتشافش ${urgent}`,
    `تورت متأخرة ${lateCakes} · ورديات لسه مفتوحة ${openShifts}`,
  ].join(" · ");
  try {
    const message = await client.$transaction(async (tx) => {
      const t = tx as unknown as Tx;
      const m = await t.workMessage.create({ data: {
        channel: input.kind === "MORNING" ? "MANAGEMENT" : "BRANCH",
        kind: "NOTE", priority: urgent || lateCakes ? "URGENT" : "NORMAL",
        title, body, branchId: branchId ?? null, createdById: actor.id,
        assigneeId: input.kind === "MORNING" ? owner?.id ?? null : null,
        summaryKey } });
      await writeAudit(t, { actorId: actor.id, action: "message.summary",
        entity: "WorkMessage", entityId: m.id, summary: title });
      return m;
    });
    return { message, duplicate: false };
  } catch {
    const dup = await client.workMessage.findUnique({ where: { summaryKey } });
    if (dup) return { message: dup, duplicate: true };
    throw new Error("حفظ الملخص فشل — حاول تاني");
  }
}
/** تصعيد per-assignee: عاجل عدى ٣٠ دقيقة ومسنده ما أكّدش بنفسه
 *  (ack غيره أو الباعث ما يوقفش التصعيد) — claim ذري بـescalatedAt. */
export async function escalateStaleUrgent(client: PrismaClient,
  actorId: string) {
  const cutoff = new Date(Date.now() - 30 * 60000);
  const stale = await client.workMessage.findMany({ where: {
    priority: "URGENT", status: { not: "DONE" }, escalatedAt: null,
    createdAt: { lt: cutoff } }, include: { acks: true }, take: 50 });
  let escalated = 0;
  for (const m of stale) {
    const ackedByAssignee = m.assigneeId
      ? m.acks.some((a) => a.userId === m.assigneeId)
      : m.acks.some((a) => a.userId !== m.createdById);
    if (ackedByAssignee) continue;
    const done = await client.$transaction(async (tx) => {
      const t = tx as unknown as Tx;
      const claim = await t.workMessage.updateMany({
        where: { id: m.id, escalatedAt: null },
        data: { escalatedAt: new Date() } });
      if (claim.count !== 1) return false;
      await t.workMessage.create({ data: {
        channel: "MANAGEMENT", kind: "ALERT", priority: "URGENT",
        title: `تصعيد: ${m.title}`.slice(0, 120),
        body: `رسالة عاجلة ما اتأكدتش من المسؤول. الأصل: ${m.body}`.slice(0, 1000),
        branchId: m.branchId, createdById: actorId,
        linkedType: m.linkedType, linkedId: m.linkedId,
        linkedLabel: m.linkedLabel } });
      return true;
    }).catch(() => false);
    if (done) escalated++;
  }
  return escalated;
}
