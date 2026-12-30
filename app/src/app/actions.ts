"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { db, dbReady } from "@/lib/infra/db";
import {
  clearLoginFailures, createSession, currentUser, destroySession, hashPin,
  consumeRateLimit, pinFingerprint, pinGateBlocked, revokeStepUpGrants, safeErrorMessage,
  verifyPin, weakPin,
  createStepUpGrant, consumeStepUpGrant, consumeStepUpGrantApprover, assertNotDemoInProduction,
  withGrantScope, setGrantOperationKey, restoreTrackedGrants,
  type StepUpBinding,
} from "@/lib/infra/auth";
import { canonicalDeviceKey } from "@/lib/infra/offline";
import * as svc from "@/lib/infra/services";
import { writeAudit } from "@/lib/infra/audit";
import { assertCan, canManageUser, managerApprovalHash, normalizeName, ROLES } from "@/lib/domain/core";

export type ActionResult = { ok: true; message?: string; token?: string } | { ok: false; error: string };
const fail = (e: unknown): ActionResult => ({ ok: false, error: safeErrorMessage(e) });
async function auditSecurity(actorId: string | null, action: string, summary: string, entityId?: string) {
  await db.$transaction(async (tx) => {
    await writeAudit(tx as never, { actorId, action, entity: "User", entityId: entityId ?? actorId, summary });
  }).catch(() => undefined);
}

async function actor() {
  const user = await currentUser();
  if (!user) throw new Error("لازم تسجل دخول الأول");
  if (pinGateBlocked(user)) throw new Error("غيّر الرقم المؤقت الأول");
  return user;
}
async function run(fn: (a: Awaited<ReturnType<typeof actor>>) => Promise<string | void>): Promise<ActionResult> {
  return withGrantScope(async () => {
    try {
      await dbReady();
      const message = await fn(await actor());
      revalidatePath("/");
      return { ok: true, message: message ?? undefined } as ActionResult;
    } catch (e) {
      // فشل العملية ما يحرقش تصريح الرقم/المدير — بيرجع حي لإعادة المحاولة
      await restoreTrackedGrants();
      return fail(e);
    }
  });
}

/* ---------------- الدخول ---------------- */
export async function loginAction(identifier: string, pin: string): Promise<ActionResult> {
  try {
    assertNotDemoInProduction();
    await dbReady();
    const id = String(identifier ?? "").trim().slice(0, 80);
    const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 64) || "local";
    const key = `login:${id.toLowerCase()}:${ip}`;
    const idKey = `login:${id.toLowerCase()}`;
    // الحجز الذرّي قبل التحقق: المحاولات المتوازية بتتحسب كلها الأول
    if (!(await consumeRateLimit(key)) || !(await consumeRateLimit(idKey))) {
      await auditSecurity(null, "auth.rateLimited", "محاولات دخول كتير اتقفلت مؤقتًا");
      return { ok: false, error: "محاولات كتير غلط — استنى ١٠ دقايق" };
    }
    const user = id ? await db.user.findFirst({ where: { active: true, OR: [{ loginCode: id.toLowerCase() }, { name: id }, { normalizedName: normalizeName(id) }] } }) : null;
    // تحقق وهمي لو المستخدم مش موجود عشان التوقيت ما يكشفش وجوده
    const pinOk = user ? verifyPin(pin, user.pinHash) : (verifyPin(pin || "0000", DUMMY_PIN_HASH), false);
    if (!user || typeof pin !== "string" || pin.length > 8 || !pinOk) {
      await auditSecurity(user?.id ?? null, "auth.loginFailed", "محاولة دخول فاشلة", user?.id);
      return { ok: false, error: "الكود أو الرقم السري غلط" };
    }
    await clearLoginFailures(key); await clearLoginFailures(idKey);
    // تعبئة البصمة والاسم المطبع للمستخدمين القدام عند أول دخول ناجح
    if (!user.pinFingerprint || !user.normalizedName)
      await db.user.update({ where: { id: user.id }, data: {
        pinFingerprint: user.pinFingerprint ?? pinFingerprint(pin),
        normalizedName: user.normalizedName ?? normalizeName(user.name) } }).catch(() => undefined);
    const ua = (await headers()).get("user-agent");
    await createSession(user.id, ua);
    await db.$transaction(async (tx) => {
      await writeAudit(tx as never, { actorId: user.id, action: "auth.login", entity: "User", entityId: user.id, summary: `${user.name} سجّل دخول` });
    });
    return { ok: true };
  } catch (e) { return fail(e); }
}
const DUMMY_PIN_HASH = "scrypt$00000000000000000000000000000000$" + "00".repeat(32);
export async function logoutAction(): Promise<ActionResult> {
  const user = await currentUser();
  await destroySession();
  if (user) await db.$transaction(async (tx) => {
    await writeAudit(tx as never, { actorId: user.id, action: "auth.logout", entity: "User", entityId: user.id, summary: `${user.name} خرج` });
  }).catch(() => undefined);
  return { ok: true };
}
export async function changePinAction(currentPin: string, newPin: string): Promise<ActionResult> {
  try {
    const user = await currentUser();
    if (!user) return { ok: false, error: "لازم تسجل دخول الأول" };
    // رسالة واحدة لكل أسباب رفض الرقم الجديد — مفيش oracle بيقول
    // الرقم مستخدم عند مين ولا ضعيف ليه بالتفصيل
    const rejected = { ok: false as const, error: "الرقم الجديد مش مقبول — اختار رقم تاني مش متسلسل ولا مكرر" };
    const key = `pin:${user.id}`;
    if (!(await consumeRateLimit(key))) {
      await auditSecurity(user.id, "auth.rateLimited", "محاولات تغيير رقم كتير اتقفلت");
      return { ok: false, error: "محاولات كتير غلط — استنى ١٠ دقايق" };
    }
    const row = await db.user.findUnique({ where: { id: user.id } });
    if (!row || !verifyPin(currentPin, row.pinHash)) {
      await auditSecurity(user.id, "auth.changePinFailed", "محاولة تغيير رقم برقم حالي غلط");
      return { ok: false, error: "الرقم الحالي غلط" };
    }
    if (weakPin(newPin, user.role) || currentPin === newPin) return rejected;
    const clash = await db.user.findFirst({
      where: { pinFingerprint: pinFingerprint(newPin), id: { not: user.id } }, select: { id: true } });
    if (clash) return rejected;
    // مستخدمون قدام من غير بصمة: فحصهم مرة واحدة وتعبئة بصماتهم
    const legacy = await db.user.findMany({
      where: { pinFingerprint: null, id: { not: user.id } }, select: { id: true, pinHash: true } });
    for (const o of legacy) if (verifyPin(newPin, o.pinHash)) return rejected;
    await clearLoginFailures(key);
    await db.$transaction(async (tx) => {
      const claim = await tx.user.updateMany({
        where: { id: user.id, pinHash: row.pinHash },
        data: { pinHash: hashPin(newPin), pinFingerprint: pinFingerprint(newPin), mustChangePin: false } });
      if (claim.count !== 1) throw new Error("الرقم اتغيّر في نفس اللحظة — حاول تاني");
      // إلغاء كل الجلسات التانية بعد تغيير الرقم (الجلسة الحالية بتفضل بمعرفها في الكوكي —
      // بنلغي الكل ونعمل جلسة جديدة تحت بعد الـtransaction)
      await writeAudit(tx as never, { actorId: user.id, action: "auth.changePin", entity: "User", entityId: user.id, summary: `${user.name} غيّر رقمه السري` });
    });
    await db.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await revokeStepUpGrants(user.id);
    await createSession(user.id, (await headers()).get("user-agent"));
    revalidatePath("/");
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function verifyPinAction(pin: string, action = "voice",
  binding?: StepUpBinding): Promise<ActionResult> {
  const user = await currentUser();
  if (!user) return { ok: false, error: "لازم تسجل دخول الأول" };
  if (pinGateBlocked(user)) return { ok: false, error: "غيّر الرقم المؤقت الأول" };
  // قائمة بيضاء: الرقم الشخصي ما يصنعش موافقة خصم مدير أبدًا.
  if (!["voice", "production", "transfer-approve", "cake-advance", "transfer-receive",
    "waste-record", "cake-deliver", "deadletter-review", "settings", "users",
    "catalog", "adjust", "purchase", "expense", "supplier-pay", "payroll",
    "cake-cancel", "drawer", "eta"].includes(action))
    return { ok: false, error: "عملية تأكيد مش معروفة" };
  const key = `pin:${user.id}`;
  if (!(await consumeRateLimit(key))) {
    await auditSecurity(user.id, "auth.rateLimited", "محاولات تأكيد رقم كتير اتقفلت");
    return { ok: false, error: "محاولات كتير غلط — استنى ١٠ دقايق" };
  }
  const row = await db.user.findUnique({ where: { id: user.id } });
  const ok = !!row && typeof pin === "string" && pin.length <= 8 && verifyPin(pin, row.pinHash);
  if (!ok) {
    await auditSecurity(user.id, "auth.stepUpFailed", `تأكيد رقم فاشل لعملية ${action}`);
    return { ok: false, error: "الرقم السري غلط" };
  }
  await clearLoginFailures(key);
  const token = await createStepUpGrant(user.id, String(action).slice(0, 40), undefined,
    { ...binding, sessionId: user.sessionId });
  return { ok: true, token };
}
async function requireStepUp(userId: string, action: string, token?: string,
  binding?: StepUpBinding) {
  if (!(await consumeStepUpGrant(userId, action, token, binding)))
    throw new Error("محتاج تأكيد بالرقم السري للعملية دي");
}
/** موافقة مدير اختيارية من الواجهة: التوكن بيتحول لاسم المدير الموافق،
 *  والخدمة هي اللي تقرر لو المبلغ فوق الحد أصلًا. */
async function managerApproval(userId: string, token?: string, binding?: StepUpBinding) {
  if (!token) return { managerApproved: false, managerId: undefined as string | undefined };
  const approver = await consumeStepUpGrantApprover(userId, "manager-approve", token, binding);
  if (!approver) throw new Error("موافقة المدير انتهت أو مش سليمة — دخّل رقمه تاني");
  return { managerApproved: true, managerId: approver };
}
/** مفتاح عدم التكرار إلزامي عند حدود الواجهة/الصوت — كل شاشة بتبعته.
 *  الخدمات نفسها بتقبله اختياريًا للاستدعاءات الداخلية/الاختبارات. */
function requireKey(key?: string) {
  if (!key || typeof key !== "string" || key.length > 128)
    throw new Error("مفتاح عدم التكرار ناقص — حدّث الشاشة وحاول تاني");
  setGrantOperationKey(key);
}
/* ---------------- العمليات ---------------- */
export async function productionAction(input: { recipeId: string; branchId: string; batchCount: number; actualQtyMilli: number; wasteReason?: string; stepUpToken?: string ; idempotencyKey?: string; managerToken?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    await requireStepUp(a.id, "production", input.stepUpToken, { sessionId: a.sessionId, entityId: input.recipeId });
    const approval = await managerApproval(a.id, input.managerToken,
      { sessionId: a.sessionId, entityId: input.recipeId,
        payloadHash: managerApprovalHash("production.create", {
          recipeId: input.recipeId, branchId: input.branchId,
          batchCount: input.batchCount, actualQtyMilli: input.actualQtyMilli,
          wasteReason: input.wasteReason ?? null }) });
    const { stepUpToken: _s, managerToken: _m, ...rest } = input;
    const b = await svc.createProductionBatch(db, a, { ...rest, ...approval }); return `اتسجلت ${b.code}`; });
}
export async function transferCreateAction(input: { fromBranchId: string; toBranchId: string; note?: string; lines: { productId: string; qtyMilli: number }[] ; idempotencyKey?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    const t = await svc.createTransfer(db, a, input); return `اتعمل ${t.code} ومستني اعتماد`; });
}
export async function transferApproveAction(id: string, stepUpToken?: string) {
  return run(async (a) => { await requireStepUp(a.id, "transfer-approve", stepUpToken, { sessionId: a.sessionId, entityId: id });
    await svc.approveTransfer(db, a, id); return "اتعتمد واتحرّك"; });
}
export async function transferResolveDiffAction(id: string) {
  return run(async (a) => { await svc.resolveTransferDiff(db, a, id); return "الفرق اتقبل والتحويل اتقفل"; });
}
export async function transferReceiveAction(id: string, received?: { lineId: string; receivedQtyMilli: number }[], stepUpToken?: string) {
  return run(async (a) => { await requireStepUp(a.id, "transfer-receive", stepUpToken, { sessionId: a.sessionId, entityId: id });
    const t = await svc.receiveTransfer(db, a, id, received); return t.status === "RECEIVED_DIFF" ? "اتستلم بفرق" : "اتستلم مطابق"; });
}
export async function cakeCreateAction(input: {
  customerName: string; customerPhone: string; description: string; inscription?: string;
  branchId: string; pickupAt: string; totalPiasters: number; depositPiasters: number;
  depositMethod?: string; productId?: string; qtyMilli?: number; idempotencyKey?: string;
}) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    const o = await svc.createCakeOrder(db, a, { ...input, pickupAt: new Date(input.pickupAt) });
    return `اتسجل ${o.code}`;
  });
}
export async function cakeAdvanceAction(id: string, stepUpToken?: string) {
  return run(async (a) => { await requireStepUp(a.id, "cake-advance", stepUpToken, { sessionId: a.sessionId, entityId: id });
    await svc.advanceCakeOrder(db, a, id); return "اتقدّم الطلب"; });
}
export async function cakeCollectAction(id: string, stepUpToken?: string,
  opts?: { method?: string; idempotencyKey?: string }) {
  return run(async (a) => { requireKey(opts?.idempotencyKey);
    await requireStepUp(a.id, "cake-deliver", stepUpToken, { sessionId: a.sessionId, entityId: id });
    await svc.collectCakeBalance(db, a, id, undefined, opts); return "اتسلّم واتقبض الباقي"; });
}
export async function shiftOpenAction(input: { branchId: string; openingCashPiasters: number ; idempotencyKey?: string; managerToken?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    const approval = await managerApproval(a.id, input.managerToken,
      { sessionId: a.sessionId, entityId: input.branchId, amountPiasters: input.openingCashPiasters,
        payloadHash: managerApprovalHash("shift.open", {
          branchId: input.branchId, openingCashPiasters: input.openingCashPiasters }) });
    const { managerToken: _m, ...rest } = input;
    await svc.openShift(db, a, { ...rest, ...approval }); return "الوردية اتفتحت"; });
}
export async function shiftCloseAction(input: { shiftId: string; countedCashPiasters: number }) {
  return run(async (a) => {
    const s = await svc.closeShift(db, a, input);
    return `اتقفلت — الفرق ${((s.variancePiasters ?? 0) / 100).toFixed(0)} جنيه`;
  });
}
export async function wasteAction(input: { branchId: string; productId?: string; ingredientId?: string; qtyMilli: number; reason: string; stepUpToken?: string; managerToken?: string ; idempotencyKey?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    const entityId = input.productId ?? input.ingredientId;
    await requireStepUp(a.id, "waste-record", input.stepUpToken, { sessionId: a.sessionId, entityId });
    const approval = await managerApproval(a.id, input.managerToken,
      { sessionId: a.sessionId, entityId,
        payloadHash: managerApprovalHash("inventory.waste", {
          branchId: input.branchId, productId: input.productId ?? null,
          ingredientId: input.ingredientId ?? null, qtyMilli: input.qtyMilli,
          reason: input.reason }) });
    await svc.wasteInventory(db, a, { ...input, ...approval }); return "اتسجل الهالك"; });
}
export async function adjustAction(input: { branchId: string; productId?: string; ingredientId?: string; deltaQtyMilli: number; reason: string; unitCostPiasters?: number; expiresAt?: string ; idempotencyKey?: string; stepUpToken?: string; managerToken?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    const entityId = input.productId ?? input.ingredientId;
    await requireStepUp(a.id, "adjust", input.stepUpToken, { sessionId: a.sessionId, entityId });
    const approval = await managerApproval(a.id, input.managerToken,
      { sessionId: a.sessionId, entityId,
        payloadHash: managerApprovalHash("inventory.adjust", {
          branchId: input.branchId, productId: input.productId ?? null,
          ingredientId: input.ingredientId ?? null,
          deltaQtyMilli: input.deltaQtyMilli, reason: input.reason,
          unitCostPiasters: input.unitCostPiasters ?? null,
          expiresAt: input.expiresAt ?? null }) });
    await svc.adjustInventory(db, a, { ...input, ...approval }); return "اتعملت التسوية"; });
}
export async function expenseAction(input: { branchId?: string; category: string; amountPiasters: number; note?: string; method?: string; managerToken?: string ; idempotencyKey?: string; stepUpToken?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    const binding = { sessionId: a.sessionId, amountPiasters: input.amountPiasters, entityId: input.branchId };
    await requireStepUp(a.id, "expense", input.stepUpToken, binding);
    const approval = await managerApproval(a.id, input.managerToken,
      { ...binding, payloadHash: managerApprovalHash("expense.create", {
        branchId: input.branchId ?? null, category: input.category,
        amountPiasters: input.amountPiasters, note: input.note ?? null,
        method: input.method ?? "CASH" }) });
    await svc.createExpense(db, a, { ...input, ...approval }); return "اتسجل المصروف"; });
}
export async function purchaseAction(input: { supplierId: string; branchId: string; lines: { ingredientId: string; qtyMilli: number; unitCostPiasters: number; expiresAt?: string }[]; idempotencyKey?: string; managerToken?: string; stepUpToken?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    const total = (input.lines ?? []).reduce((x, l) =>
      x + Math.round((l.qtyMilli / 1000) * l.unitCostPiasters), 0);
    const binding = { sessionId: a.sessionId, amountPiasters: total, entityId: input.supplierId };
    await requireStepUp(a.id, "purchase", input.stepUpToken, binding);
    const approval = await managerApproval(a.id, input.managerToken,
      { ...binding, payloadHash: managerApprovalHash("purchase.create", {
        supplierId: input.supplierId, branchId: input.branchId,
        lines: [...(input.lines ?? [])].map((l) => ({
          ingredientId: l.ingredientId, qtyMilli: l.qtyMilli,
          unitCostPiasters: l.unitCostPiasters, expiresAt: l.expiresAt ?? null }))
          .sort((x, y) => x.ingredientId.localeCompare(y.ingredientId)
            || x.qtyMilli - y.qtyMilli) }) });
    const p = await svc.createPurchase(db, a, { ...input, ...approval });
    return `اتسجل ${p.code} ودخل المخزن`; });
}

/* ---------------- إعدادات ومستخدمون وأسعار ---------------- */
export async function settingAction(key: string, value: string, stepUpToken?: string) {
  return run(async (a) => {
    assertCan(a.role, "settings.manage");
    await requireStepUp(a.id, "settings", stepUpToken, { sessionId: a.sessionId, entityId: key });
    await svc.updateSettingsBatch(db, a, [{ key, value }]);
    return "اتحفظ الإعداد";
  });
}
/** حفظ مجموعة إعدادات ذرّيًا بتأكيد واحد (ETA / تشغيل) — الكل أو لا شيء. */
export async function settingsBatchAction(entries: { key: string; value: string }[],
  stepUpToken?: string, batchId = "settings-batch") {
  return run(async (a) => {
    assertCan(a.role, "settings.manage");
    await requireStepUp(a.id, "settings", stepUpToken, { sessionId: a.sessionId, entityId: batchId });
    await svc.updateSettingsBatch(db, a, entries);
    return "اتحفظت الإعدادات كلها مرة واحدة";
  });
}
/** أسعار + أهداف + حد هالك ذرّيًا بتأكيد واحد. */
export async function catalogSettingsAction(input: {
  prices?: { id: string; pricePiasters: number }[];
  targets?: { id: string; targetPiasters: number }[];
  wasteLimitBps?: number; stepUpToken?: string;
}) {
  return run(async (a) => {
    assertCan(a.role, "settings.manage");
    await requireStepUp(a.id, "settings", input.stepUpToken,
      { sessionId: a.sessionId, entityId: "catalog-settings" });
    const { stepUpToken: _t, ...rest } = input;
    await svc.updateCatalogSettings(db, a, rest);
    return "اتحفظت الأسعار والأهداف كلها مرة واحدة";
  });
}
async function assertPinAvailable(pin: string, excludeId?: string) {
  const clash = await db.user.findFirst({
    where: { pinFingerprint: pinFingerprint(pin), ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true } });
  if (clash) throw new Error("الرقم المؤقت مش مقبول — اختار غيره");
  const legacy = await db.user.findMany({
    where: { pinFingerprint: null, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { pinHash: true } });
  if (legacy.some((o) => verifyPin(pin, o.pinHash)))
    throw new Error("الرقم المؤقت مش مقبول — اختار غيره");
}
async function assertRoleBranch(role: string, branchId?: string | null) {
  if (!branchId) return null;
  const branch = await db.branch.findUnique({ where: { id: branchId } });
  if (!branch || !branch.active) throw new Error("الفرع مش موجود أو متوقف");
  if (role === "FACTORY" && branch.kind !== "FACTORY")
    throw new Error("مستخدم المصنع لازم يتربط بفرع المصنع");
  if (role === "CASHIER" && branch.kind === "FACTORY")
    throw new Error("الكاشير لازم يتربط بفرع محل مش المصنع");
  return branch;
}
export async function userCreateAction(input: {
  name: string; role: string; branchId?: string; pin: string;
  loginCode?: string; stepUpToken?: string;
}) {
  return run(async (a) => {
    assertCan(a.role, "users.manage");
    await requireStepUp(a.id, "users", input.stepUpToken, { sessionId: a.sessionId });
    if (!(ROLES as string[]).includes(input.role)) throw new Error("الدور مش معروف");
    if (!canManageUser(a.role, input.role)) throw new Error("المدير يعمل كاشير ومصنع بس — المالك والمديرين من المالك");
    if (!input.name?.trim() || input.name.length > 80) throw new Error("الاسم مش سليم");
    if ((input.role === "CASHIER" || input.role === "FACTORY") && !input.branchId) throw new Error("الكاشير والمصنع لازم يتربطوا بفرع");
    // المدير المربوط بفرع يعمل مستخدمين فرعه بس
    if (a.role === "ADMIN" && a.branchId && input.branchId !== a.branchId)
      throw new Error("المدير المربوط بفرع يعمل مستخدمين فرعه بس");
    if (weakPin(input.pin, input.role)) throw new Error("الرقم المؤقت مش مقبول — اختار غيره");
    await assertPinAvailable(input.pin);
    await assertRoleBranch(input.role, input.branchId);
    const normalizedName = normalizeName(input.name);
    if ((await db.user.findMany({ select: { name: true, normalizedName: true } }))
        .some((x) => (x.normalizedName ?? normalizeName(x.name)) === normalizedName))
      throw new Error("في مستخدم بنفس الاسم أصلًا");
    let loginCode = input.loginCode?.trim().toLowerCase();
    if (loginCode) {
      if (!/^[a-z0-9_-]{3,32}$/.test(loginCode)) throw new Error("كود الدخول مش سليم");
      if (await db.user.findUnique({ where: { loginCode } }))
        throw new Error("كود الدخول مستخدم أصلًا");
    }
    await db.$transaction(async (tx) => {
      const { randomBytes } = await import("node:crypto");
      loginCode = loginCode ?? "u" + randomBytes(4).toString("hex");
      const u = await tx.user.create({
        data: { name: input.name.trim(), normalizedName, loginCode, role: input.role,
          branchId: input.branchId || null, pinHash: hashPin(input.pin),
          pinFingerprint: pinFingerprint(input.pin), mustChangePin: true },
      });
      await writeAudit(tx as never, { actorId: a.id, action: "users.create", entity: "User", entityId: u.id, summary: `اتعمل مستخدم ${input.name} (${input.role}) برقم مؤقت` });
    });
    return "اتعمل المستخدم — هيغيّر رقمه أول دخول";
  });
}
export async function userToggleAction(id: string, active: boolean, stepUpToken?: string) {
  return run(async (a) => {
    assertCan(a.role, "users.manage");
    await requireStepUp(a.id, "users", stepUpToken, { sessionId: a.sessionId, entityId: id });
    if (id === a.id && !active) throw new Error("ما تقدرش توقف نفسك");
    const target = await db.user.findUnique({ where: { id } });
    if (!target) throw new Error("المستخدم مش موجود");
    if (!canManageUser(a.role, target.role)) throw new Error("المدير يوقف الكاشير والمصنع بس");
    if (a.role === "ADMIN" && a.branchId && target.branchId !== a.branchId)
      throw new Error("المستخدم ده من فرع تاني");
    await db.$transaction(async (tx) => {
      // آخر مالك بيتفحص جوه نفس الـtransaction بعد تسلسل الكتابات
      const { serializeLedger } = await import("@/lib/infra/audit");
      await serializeLedger(tx as never);
      if (!active && target.role === "OWNER"
          && (await tx.user.count({ where: { role: "OWNER", active: true } })) <= 1)
        throw new Error("ده آخر مالك نشط");
      const claim = await tx.user.updateMany({
        where: { id, active: target.active }, data: { active } });
      if (claim.count !== 1) throw new Error("المستخدم اتغيّر في نفس اللحظة");
      if (!active) {
        await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
        await tx.deviceKey.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
        await tx.stepUpGrant.updateMany({ where: { userId: id, usedAt: null }, data: { usedAt: new Date() } });
      }
      await writeAudit(tx as never, { actorId: a.id, action: active ? "users.activate" : "users.deactivate", entity: "User", entityId: id, summary: `${target.name} ${active ? "اتفعّل" : "اتوقف واتلغت جلساته ومفاتيح أجهزته"}` });
    });
    return active ? "اتفعّل" : "اتوقف واتلغت جلساته ومفاتيح أجهزته";
  });
}
export async function userResetPinAction(id: string, pin: string, stepUpToken?: string) {
  return run(async (a) => {
    assertCan(a.role, "users.manage");
    await requireStepUp(a.id, "users", stepUpToken, { sessionId: a.sessionId, entityId: id });
    const target = await db.user.findUnique({ where: { id } });
    if (!target) throw new Error("المستخدم مش موجود");
    if (!canManageUser(a.role, target.role)) throw new Error("المدير يصفّر رقم الكاشير والمصنع بس");
    if (a.role === "ADMIN" && a.branchId && target.branchId !== a.branchId)
      throw new Error("المستخدم ده من فرع تاني");
    if (weakPin(pin, target.role)) throw new Error("الرقم المؤقت مش مقبول — اختار غيره");
    await assertPinAvailable(pin, id);
    await db.$transaction(async (tx) => {
      const claim = await tx.user.updateMany({
        where: { id, pinHash: target.pinHash },
        data: { pinHash: hashPin(pin), pinFingerprint: pinFingerprint(pin), mustChangePin: true } });
      if (claim.count !== 1) throw new Error("المستخدم اتغيّر في نفس اللحظة");
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.deviceKey.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.stepUpGrant.updateMany({ where: { userId: id, usedAt: null }, data: { usedAt: new Date() } });
      await writeAudit(tx as never, { actorId: a.id, action: "users.resetPin", entity: "User", entityId: id, summary: `اتصفّر رقم ${target.name} واتلغت جلساته ومفاتيح أجهزته — هيغيّره أول دخول` });
    });
    return "اتصفّر الرقم";
  });
}
export async function productPriceAction(id: string, pricePiasters: number, stepUpToken?: string) {
  return run(async (a) => {
    await requireStepUp(a.id, "catalog", stepUpToken, { sessionId: a.sessionId, entityId: id, amountPiasters: pricePiasters });
    const p = await svc.updateProduct(db, a, id, { pricePiasters });
    return `سعر ${p.name} بقى ${pricePiasters / 100} جنيه واتسجل في تاريخ الأسعار`;
  });
}
export async function productUpdateAction(id: string, input: {
  name?: string; pricePiasters?: number; shelfLifeDays?: number;
  minStockQtyMilli?: number; active?: boolean; category?: string; stepUpToken?: string;
}) {
  return run(async (a) => {
    await requireStepUp(a.id, "catalog", input.stepUpToken, { sessionId: a.sessionId, entityId: id });
    const { stepUpToken: _t, ...rest } = input;
    const p = await svc.updateProduct(db, a, id, rest);
    return `اتعدّل صنف ${p.name}`;
  });
}
export async function ingredientUpdateAction(id: string, input: {
  name?: string; costPiastersPerUnit?: number; minStockQtyMilli?: number;
  active?: boolean; stepUpToken?: string;
}) {
  return run(async (a) => {
    await requireStepUp(a.id, "catalog", input.stepUpToken, { sessionId: a.sessionId, entityId: id });
    const { stepUpToken: _t, ...rest } = input;
    const i = await svc.updateIngredient(db, a, id, rest);
    return `اتعدّلت خامة ${i.name}`;
  });
}
export async function supplierUpdateAction(id: string, input: {
  name?: string; phone?: string; active?: boolean; stepUpToken?: string;
}) {
  return run(async (a) => {
    await requireStepUp(a.id, "catalog", input.stepUpToken, { sessionId: a.sessionId, entityId: id });
    const { stepUpToken: _t, ...rest } = input;
    const sup = await svc.updateSupplier(db, a, id, rest);
    return `اتعدّل مورد ${sup.name}`;
  });
}
export async function recipeUpdateAction(id: string, input: {
  batchLabel?: string; yieldQtyMilli?: number; labourPiasters?: number;
  packagingPiasters?: number; overheadPiasters?: number; expectedWasteBps?: number;
  lines?: { ingredientId: string; qtyMilli: number }[]; active?: boolean; stepUpToken?: string;
}) {
  return run(async (a) => {
    await requireStepUp(a.id, "catalog", input.stepUpToken, { sessionId: a.sessionId, entityId: id });
    const { stepUpToken: _t, ...rest } = input;
    const r = await svc.updateRecipe(db, a, id, rest);
    return `الوصفة بقت نسخة ${r.version}`;
  });
}
export async function branchTargetAction(id: string, targetPiasters: number, stepUpToken?: string) {
  return run(async (a) => {
    assertCan(a.role, "settings.manage");
    await requireStepUp(a.id, "settings", stepUpToken, { sessionId: a.sessionId, entityId: id, amountPiasters: targetPiasters });
    if (a.role === "ADMIN" && a.branchId && a.branchId !== id)
      throw new Error("المدير المربوط بفرع يعدّل هدف فرعه بس");
    if (!Number.isInteger(targetPiasters) || targetPiasters < 0 || targetPiasters > 1_000_000_000)
      throw new Error("الهدف مش سليم");
    await db.$transaction(async (tx) => {
      const b = await tx.branch.update({ where: { id }, data: { dailyTargetPiasters: targetPiasters } });
      await writeAudit(tx as never, { actorId: a.id, action: "branch.target", entity: "Branch", entityId: id, summary: `هدف ${b.name} اليومي بقى ${targetPiasters / 100} ج` });
    });
    return "اتحدّث الهدف";
  });
}

/* ---------------- جهاز الكاشير + خصوصية الزباين ---------------- */
export async function registerDeviceKeyAction(publicJwk: string,
  opts?: { rotate?: boolean }): Promise<ActionResult> {
  try {
    const user = await actor();
    assertCan(user.role, "sale.create");
    if (typeof publicJwk !== "string" || publicJwk.length > 2000)
      return { ok: false, error: "مفتاح الجهاز مش سليم" };
    const { jwk, thumbprint } = canonicalDeviceKey(publicJwk);
    const existing = await db.deviceKey.findUnique({ where: { thumbprint } });
    if (existing) {
      if (existing.userId !== user.id || existing.revokedAt)
        return { ok: false, error: "مفتاح الجهاز ده مسجل قبل كده — سجّل مفتاح جديد" };
      return { ok: true, token: existing.id };
    }
    const active = await db.deviceKey.findMany({
      where: { userId: user.id, revokedAt: null }, orderBy: { createdAt: "asc" } });
    // استرداد صريح من الجهاز: المفتاح القديم اتلغى/ضاع، فكل مفاتيح
    // المستخدم الحية بتتلغي والمفتاح الجديد بيبقى الوحيد — بتدقيق.
    if (opts?.rotate && active.length)
      await db.deviceKey.updateMany({
        where: { id: { in: active.map((k) => k.id) } },
        data: { revokedAt: new Date() } });
    else if (active.length >= 5)
      await db.deviceKey.updateMany({
        where: { id: { in: active.slice(0, active.length - 4).map((k) => k.id) } },
        data: { revokedAt: new Date() } });
    const k = await db.$transaction(async (tx) => {
      const created = await tx.deviceKey.create({ data: { userId: user.id, publicJwk: jwk, thumbprint } });
      await writeAudit(tx as never, { actorId: user.id, action: "device.register", entity: "DeviceKey",
        entityId: created.id, summary: `${user.name} ${opts?.rotate ? "جدّد مفتاح جهاز الأوفلاين وألغى القديم" : "سجّل مفتاح جهاز للأوفلاين"}` });
      return created;
    });
    return { ok: true, token: k.id };
  } catch (e) { return fail(e); }
}
export async function anonymizeOldPhonesAction(retentionDays = 180, stepUpToken?: string) {
  return run(async (a) => {
    assertCan(a.role, "settings.manage");
    if (a.role === "ADMIN" && a.branchId)
      throw new Error("حذف الأرقام القديمة للإدارة العامة بس");
    await requireStepUp(a.id, "settings", stepUpToken, { sessionId: a.sessionId });
    const days = Math.min(3650, Math.max(30, Math.floor(retentionDays) || 180));
    const cutoff = new Date(Date.now() - days * 86400_000);
    const counts = await db.$transaction(async (tx) => {
      const cake = await tx.cakeOrder.updateMany({
        where: { status: { in: ["DELIVERED", "CANCELLED"] }, pickupAt: { lt: cutoff },
          customerPhone: { not: "محذوف" } },
        data: { customerPhone: "محذوف" } });
      const delivery = await tx.deliveryOrder.updateMany({
        where: { status: { in: ["DELIVERED", "CANCELLED", "RETURNED"] },
          createdAt: { lt: cutoff }, phone: { not: "محذوف" } },
        data: { phone: "محذوف", address: "محذوف" } });
      const staleCustomers = await tx.customer.findMany({
        where: { OR: [{ active: false }, { lastVisitAt: { lt: cutoff } },
          { lastVisitAt: null, createdAt: { lt: cutoff } }],
          phone: { not: { startsWith: "محذوف-" } } },
        select: { id: true } });
      for (const c of staleCustomers)
        await tx.customer.update({ where: { id: c.id },
          data: { phone: `محذوف-${c.id.slice(-12)}`, address: null } });
      const employees = await tx.employee.updateMany({
        where: { active: false, phone: { not: null } }, data: { phone: null } });
      const suppliers = await tx.supplier.updateMany({
        where: { active: false, phone: { not: null } }, data: { phone: null } });
      const total = cake.count + delivery.count + staleCustomers.length
        + employees.count + suppliers.count;
      await writeAudit(tx as never, { actorId: a.id, action: "privacy.anonymizePhones",
        entity: "Customer",
        summary: `اتحذفت بيانات اتصال قديمة: تورت ${cake.count}، توصيل ${delivery.count}، عملاء ${staleCustomers.length}، موظفين ${employees.count}، موردين ${suppliers.count} (أقدم من ${days} يوم)` });
      return total;
    });
    return `اتحذفت بيانات اتصال ${counts} سجل قديم`;
  });
}

/* ---------------- خصم بموافقة مدير / مرتجع / تعليق ---------------- */
export async function verifyManagerPinAction(pin: string, purpose = "sale-discount",
  binding?: StepUpBinding): Promise<ActionResult> {
  const user = await currentUser();
  if (!user) return { ok: false, error: "لازم تسجل دخول الأول" };
  if (pinGateBlocked(user)) return { ok: false, error: "غيّر الرقم المؤقت الأول" };
  if (!["sale-discount", "manager-approve"].includes(purpose))
    return { ok: false, error: "عملية موافقة مش معروفة" };
  // موافقة مدير من غير ربط بعملية بعينها ما بتتصنعش: الخصم مربوط
  // ببصمة الفاتورة، وباقي الموافقات بكيان و/أو مبلغ.
  if (purpose === "sale-discount"
      && !/^[0-9a-f]{64}$/.test(binding?.payloadHash ?? ""))
    return { ok: false, error: "موافقة الخصم لازم تتربط بالفاتورة نفسها" };
  // موافقة المدير لازم بصمة العملية الكاملة (نوع+مبلغ+كمية+حقولها
  // بـmanagerApprovalHash من core) — ربط بكيان/مبلغ بس كان بيخلي
  // توكن هالك كيلو يتصرف على عشرة وتوكن إيداع يبقى مسحوبات.
  if (purpose === "manager-approve"
      && !/^[0-9a-f]{64}$/.test(binding?.payloadHash ?? ""))
    return { ok: false, error: "موافقة المدير لازم تتربط ببصمة العملية نفسها" };
  const key = `mgrpin:${user.id}`;
  if (!(await consumeRateLimit(key))) {
    await auditSecurity(user.id, "auth.rateLimited", "محاولات موافقة مدير كتير اتقفلت");
    return { ok: false, error: "محاولات كتير غلط — استنى ١٠ دقايق" };
  }
  // تحديد المدير ببصمة الرقم: استعلام واحد مفهرس، مش مسح كل المديرين
  // بـscrypt (oracle توقيت وترتيب). البائع ما يعتمدش لنفسه أبدًا.
  let manager = typeof pin === "string" && pin.length <= 8
    ? await db.user.findFirst({ where: {
        pinFingerprint: pinFingerprint(pin), active: true, mustChangePin: false,
        role: { in: ["OWNER", "ADMIN"] }, id: { not: user.id } } })
    : null;
  if (!manager && typeof pin === "string" && pin.length <= 8) {
    const legacy = await db.user.findMany({ where: {
      pinFingerprint: null, active: true, mustChangePin: false,
      role: { in: ["OWNER", "ADMIN"] }, id: { not: user.id } } });
    manager = legacy.find((m) => verifyPin(pin, m.pinHash)) ?? null;
    if (manager) await db.user.update({ where: { id: manager.id },
      data: { pinFingerprint: pinFingerprint(pin) } }).catch(() => undefined);
  }
  if (manager && manager.role === "ADMIN" && manager.branchId && user.branchId
      && manager.branchId !== user.branchId) manager = null;
  if (!manager) {
    await auditSecurity(user.id, "auth.managerApproveFailed", "محاولة موافقة مدير برقم غلط");
    return { ok: false, error: "رقم المدير غلط" };
  }
  await clearLoginFailures(key);
  const token = await createStepUpGrant(user.id, purpose, manager.id,
    { ...binding, sessionId: user.sessionId });
  await auditSecurity(user.id, "auth.managerApprove",
    `موافقة ${purpose} من ${manager.name}`, manager.id);
  return { ok: true, token };
}
export async function saleReturnAction(input: { saleId: string; reason: string; refundMethod?: string; idempotencyKey: string; lines: { saleLineId: string; qtyMilli: number }[]; managerToken?: string }) {
  return run(async (a) => {
    requireKey(input.idempotencyKey);
    const approval = await managerApproval(a.id, input.managerToken,
      { sessionId: a.sessionId, entityId: input.saleId,
        payloadHash: managerApprovalHash("sale.return", {
          saleId: input.saleId, reason: input.reason,
          refundMethod: input.refundMethod ?? null,
          lines: [...(input.lines ?? [])].sort((x, y) =>
            x.saleLineId.localeCompare(y.saleLineId) || x.qtyMilli - y.qtyMilli) }) });
    const r = await svc.createSaleReturn(db, a, { ...input, ...approval });
    return `اتسجل ${r.saleReturn.code} — الرد ${(r.saleReturn.totalPiasters/100).toFixed(0)} جنيه`;
  });
}
export async function holdInvoiceAction(input: { branchId: string; label?: string; cart: Record<string, number>; discountBps?: number; idempotencyKey?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    const h = await svc.holdInvoice(db, a, input); return `اتعلّقت ${h.code}`; });
}
export async function recallInvoiceAction(id: string) {
  return run(async (a) => { const h = await svc.recallInvoice(db, a, id); return `رجعت ${h.code}`; });
}
export async function cancelHeldAction(id: string) {
  return run(async (a) => { await svc.cancelHeldInvoice(db, a, id); return "اتلغت المعلقة"; });
}

/* ---------------- المراسلات الداخلية بقواعد ---------------- */
export async function messageCreateAction(input: { kind: string; priority: string; title: string; body: string; branchId?: string; assigneeId?: string }) {
  return run(async (a) => {
    if (!["ANNOUNCE","TASK","REQUEST","ALERT","NOTE"].includes(input.kind))
      throw new Error("نوع الرسالة مش معروف");
    const kind = input.kind;
    if (kind === "ANNOUNCE" && a.role !== "OWNER" && a.role !== "ADMIN") throw new Error("الإعلان العام من المالك أو المدير بس");
    if (a.role === "ADMIN" && a.branchId && kind === "ANNOUNCE")
      throw new Error("الإعلان العام للإدارة العامة بس");
    const title = String(input.title ?? "").trim();
    const body = String(input.body ?? "").trim();
    if (title.length < 3 || title.length > 120 || body.length < 3 || body.length > 1000)
      throw new Error("اكتب عنوان ورسالة واضحين في حدود معقولة");
    const branchId = input.branchId || null;
    const targetBranch = branchId ? await db.branch.findUnique({ where: { id: branchId } }) : null;
    if (branchId && (!targetBranch || !targetBranch.active)) throw new Error("الفرع مش موجود أو متوقف");
    // الكاشير يبعت لفرعه وللمصنع (نقص/جودة/تورتة)، والمصنع يبعت للفروع — فرع تاني لأ.
    if (branchId && a.role !== "OWNER" && a.role !== "ADMIN" && a.role !== "FACTORY" && branchId !== a.branchId
        && targetBranch?.kind !== "FACTORY")
      throw new Error("تقدر تبعت لفرعك أو للمصنع بس");
    if (branchId && a.role === "ADMIN" && a.branchId && branchId !== a.branchId
        && targetBranch?.kind !== "FACTORY")
      throw new Error("المدير المربوط بفرع يبعت لفرعه أو للمصنع بس");
    const priority = input.priority === "URGENT" ? "URGENT" : "NORMAL";
    if (priority === "URGENT" && !branchId && !input.assigneeId) throw new Error("العاجل لازم يروح لفرع أو شخص بعينه — مش للكل");
    if (input.assigneeId) {
      const assignee = await db.user.findFirst({ where: { id: input.assigneeId, active: true } });
      if (!assignee) throw new Error("المسؤول مش موجود");
      if (branchId && assignee.branchId && assignee.branchId !== branchId
          && assignee.role !== "OWNER" && assignee.role !== "ADMIN")
        throw new Error("المسؤول مش من فرع الرسالة");
      if (a.role !== "OWNER" && a.role !== "ADMIN" && assignee.branchId
          && a.branchId && assignee.branchId !== a.branchId && assignee.role !== "FACTORY")
        throw new Error("تقدر تكلّف حد من فرعك أو المصنع أو الإدارة بس");
    }
    const channel = kind === "ANNOUNCE" ? "ALL"
      : targetBranch?.kind === "FACTORY" ? "FACTORY"
      : branchId ? "BRANCH" : "MANAGEMENT";
    await db.$transaction(async (tx) => {
      const m = await tx.workMessage.create({ data: { channel, kind, priority, title, body, branchId, createdById: a.id, assigneeId: input.assigneeId || null } });
      await writeAudit(tx as never, { actorId: a.id, action: "message.create", entity: "WorkMessage", entityId: m.id, summary: `${a.name} بعت: ${title}` });
    });
    return "اتبعتت جوه السيستم";
  });
}
export async function messageAckAction(id: string) {
  return run(async (a) => {
    const m = await db.workMessage.findUnique({ where: { id } });
    if (!m || m.status === "DONE") throw new Error("الرسالة مش متاحة");
    const visible = a.role === "OWNER" || (a.role === "ADMIN" && (!a.branchId || m.branchId === a.branchId || !m.branchId))
      || m.channel === "ALL" || m.assigneeId === a.id || m.createdById === a.id
      || (!!m.branchId && m.branchId === a.branchId);
    if (!visible) throw new Error("الرسالة دي مش ليك");
    await db.$transaction(async (tx) => {
      // تأكيد لكل شخص لوحده + انتقال حالة مشروط ما بيخطفش تأكيد غيره
      await tx.messageAck.upsert({
        where: { messageId_userId: { messageId: id, userId: a.id } },
        create: { messageId: id, userId: a.id }, update: {} });
      await tx.workMessage.updateMany({
        where: { id, status: "OPEN" },
        data: { status: "ACKED", ackedById: a.id, ackedAt: new Date() } });
    });
    return "اتسجل إنك شفتها";
  });
}
export async function messageDoneAction(id: string) {
  return run(async (a) => {
    const m = await db.workMessage.findUnique({ where: { id } });
    if (!m) throw new Error("الرسالة مش موجودة");
    if (m.status === "DONE") throw new Error("الرسالة مقفولة أصلًا");
    if (a.role !== "OWNER" && a.role !== "ADMIN" && m.assigneeId !== a.id && m.createdById !== a.id)
      throw new Error("الإغلاق للمسؤول أو اللي بعت أو المدير");
    if (a.role === "ADMIN" && a.branchId && m.branchId && m.branchId !== a.branchId
        && m.assigneeId !== a.id && m.createdById !== a.id)
      throw new Error("الرسالة دي من فرع تاني");
    await db.$transaction(async (tx) => {
      const claim = await tx.workMessage.updateMany({
        where: { id, status: { not: "DONE" } },
        data: { status: "DONE", doneAt: new Date(), doneById: a.id } });
      if (claim.count !== 1) throw new Error("الرسالة اتقفلت في نفس اللحظة");
      await writeAudit(tx as never, { actorId: a.id, action: "message.done", entity: "WorkMessage", entityId: id, summary: `${a.name} قفل: ${m.title}` });
    });
    return "اتقفلت";
  });
}

/* ---------------- إلغاء تورتة / موردين / كتالوج ---------------- */
export async function cakeCancelAction(id: string, input: {
  refundPiasters: number; reason: string; refundMethod?: string;
  idempotencyKey?: string; managerToken?: string; stepUpToken?: string;
}) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    await requireStepUp(a.id, "cake-cancel", input.stepUpToken,
      { sessionId: a.sessionId, amountPiasters: input.refundPiasters, entityId: id });
    const approval = await managerApproval(a.id, input.managerToken,
      { sessionId: a.sessionId, amountPiasters: input.refundPiasters, entityId: id,
        payloadHash: managerApprovalHash("cake.cancel", {
          orderId: id, refundPiasters: input.refundPiasters,
          refundMethod: input.refundMethod ?? null, reason: input.reason }) });
    await svc.cancelCakeOrder(db, a, id, { ...input, ...approval });
    return "اتلغى الطلب واتسجل الرد"; });
}
export async function supplierPayAction(input: { supplierId: string; amountPiasters: number; method: string; note?: string; branchId?: string; idempotencyKey?: string; stepUpToken?: string; managerToken?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    const binding = { sessionId: a.sessionId, amountPiasters: input.amountPiasters, entityId: input.supplierId };
    await requireStepUp(a.id, "supplier-pay", input.stepUpToken, binding);
    const approval = await managerApproval(a.id, input.managerToken,
      { ...binding, payloadHash: managerApprovalHash("supplier.pay", {
        supplierId: input.supplierId, amountPiasters: input.amountPiasters,
        method: input.method, note: input.note ?? null,
        branchId: input.branchId ?? null }) });
    await svc.paySupplier(db, a, { ...input, ...approval }); return "اتسجل دفع المورد"; });
}
export async function supplierRefundAction(input: { supplierId: string; amountPiasters: number; method: string; note?: string; branchId?: string; idempotencyKey?: string; stepUpToken?: string; managerToken?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    const binding = { sessionId: a.sessionId, amountPiasters: input.amountPiasters, entityId: input.supplierId };
    await requireStepUp(a.id, "supplier-pay", input.stepUpToken, binding);
    const approval = await managerApproval(a.id, input.managerToken,
      { ...binding, payloadHash: managerApprovalHash("supplier.refund", {
        supplierId: input.supplierId, amountPiasters: input.amountPiasters,
        method: input.method, note: input.note ?? null,
        branchId: input.branchId ?? null }) });
    await svc.refundSupplier(db, a, { ...input, ...approval }); return "اتسجل استرداد المورد"; });
}
export async function productCreateAction(input: { name: string; category: string; sellBy: string; pricePiasters: number; shelfLifeDays: number; minStockQtyMilli: number; idempotencyKey?: string; stepUpToken?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    await requireStepUp(a.id, "catalog", input.stepUpToken, { sessionId: a.sessionId });
    const { stepUpToken: _t, ...rest } = input;
    const p = await svc.createProduct(db, a, rest); return `اتعمل صنف ${p.name}`; });
}
export async function supplierCreateAction(input: { name: string; phone?: string; idempotencyKey?: string; stepUpToken?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    await requireStepUp(a.id, "catalog", input.stepUpToken, { sessionId: a.sessionId });
    const { stepUpToken: _t, ...rest } = input;
    const s = await svc.createSupplier(db, a, rest); return `اتعمل مورد ${s.name}`; });
}
export async function branchCreateAction(input: { name: string; dailyTargetPiasters: number; idempotencyKey?: string; stepUpToken?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    await requireStepUp(a.id, "catalog", input.stepUpToken, { sessionId: a.sessionId });
    const { stepUpToken: _t, ...rest } = input;
    const b = await svc.createBranch(db, a, rest); return `اتعمل فرع ${b.name}`; });
}
export async function recipeCreateAction(input: { productId: string; batchLabel: string; yieldQtyMilli: number; labourPiasters: number; packagingPiasters: number; overheadPiasters: number; expectedWasteBps: number; lines: { ingredientId: string; qtyMilli: number }[]; idempotencyKey?: string; stepUpToken?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    await requireStepUp(a.id, "catalog", input.stepUpToken, { sessionId: a.sessionId, entityId: input.productId });
    const { stepUpToken: _t, ...rest } = input;
    await svc.createRecipe(db, a, rest); return "اتعملت الوصفة"; });
}

/* ---------------- فواتير أوفلاين مرفوضة (dead-letter) ---------------- */
export async function deadLetterRetryAction(id: string, stepUpToken?: string) {
  return run(async (a) => {
    await requireStepUp(a.id, "deadletter-review", stepUpToken, { sessionId: a.sessionId, entityId: id });
    const r = await svc.retryDeadLetter(db, a, id); return `اتسجلت الفاتورة ${r.sale.code}`; });
}
export async function deadLetterDiscardAction(id: string, stepUpToken?: string, note?: string) {
  return run(async (a) => {
    await requireStepUp(a.id, "deadletter-review", stepUpToken, { sessionId: a.sessionId, entityId: id });
    await svc.discardDeadLetter(db, a, id, note); return "اتستبعدت بعد المراجعة"; });
}

/* ---------------- النمو: حضور ومرتبات / توصيل / ولاء / ETA ---------------- */
export async function attendanceMarkAction(employeeId: string, status: string,
  opts?: { date?: string; lateMinutes?: number; overtimeMinutes?: number; note?: string }) {
  return run(async (a) => {
    await svc.markAttendance(db, a, { employeeId, status, ...opts });
    return "اتسجل الحضور";
  });
}
export async function payrollPayAction(employeeId: string,
  opts?: { amountPiasters?: number; method?: string; periodKey?: string; idempotencyKey?: string; stepUpToken?: string }) {
  return run(async (a) => { requireKey(opts?.idempotencyKey);
    await requireStepUp(a.id, "payroll", opts?.stepUpToken,
      { sessionId: a.sessionId, entityId: employeeId, amountPiasters: opts?.amountPiasters });
    const { stepUpToken: _t, ...rest } = opts ?? {};
    const r = await svc.payPayroll(db, a, { employeeId, ...rest });
    return r.remainingPiasters > 0
      ? `اتدفع جزء من المرتب — باقي ${(r.remainingPiasters / 100).toFixed(0)} جنيه`
      : "اتصرف المرتب كامل";
  });
}
export async function deliveryCreateAction(input: {
  branchId: string; customerName: string; phone: string; address: string;
  productId?: string; qtyMilli?: number;
  lines?: { productId: string; qtyMilli: number }[];
  channel?: string; deliveryFeePiasters?: number; paymentMethod?: string;
  note?: string; idempotencyKey?: string; prepaidPiasters?: number;
}) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    const lines = input.lines?.length ? input.lines
      : input.productId && input.qtyMilli ? [{ productId: input.productId, qtyMilli: input.qtyMilli }] : [];
    const r = await svc.createDeliveryOrder(db, a, { ...input, lines });
    return r.duplicate ? `الطلب ${r.order.code} موجود أصلًا` : `اتعمل طلب ${r.order.code}`;
  });
}
export async function deliveryAdvanceAction(id: string,
  opts?: { collectedPiasters?: number }) {
  return run(async (a) => {
    const o = await svc.advanceDeliveryOrder(db, a, id, opts);
    if (o.status === "DELIVERED")
      return o.shortPiasters > 0
        ? `اتسلّم — ناقص ${(o.shortPiasters / 100).toFixed(0)} جنيه مستحق عند العميل`
        : "اتسلّم واتقبضت قيمته";
    return { PREPARING: "الطلب بيتحضّر", OUT_FOR_DELIVERY: "الطلب خرج للتوصيل" }[o.status]
      ?? "اتقدّم الطلب";
  });
}
export async function loyaltyRedeemAction(customerId: string, points: number, idempotencyKey?: string) {
  return run(async (a) => { requireKey(idempotencyKey);
    const r = await svc.redeemLoyalty(db, a, { customerId, points, idempotencyKey });
    return `اتستبدلت النقاط بـ${(r.valuePiasters / 100).toFixed(0)} جنيه رصيد للعميل`;
  });
}
/** من غير مدخلات: تجهيز جماعي لأحدث فواتير/طلبات من غير مستند.
 *  التجهيز مش إرسال — الحالة بتقول بصدق إيه الناقص. */
export async function etaQueueAction(input?: {
  saleId?: string; deliveryOrderId?: string; kind?: string;
  receiverName?: string; receiverTaxId?: string; stepUpToken?: string;
}) {
  return run(async (a) => {
    await requireStepUp(a.id, "eta", input?.stepUpToken, { sessionId: a.sessionId });
    if (input?.saleId || input?.deliveryOrderId) {
      const r = await svc.queueEtaDocument(db, a, input);
      return r.duplicate ? `المستند ${r.document.code} في الطابور أصلًا`
        : `اتجهّز ${r.document.code} في الطابور — لسه ما اتبعتش للمصلحة`;
    }
    const r = await svc.queueEtaBacklog(db, a);
    return r.queued ? `اتجهّز ${r.queued} مستند في الطابور — لسه ما اتبعتوش للمصلحة`
      : "مفيش فواتير جديدة محتاجة تجهيز";
  });
}
export async function etaRetryAction(id: string,
  correction?: { receiverName?: string; receiverTaxId?: string; stepUpToken?: string }) {
  return run(async (a) => {
    await requireStepUp(a.id, "eta", correction?.stepUpToken, { sessionId: a.sessionId, entityId: id });
    const { stepUpToken: _t, ...rest } = correction ?? {};
    const d = await svc.retryEtaDocument(db, a, id, rest);
    return d.status === "READY" ? "المستند جاهز للإرسال — لسه ما اتبعتش"
      : `المستند لسه مستني: ${d.lastError ?? "بيانات ETA"}`;
  });
}

/* ---------------- إنشاء تشغيلي / إلغاء توصيل / طابور ETA ---------------- */
export async function employeeCreateAction(input: {
  name: string; role: string; branchId?: string; monthlyPiasters: number;
  restWeekday?: number; phone?: string; userId?: string; hiredAt?: string;
  idempotencyKey?: string; stepUpToken?: string;
}) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    await requireStepUp(a.id, "users", input.stepUpToken, { sessionId: a.sessionId });
    const { stepUpToken: _t, ...rest } = input;
    const e = await svc.createEmployee(db, a, rest);
    return `اتعمل موظف ${e.name} (${e.code})`; });
}
export async function employeeTerminateAction(id: string, stepUpToken?: string) {
  return run(async (a) => {
    await requireStepUp(a.id, "users", stepUpToken, { sessionId: a.sessionId, entityId: id });
    const e = await svc.terminateEmployee(db, a, id);
    return `انتهت خدمة ${e.name} — مرتبه الأخير المستحق بيتصرف عادي`; });
}
export async function employeeUpdateAction(id: string, input: {
  name?: string; role?: string; branchId?: string | null; monthlyPiasters?: number;
  restWeekday?: number; phone?: string | null; active?: boolean; stepUpToken?: string;
}) {
  return run(async (a) => {
    await requireStepUp(a.id, "users", input.stepUpToken, { sessionId: a.sessionId, entityId: id });
    const { stepUpToken: _t, ...rest } = input;
    const e = await svc.updateEmployee(db, a, id, rest);
    return input.active === true ? `اتفعّل ${e.name} من جديد` : `اتعدّل موظف ${e.name}`; });
}
export async function payrollAdvanceAction(input: {
  employeeId: string; amountPiasters: number; periodKey?: string; note?: string;
  method?: string; idempotencyKey?: string; stepUpToken?: string;
}) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    await requireStepUp(a.id, "payroll", input.stepUpToken,
      { sessionId: a.sessionId, entityId: input.employeeId, amountPiasters: input.amountPiasters });
    const { stepUpToken: _t, ...rest } = input;
    await svc.createPayrollAdvance(db, a, rest);
    return "اتسجلت السلفة على مرتب الفترة"; });
}
export async function ingredientCreateAction(input: {
  name: string; baseUnit: string; costPiastersPerUnit: number; minStockQtyMilli?: number;
  idempotencyKey?: string; stepUpToken?: string;
}) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    await requireStepUp(a.id, "catalog", input.stepUpToken, { sessionId: a.sessionId });
    const { stepUpToken: _t, ...rest } = input;
    const i = await svc.createIngredient(db, a, rest);
    return `اتعملت خامة ${i.name}`; });
}
export async function customerCreateAction(input: {
  name: string; phone: string; address?: string; branchId?: string; idempotencyKey?: string;
}) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    const c = await svc.createCustomer(db, a, input);
    return `اتعمل عميل ${c.name}`; });
}
export async function deliveryCancelAction(id: string, reason?: string) {
  return run(async (a) => { const o = await svc.cancelDeliveryOrder(db, a, id, reason);
    return `اتلغى طلب ${o.code}`; });
}
/** إعادة تجهيز طابور ETA الجماعية: QUEUED الأقدم الأول. */
export async function etaRetryQueueAction(limit = 50, stepUpToken?: string) {
  return run(async (a) => {
    await requireStepUp(a.id, "eta", stepUpToken, { sessionId: a.sessionId });
    const r = await svc.retryEtaQueue(db, a, limit, true); // زرار يدوي = إعادة فورية
    return r.retried
      ? `اتعاد تجهيز ${r.retried} مستند: ${r.ready} جاهز للإرسال و${r.queued} لسه مستني و${r.failed} فشل — لسه ما اتبعتش حاجة للمصلحة`
      : "طابور ETA فاضي — مفيش مستندات مستنية";
  });
}
export async function ingredientDisposeAction(input: { branchId: string; ingredientId: string; qtyMilli: number; reason: string; stepUpToken?: string; managerToken?: string ; idempotencyKey?: string }) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    await requireStepUp(a.id, "waste-record", input.stepUpToken, { sessionId: a.sessionId, entityId: input.ingredientId });
    const approval = await managerApproval(a.id, input.managerToken,
      { sessionId: a.sessionId, entityId: input.ingredientId,
        payloadHash: managerApprovalHash("ingredient.dispose", {
          branchId: input.branchId, ingredientId: input.ingredientId,
          qtyMilli: input.qtyMilli, reason: input.reason }) });
    await svc.disposeIngredient(db, a, { ...input, ...approval }); return "اتعدم الخامة واتسجلت هالك"; });
}

/* ---------------- درج / مرتجع شراء وتوصيل / تسوية تحويل ---------------- */
export async function drawerCashOutAction(input: {
  branchId: string; kind: "DEPOSIT" | "DRAWING"; amountPiasters: number;
  note?: string; idempotencyKey?: string; managerToken?: string; stepUpToken?: string;
}) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    await requireStepUp(a.id, "drawer", input.stepUpToken,
      { sessionId: a.sessionId, amountPiasters: input.amountPiasters, entityId: input.branchId });
    const approval = await managerApproval(a.id, input.managerToken,
      { sessionId: a.sessionId, amountPiasters: input.amountPiasters, entityId: input.branchId,
        payloadHash: managerApprovalHash("drawer.cashOut", {
          branchId: input.branchId, kind: input.kind,
          amountPiasters: input.amountPiasters, note: input.note ?? null }) });
    const r = await svc.drawerCashOut(db, a, { ...input, ...approval });
    return r.duplicate ? "الحركة متسجلة أصلًا"
      : input.kind === "DEPOSIT" ? "اتسجل إيداع الدرج" : "اتسجلت المسحوبات";
  });
}
export async function purchaseReturnAction(input: {
  purchaseId: string; lines: { ingredientId: string; qtyMilli: number }[];
  reason?: string; idempotencyKey?: string; stepUpToken?: string;
}) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    await requireStepUp(a.id, "purchase", input.stepUpToken, { sessionId: a.sessionId, entityId: input.purchaseId });
    const { stepUpToken: _t, ...rest } = input;
    const p = await svc.returnPurchase(db, a, rest);
    return `اتسجل مرتجع شراء ${p.code}`;
  });
}
export async function purchaseCancelAction(id: string, reason?: string, stepUpToken?: string) {
  return run(async (a) => {
    await requireStepUp(a.id, "purchase", stepUpToken, { sessionId: a.sessionId, entityId: id });
    const p = await svc.cancelPurchase(db, a, id, reason);
    return `اتلغى شراء ${p.code} والبضاعة رجعت`;
  });
}
export async function deliveryReturnAction(id: string, input?: {
  reason?: string; refundMethod?: string; idempotencyKey?: string; managerToken?: string;
}) {
  return run(async (a) => { requireKey(input?.idempotencyKey);
    const order = await db.deliveryOrder.findUnique({ where: { id },
      select: { totalPiasters: true, paidPiasters: true } });
    const approval = await managerApproval(a.id, input?.managerToken,
      { sessionId: a.sessionId, entityId: id, amountPiasters: order?.paidPiasters,
        payloadHash: managerApprovalHash("delivery.return", {
          orderId: id, reason: input?.reason ?? null,
          refundMethod: input?.refundMethod ?? null,
          amountPiasters: order?.paidPiasters ?? null }) });
    const o = await svc.returnDeliveryOrder(db, a, id, { ...input, ...approval });
    return `اتسجل مرتجع توصيل ${o.code}`;
  });
}
export async function conversionSettleAction(input: {
  amountPiasters: number; method?: string; branchId?: string; idempotencyKey?: string; stepUpToken?: string;
}) {
  return run(async (a) => { requireKey(input.idempotencyKey);
    await requireStepUp(a.id, "expense", input.stepUpToken,
      { sessionId: a.sessionId, amountPiasters: input.amountPiasters, entityId: input.branchId });
    const { stepUpToken: _t, ...rest } = input;
    const r = await svc.settleConversionAccrual(db, a, rest);
    return r.duplicate ? "التسوية متسجلة أصلًا" : "اتسددت تكاليف الإنتاج المستحقة";
  });
}
