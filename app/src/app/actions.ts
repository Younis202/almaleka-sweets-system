"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { db, dbReady } from "@/lib/infra/db";
import {
  clearLoginFailures, createSession, currentUser, destroySession, hashPin,
  loginRateLimited, pinGateBlocked, recordLoginFailure, verifyPin, weakPin,
  createStepUpGrant, consumeStepUpGrant, consumeStepUpGrantApprover, assertNotDemoInProduction,
} from "@/lib/infra/auth";
import * as svc from "@/lib/infra/services";
import { writeAudit } from "@/lib/infra/audit";
import { assertCan, canManageUser, ROLES } from "@/lib/domain/core";

export type ActionResult = { ok: true; message?: string; token?: string } | { ok: false; error: string };
const fail = (e: unknown): ActionResult => ({ ok: false, error: e instanceof Error ? e.message : "حصل خطأ" });

async function actor() {
  const user = await currentUser();
  if (!user) throw new Error("لازم تسجل دخول الأول");
  if (pinGateBlocked(user)) throw new Error("غيّر الرقم المؤقت الأول");
  return user;
}
async function run(fn: (a: Awaited<ReturnType<typeof actor>>) => Promise<string | void>): Promise<ActionResult> {
  try {
    await dbReady();
    const message = await fn(await actor());
    revalidatePath("/");
    return { ok: true, message: message ?? undefined };
  } catch (e) { return fail(e); }
}

/* ---------------- الدخول ---------------- */
export async function loginAction(identifier: string, pin: string): Promise<ActionResult> {
  try {
    assertNotDemoInProduction();
    await dbReady();
    const id = String(identifier ?? "").trim().slice(0, 80);
    const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    const key = `login:${id.toLowerCase()}:${ip}`;
    if ((await loginRateLimited(key)) || (await loginRateLimited(`login:${id.toLowerCase()}`)))
      return { ok: false, error: "محاولات كتير غلط — استنى ١٠ دقايق" };
    const user = id ? await db.user.findFirst({ where: { active: true, OR: [{ loginCode: id.toLowerCase() }, { name: id }] } }) : null;
    // تحقق وهمي لو المستخدم مش موجود عشان التوقيت ما يكشفش وجوده
    const pinOk = user ? verifyPin(pin, user.pinHash) : (verifyPin(pin || "0000", DUMMY_PIN_HASH), false);
    if (!user || typeof pin !== "string" || pin.length > 8 || !pinOk) {
      await recordLoginFailure(key); await recordLoginFailure(`login:${id.toLowerCase()}`);
      return { ok: false, error: "الكود أو الرقم السري غلط" };
    }
    await clearLoginFailures(key); await clearLoginFailures(`login:${id.toLowerCase()}`);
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
    if (weakPin(newPin, user.role)) return { ok: false, error: user.role === "OWNER" || user.role === "ADMIN" ? "المالك والمدير رقمهم ٦ أرقام على الأقل ومش متسلسل ولا مكرر" : "الرقم الجديد ضعيف — اختار رقم مش متسلسل ولا مكرر" };
    const key = `pin:${user.id}`;
    if (await loginRateLimited(key)) return { ok: false, error: "محاولات كتير غلط — استنى ١٠ دقايق" };
    const row = await db.user.findUnique({ where: { id: user.id } });
    if (!row || !verifyPin(currentPin, row.pinHash)) { await recordLoginFailure(key); return { ok: false, error: "الرقم الحالي غلط" }; }
    await clearLoginFailures(key);
    const others = await db.user.findMany({ where: { id: { not: user.id } }, select: { pinHash: true } });
    if (others.some((o) => verifyPin(newPin, o.pinHash))) return { ok: false, error: "الرقم ده مستخدم — اختار غيره" };
    if (currentPin === newPin) return { ok: false, error: "الرقم الجديد هو نفسه الحالي" };
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { pinHash: hashPin(newPin), mustChangePin: false } });
      // إلغاء كل الجلسات التانية بعد تغيير الرقم (الجلسة الحالية بتفضل بمعرفها في الكوكي —
      // بنلغي الكل ونعمل جلسة جديدة تحت بعد الـtransaction)
      await writeAudit(tx as never, { actorId: user.id, action: "auth.changePin", entity: "User", entityId: user.id, summary: `${user.name} غيّر رقمه السري` });
    });
    await db.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await createSession(user.id, (await headers()).get("user-agent"));
    revalidatePath("/");
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function verifyPinAction(pin: string, action = "voice"): Promise<ActionResult> {
  const user = await currentUser();
  if (!user) return { ok: false, error: "لازم تسجل دخول الأول" };
  if (pinGateBlocked(user)) return { ok: false, error: "غيّر الرقم المؤقت الأول" };
  // قائمة بيضاء: الرقم الشخصي ما يصنعش موافقة خصم مدير أبدًا.
  if (!["voice", "production", "transfer-approve", "cake-advance", "transfer-receive", "waste-record", "cake-deliver"].includes(action))
    return { ok: false, error: "عملية تأكيد مش معروفة" };
  const key = `pin:${user.id}`;
  if (await loginRateLimited(key)) return { ok: false, error: "محاولات كتير غلط — استنى ١٠ دقايق" };
  const row = await db.user.findUnique({ where: { id: user.id } });
  const ok = !!row && typeof pin === "string" && pin.length <= 8 && verifyPin(pin, row.pinHash);
  if (!ok) { await recordLoginFailure(key); return { ok: false, error: "الرقم السري غلط" }; }
  await clearLoginFailures(key);
  const token = await createStepUpGrant(user.id, String(action).slice(0, 40));
  return { ok: true, token };
}
async function requireStepUp(userId: string, action: string, token?: string) {
  if (!(await consumeStepUpGrant(userId, action, token)))
    throw new Error("محتاج تأكيد بالرقم السري للعملية دي");
}
/** موافقة مدير اختيارية من الواجهة: التوكن بيتحول لاسم المدير الموافق،
 *  والخدمة هي اللي تقرر لو المبلغ فوق الحد أصلًا. */
async function managerApproval(userId: string, token?: string) {
  if (!token) return { managerApproved: false, managerId: undefined as string | undefined };
  const approver = await consumeStepUpGrantApprover(userId, "manager-approve", token);
  if (!approver) throw new Error("موافقة المدير انتهت أو مش سليمة — دخّل رقمه تاني");
  return { managerApproved: true, managerId: approver };
}
/* ---------------- العمليات ---------------- */
export async function productionAction(input: { recipeId: string; branchId: string; batchCount: number; actualQtyMilli: number; wasteReason?: string; stepUpToken?: string }) {
  return run(async (a) => { await requireStepUp(a.id, "production", input.stepUpToken);
    const b = await svc.createProductionBatch(db, a, input); return `اتسجلت ${b.code}`; });
}
export async function transferCreateAction(input: { fromBranchId: string; toBranchId: string; note?: string; lines: { productId: string; qtyMilli: number }[] }) {
  return run(async (a) => { const t = await svc.createTransfer(db, a, input); return `اتعمل ${t.code} ومستني اعتماد`; });
}
export async function transferApproveAction(id: string, stepUpToken?: string) {
  return run(async (a) => { await requireStepUp(a.id, "transfer-approve", stepUpToken);
    await svc.approveTransfer(db, a, id); return "اتعتمد واتحرّك"; });
}
export async function transferResolveDiffAction(id: string) {
  return run(async (a) => { await svc.resolveTransferDiff(db, a, id); return "الفرق اتقبل والتحويل اتقفل"; });
}
export async function transferReceiveAction(id: string, received?: { lineId: string; receivedQtyMilli: number }[], stepUpToken?: string) {
  return run(async (a) => { await requireStepUp(a.id, "transfer-receive", stepUpToken);
    const t = await svc.receiveTransfer(db, a, id, received); return t.status === "RECEIVED_DIFF" ? "اتستلم بفرق" : "اتستلم مطابق"; });
}
export async function cakeCreateAction(input: {
  customerName: string; customerPhone: string; description: string; inscription?: string;
  branchId: string; pickupAt: string; totalPiasters: number; depositPiasters: number;
}) {
  return run(async (a) => {
    const o = await svc.createCakeOrder(db, a, { ...input, pickupAt: new Date(input.pickupAt) });
    return `اتسجل ${o.code}`;
  });
}
export async function cakeAdvanceAction(id: string, stepUpToken?: string) {
  return run(async (a) => { await requireStepUp(a.id, "cake-advance", stepUpToken);
    await svc.advanceCakeOrder(db, a, id); return "اتقدّم الطلب"; });
}
export async function cakeCollectAction(id: string, stepUpToken?: string) {
  return run(async (a) => { await requireStepUp(a.id, "cake-deliver", stepUpToken);
    await svc.collectCakeBalance(db, a, id); return "اتسلّم واتقبض الباقي"; });
}
export async function shiftOpenAction(input: { branchId: string; openingCashPiasters: number }) {
  return run(async (a) => { await svc.openShift(db, a, input); return "الوردية اتفتحت"; });
}
export async function shiftCloseAction(input: { shiftId: string; countedCashPiasters: number }) {
  return run(async (a) => {
    const s = await svc.closeShift(db, a, input);
    return `اتقفلت — الفرق ${((s.variancePiasters ?? 0) / 100).toFixed(0)} جنيه`;
  });
}
export async function wasteAction(input: { branchId: string; productId?: string; ingredientId?: string; qtyMilli: number; reason: string; stepUpToken?: string; managerToken?: string }) {
  return run(async (a) => { await requireStepUp(a.id, "waste-record", input.stepUpToken);
    const approval = await managerApproval(a.id, input.managerToken);
    await svc.wasteInventory(db, a, { ...input, ...approval }); return "اتسجل الهالك"; });
}
export async function adjustAction(input: { branchId: string; productId?: string; ingredientId?: string; deltaQtyMilli: number; reason: string; unitCostPiasters?: number; expiresAt?: string }) {
  return run(async (a) => { await svc.adjustInventory(db, a, input); return "اتعملت التسوية"; });
}
export async function expenseAction(input: { branchId?: string; category: string; amountPiasters: number; note?: string; managerToken?: string }) {
  return run(async (a) => { const approval = await managerApproval(a.id, input.managerToken);
    await svc.createExpense(db, a, { ...input, ...approval }); return "اتسجل المصروف"; });
}
export async function purchaseAction(input: { supplierId: string; branchId: string; lines: { ingredientId: string; qtyMilli: number; unitCostPiasters: number; expiresAt?: string }[] }) {
  return run(async (a) => { const p = await svc.createPurchase(db, a, input); return `اتسجل ${p.code} ودخل المخزن`; });
}

/* ---------------- إعدادات ومستخدمون وأسعار ---------------- */
export async function settingAction(key: string, value: string) {
  return run(async (a) => {
    assertCan(a.role, "settings.manage");
    const ALLOWED = new Set(["wasteLimitBps", "eta.taxId", "eta.branchCode", "eta.activityCode", "eta.cert"]);
    if (!ALLOWED.has(key)) throw new Error("إعداد مش معروف");
    if (typeof value !== "string" || value.length > 64) throw new Error("قيمة الإعداد طويلة");
    if (key === "eta.cert" && !["0", "1"].includes(value)) throw new Error("قيمة الشهادة غلط");
    if (key === "wasteLimitBps" && !/^\d{1,5}$/.test(value)) throw new Error("حد الهالك غلط");
    if (key === "eta.taxId" && value && !/^\d{9}$/.test(value)) throw new Error("رقم التسجيل الضريبي ٩ أرقام");
    if ((key === "eta.branchCode" || key === "eta.activityCode") && value && !/^\d{1,10}$/.test(value)) throw new Error("الكود أرقام بس");
    await db.$transaction(async (tx) => {
      await tx.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
      // ما نكتبش قيمة الإعداد في التدقيق (بيانات ضريبية) — المفتاح بس
      await writeAudit(tx as never, { actorId: a.id, action: "settings.update", entity: "Setting", entityId: key, summary: `اتحدّث ${{ wasteLimitBps: "حد الهالك", "eta.taxId": "رقم التسجيل الضريبي", "eta.branchCode": "كود فرع الفاتورة الإلكترونية", "eta.activityCode": "كود نشاط الفاتورة الإلكترونية", "eta.cert": "حالة الشهادة الرقمية" }[key] ?? "إعداد"}` });
    });
    return "اتحفظ الإعداد";
  });
}
export async function userCreateAction(input: { name: string; role: string; branchId?: string; pin: string }) {
  return run(async (a) => {
    assertCan(a.role, "users.manage");
    if (!(ROLES as string[]).includes(input.role)) throw new Error("الدور مش معروف");
    if (!canManageUser(a.role, input.role)) throw new Error("المدير يعمل كاشير ومصنع بس — المالك والمديرين من المالك");
    if (!input.name?.trim() || input.name.length > 80) throw new Error("الاسم مش سليم");
    if ((input.role === "CASHIER" || input.role === "FACTORY") && !input.branchId) throw new Error("الكاشير والمصنع لازم يتربطوا بفرع");
    if (weakPin(input.pin, input.role)) throw new Error(input.role === "OWNER" || input.role === "ADMIN" ? "رقم المالك والمدير ٦ أرقام على الأقل" : "الرقم المؤقت ضعيف — اختار رقم مش متسلسل ولا مكرر");
    const all = await db.user.findMany({ select: { pinHash: true } });
    if (all.some((o) => verifyPin(input.pin, o.pinHash))) throw new Error("الرقم ده مستخدم — اختار غيره");
    if (input.branchId && !(await db.branch.findUnique({ where: { id: input.branchId } }))) throw new Error("الفرع مش موجود");
    await db.$transaction(async (tx) => {
      const { randomBytes } = await import("node:crypto");
      const u = await tx.user.create({
        data: { name: input.name.trim(), loginCode: "u" + randomBytes(4).toString("hex"), role: input.role, branchId: input.branchId || null, pinHash: hashPin(input.pin), mustChangePin: true },
      });
      await writeAudit(tx as never, { actorId: a.id, action: "users.create", entity: "User", entityId: u.id, summary: `اتعمل مستخدم ${input.name} (${input.role}) برقم مؤقت` });
    });
    return "اتعمل المستخدم — هيغيّر رقمه أول دخول";
  });
}
export async function userToggleAction(id: string, active: boolean) {
  return run(async (a) => {
    assertCan(a.role, "users.manage");
    if (id === a.id && !active) throw new Error("ما تقدرش توقف نفسك");
    const target = await db.user.findUnique({ where: { id } });
    if (!target) throw new Error("المستخدم مش موجود");
    if (!canManageUser(a.role, target.role)) throw new Error("المدير يوقف الكاشير والمصنع بس");
    if (!active && target.role === "OWNER" && (await db.user.count({ where: { role: "OWNER", active: true } })) <= 1) throw new Error("ده آخر مالك نشط");
    await db.$transaction(async (tx) => {
      const u = await tx.user.update({ where: { id }, data: { active } });
      if (!active) await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await writeAudit(tx as never, { actorId: a.id, action: active ? "users.activate" : "users.deactivate", entity: "User", entityId: id, summary: `${u.name} ${active ? "اتفعّل" : "اتوقف"}` });
    });
    return active ? "اتفعّل" : "اتوقف واتلغت جلساته";
  });
}
export async function userResetPinAction(id: string, pin: string) {
  return run(async (a) => {
    assertCan(a.role, "users.manage");
    const target = await db.user.findUnique({ where: { id } });
    if (target && weakPin(pin, target.role)) throw new Error(target.role === "OWNER" || target.role === "ADMIN" ? "رقم المالك والمدير ٦ أرقام على الأقل" : "الرقم المؤقت ضعيف");
    if (!target) throw new Error("المستخدم مش موجود");
    if (!canManageUser(a.role, target.role)) throw new Error("المدير يصفّر رقم الكاشير والمصنع بس");
    const others = await db.user.findMany({ where: { id: { not: id } }, select: { pinHash: true } });
    if (others.some((o) => verifyPin(pin, o.pinHash))) throw new Error("الرقم ده مستخدم — اختار غيره");
    await db.$transaction(async (tx) => {
      const u = await tx.user.update({ where: { id }, data: { pinHash: hashPin(pin), mustChangePin: true } });
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await writeAudit(tx as never, { actorId: a.id, action: "users.resetPin", entity: "User", entityId: id, summary: `اتصفّر رقم ${u.name} — هيغيّره أول دخول` });
    });
    return "اتصفّر الرقم";
  });
}
export async function productPriceAction(id: string, pricePiasters: number) {
  return run(async (a) => {
    assertCan(a.role, "product.manage");
    if (!Number.isInteger(pricePiasters) || pricePiasters <= 0) throw new Error("السعر لازم يكون أكبر من صفر");
    await db.$transaction(async (tx) => {
      const p = await tx.product.update({ where: { id }, data: { pricePiasters } });
      await writeAudit(tx as never, { actorId: a.id, action: "product.price", entity: "Product", entityId: id, summary: `سعر ${p.name} بقى ${pricePiasters / 100} ج` });
    });
    return "اتحدّث السعر";
  });
}
export async function branchTargetAction(id: string, targetPiasters: number) {
  return run(async (a) => {
    assertCan(a.role, "settings.manage");
    if (!Number.isInteger(targetPiasters) || targetPiasters < 0) throw new Error("الهدف مش سليم");
    await db.$transaction(async (tx) => {
      const b = await tx.branch.update({ where: { id }, data: { dailyTargetPiasters: targetPiasters } });
      await writeAudit(tx as never, { actorId: a.id, action: "branch.target", entity: "Branch", entityId: id, summary: `هدف ${b.name} اليومي بقى ${targetPiasters / 100} ج` });
    });
    return "اتحدّث الهدف";
  });
}

/* ---------------- جهاز الكاشير + خصوصية الزباين ---------------- */
export async function registerDeviceKeyAction(publicJwk: string): Promise<ActionResult> {
  try {
    const user = await actor();
    const jwk = JSON.parse(publicJwk);
    if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.x || !jwk.y) return { ok: false, error: "مفتاح الجهاز مش سليم" };
    const existing = await db.deviceKey.findFirst({ where: { userId: user.id, publicJwk, revokedAt: null } });
    if (existing) return { ok: true, token: existing.id };
    const k = await db.deviceKey.create({ data: { userId: user.id, publicJwk } });
    return { ok: true, token: k.id };
  } catch (e) { return fail(e); }
}
export async function anonymizeOldPhonesAction(retentionDays = 180) {
  return run(async (a) => {
    assertCan(a.role, "settings.manage");
    const days = Math.min(3650, Math.max(30, Math.floor(retentionDays) || 180));
    const cutoff = new Date(Date.now() - days * 86400_000);
    const r = await db.cakeOrder.updateMany({
      where: { status: { in: ["DELIVERED", "CANCELLED"] }, pickupAt: { lt: cutoff }, customerPhone: { not: "محذوف" } },
      data: { customerPhone: "محذوف" },
    });
    await db.$transaction(async (tx) => {
      await writeAudit(tx as never, { actorId: a.id, action: "privacy.anonymizePhones", entity: "CakeOrder", summary: `اتحذفت أرقام ${r.count} طلب أقدم من ${days} يوم` });
    });
    return `اتحذفت أرقام ${r.count} طلب قديم`;
  });
}

/* ---------------- خصم بموافقة مدير / مرتجع / تعليق ---------------- */
export async function verifyManagerPinAction(pin: string, purpose = "sale-discount"): Promise<ActionResult> {
  const user = await currentUser();
  if (!user) return { ok: false, error: "لازم تسجل دخول الأول" };
  if (pinGateBlocked(user)) return { ok: false, error: "غيّر الرقم المؤقت الأول" };
  const key = `mgrpin:${user.id}`;
  if (await loginRateLimited(key)) return { ok: false, error: "محاولات كتير غلط — استنى ١٠ دقايق" };
  if (!["sale-discount", "manager-approve"].includes(purpose))
    return { ok: false, error: "عملية موافقة مش معروفة" };
  // البائع ما يعتمدش لنفسه أبدًا — حتى لو هو مدير بيبيع على الكاونتر.
  const managers = await db.user.findMany({ where: { active: true, mustChangePin: false,
    role: { in: ["OWNER", "ADMIN"] }, id: { not: user.id } } });
  if (!managers.length) return { ok: false, error: "مفيش مدير تاني برقم مبدّل يعتمد — الموافقة الذاتية ممنوعة" };
  const manager = typeof pin === "string" && pin.length <= 8
    ? managers.find((m) => verifyPin(pin, m.pinHash)) : undefined;
  if (!manager) { await recordLoginFailure(key); return { ok: false, error: "رقم المدير غلط" }; }
  await clearLoginFailures(key);
  const token = await createStepUpGrant(user.id, purpose, manager.id);
  return { ok: true, token };
}
export async function saleReturnAction(input: { saleId: string; reason: string; refundMethod?: string; idempotencyKey: string; lines: { saleLineId: string; qtyMilli: number }[]; managerToken?: string }) {
  return run(async (a) => {
    if (!input.idempotencyKey || input.idempotencyKey.length > 128) throw new Error("مفتاح عدم تكرار المرتجع ناقص");
    const approval = await managerApproval(a.id, input.managerToken);
    const r = await svc.createSaleReturn(db, a, { ...input, ...approval });
    return `اتسجل ${r.saleReturn.code} — الرد ${(r.saleReturn.totalPiasters/100).toFixed(0)} جنيه`;
  });
}
export async function holdInvoiceAction(input: { branchId: string; label?: string; cart: Record<string, number>; discountBps?: number }) {
  return run(async (a) => { const h = await svc.holdInvoice(db, a, input); return `اتعلّقت ${h.code}`; });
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
    const kind = ["ANNOUNCE","TASK","REQUEST","ALERT","NOTE"].includes(input.kind) ? input.kind : "NOTE";
    if (kind === "ANNOUNCE" && a.role !== "OWNER" && a.role !== "ADMIN") throw new Error("الإعلان العام من المالك أو المدير بس");
    const title = String(input.title ?? "").trim().slice(0, 120);
    const body = String(input.body ?? "").trim().slice(0, 1000);
    if (title.length < 3 || body.length < 3) throw new Error("اكتب عنوان ورسالة واضحين");
    const branchId = input.branchId || null;
    // الكاشير يبعت لفرعه وللمصنع (نقص/جودة/تورتة)، والمصنع يبعت للفروع — فرع تاني لأ.
    if (branchId && a.role !== "OWNER" && a.role !== "ADMIN" && a.role !== "FACTORY" && branchId !== a.branchId) {
      const target = await db.branch.findUnique({ where: { id: branchId } });
      if (target?.kind !== "FACTORY") throw new Error("تقدر تبعت لفرعك أو للمصنع بس");
    }
    const priority = input.priority === "URGENT" ? "URGENT" : "NORMAL";
    if (priority === "URGENT" && !branchId && !input.assigneeId) throw new Error("العاجل لازم يروح لفرع أو شخص بعينه — مش للكل");
    if (input.assigneeId && !(await db.user.findFirst({ where: { id: input.assigneeId, active: true } }))) throw new Error("المسؤول مش موجود");
    if (branchId && !(await db.branch.findUnique({ where: { id: branchId } }))) throw new Error("الفرع مش موجود");
    const channel = kind === "ANNOUNCE" ? "ALL" : branchId ? "BRANCH" : "MANAGEMENT";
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
    const visible = a.role === "OWNER" || a.role === "ADMIN" || m.channel === "ALL" || m.assigneeId === a.id || m.createdById === a.id || (!!m.branchId && m.branchId === a.branchId);
    if (!visible) throw new Error("الرسالة دي مش ليك");
    await db.workMessage.update({ where: { id }, data: { status: "ACKED", ackedById: a.id, ackedAt: new Date() } });
    return "اتسجل إنك شفتها";
  });
}
export async function messageDoneAction(id: string) {
  return run(async (a) => {
    const m = await db.workMessage.findUnique({ where: { id } });
    if (!m) throw new Error("الرسالة مش موجودة");
    if (a.role !== "OWNER" && a.role !== "ADMIN" && m.assigneeId !== a.id && m.createdById !== a.id)
      throw new Error("الإغلاق للمسؤول أو اللي بعت أو المدير");
    await db.$transaction(async (tx) => {
      await tx.workMessage.update({ where: { id }, data: { status: "DONE", doneAt: new Date() } });
      await writeAudit(tx as never, { actorId: a.id, action: "message.done", entity: "WorkMessage", entityId: id, summary: `${a.name} قفل: ${m.title}` });
    });
    return "اتقفلت";
  });
}

/* ---------------- إلغاء تورتة / موردين / كتالوج ---------------- */
export async function cakeCancelAction(id: string, input: { refundPiasters: number; reason: string }) {
  return run(async (a) => { await svc.cancelCakeOrder(db, a, id, input); return "اتلغى الطلب واتسجل الرد"; });
}
export async function supplierPayAction(input: { supplierId: string; amountPiasters: number; method: string; note?: string }) {
  return run(async (a) => { await svc.paySupplier(db, a, input); return "اتسجل دفع المورد"; });
}
export async function productCreateAction(input: { name: string; category: string; sellBy: string; pricePiasters: number; shelfLifeDays: number; minStockQtyMilli: number }) {
  return run(async (a) => { const p = await svc.createProduct(db, a, input); return `اتعمل صنف ${p.name}`; });
}
export async function supplierCreateAction(input: { name: string; phone?: string }) {
  return run(async (a) => { const s = await svc.createSupplier(db, a, input); return `اتعمل مورد ${s.name}`; });
}
export async function branchCreateAction(input: { name: string; dailyTargetPiasters: number }) {
  return run(async (a) => { const b = await svc.createBranch(db, a, input); return `اتعمل فرع ${b.name}`; });
}
export async function recipeCreateAction(input: { productId: string; batchLabel: string; yieldQtyMilli: number; labourPiasters: number; packagingPiasters: number; overheadPiasters: number; expectedWasteBps: number; lines: { ingredientId: string; qtyMilli: number }[] }) {
  return run(async (a) => { await svc.createRecipe(db, a, input); return "اتعملت الوصفة"; });
}

/* ---------------- فواتير أوفلاين مرفوضة (dead-letter) ---------------- */
export async function deadLetterRetryAction(id: string) {
  return run(async (a) => { const r = await svc.retryDeadLetter(db, a, id); return `اتسجلت الفاتورة ${r.sale.code}`; });
}
export async function deadLetterDiscardAction(id: string) {
  return run(async (a) => { await svc.discardDeadLetter(db, a, id); return "اتستبعدت بعد المراجعة"; });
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
  opts?: { amountPiasters?: number; method?: string; periodKey?: string }) {
  return run(async (a) => {
    const r = await svc.payPayroll(db, a, { employeeId, ...opts });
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
  note?: string; idempotencyKey?: string;
}) {
  return run(async (a) => {
    const lines = input.lines?.length ? input.lines
      : input.productId && input.qtyMilli ? [{ productId: input.productId, qtyMilli: input.qtyMilli }] : [];
    const r = await svc.createDeliveryOrder(db, a, { ...input, lines });
    return r.duplicate ? `الطلب ${r.order.code} موجود أصلًا` : `اتعمل طلب ${r.order.code}`;
  });
}
export async function deliveryAdvanceAction(id: string) {
  return run(async (a) => {
    const o = await svc.advanceDeliveryOrder(db, a, id);
    return { PREPARING: "الطلب بيتحضّر", OUT_FOR_DELIVERY: "الطلب خرج للتوصيل",
      DELIVERED: "اتسلّم واتقبضت قيمته" }[o.status] ?? "اتقدّم الطلب";
  });
}
export async function loyaltyRedeemAction(customerId: string, points: number) {
  return run(async (a) => {
    const r = await svc.redeemLoyalty(db, a, { customerId, points });
    return `اتستبدلت النقاط بـ${(r.valuePiasters / 100).toFixed(0)} جنيه رصيد للعميل`;
  });
}
/** من غير مدخلات: تجهيز جماعي لأحدث فواتير/طلبات من غير مستند.
 *  التجهيز مش إرسال — الحالة بتقول بصدق إيه الناقص. */
export async function etaQueueAction(input?: {
  saleId?: string; deliveryOrderId?: string; kind?: string;
  receiverName?: string; receiverTaxId?: string;
}) {
  return run(async (a) => {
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
export async function etaRetryAction(id: string) {
  return run(async (a) => {
    const d = await svc.retryEtaDocument(db, a, id);
    return d.status === "READY" ? "المستند جاهز للإرسال — لسه ما اتبعتش"
      : `المستند لسه مستني: ${d.lastError ?? "بيانات ETA"}`;
  });
}

/* ---------------- إنشاء تشغيلي / إلغاء توصيل / طابور ETA ---------------- */
export async function employeeCreateAction(input: {
  name: string; role: string; branchId?: string; monthlyPiasters: number;
  restWeekday?: number; phone?: string; userId?: string;
}) {
  return run(async (a) => { const e = await svc.createEmployee(db, a, input);
    return `اتعمل موظف ${e.name} (${e.code})`; });
}
export async function payrollAdvanceAction(input: {
  employeeId: string; amountPiasters: number; periodKey?: string; note?: string;
}) {
  return run(async (a) => { await svc.createPayrollAdvance(db, a, input);
    return "اتسجلت السلفة على مرتب الفترة"; });
}
export async function ingredientCreateAction(input: {
  name: string; baseUnit: string; costPiastersPerUnit: number; minStockQtyMilli?: number;
}) {
  return run(async (a) => { const i = await svc.createIngredient(db, a, input);
    return `اتعملت خامة ${i.name}`; });
}
export async function customerCreateAction(input: {
  name: string; phone: string; address?: string; branchId?: string;
}) {
  return run(async (a) => { const c = await svc.createCustomer(db, a, input);
    return `اتعمل عميل ${c.name}`; });
}
export async function deliveryCancelAction(id: string, reason?: string) {
  return run(async (a) => { const o = await svc.cancelDeliveryOrder(db, a, id, reason);
    return `اتلغى طلب ${o.code}`; });
}
/** إعادة تجهيز طابور ETA الجماعية: QUEUED الأقدم الأول. */
export async function etaRetryQueueAction(limit = 50) {
  return run(async (a) => {
    const r = await svc.retryEtaQueue(db, a, limit);
    return r.retried
      ? `اتعاد تجهيز ${r.retried} مستند: ${r.ready} جاهز للإرسال و${r.queued} لسه مستني و${r.failed} فشل — لسه ما اتبعتش حاجة للمصلحة`
      : "طابور ETA فاضي — مفيش مستندات مستنية";
  });
}
export async function ingredientDisposeAction(input: { branchId: string; ingredientId: string; qtyMilli: number; reason: string; stepUpToken?: string; managerToken?: string }) {
  return run(async (a) => { await requireStepUp(a.id, "waste-record", input.stepUpToken);
    const approval = await managerApproval(a.id, input.managerToken);
    await svc.disposeIngredient(db, a, { ...input, ...approval }); return "اتعدم الخامة واتسجلت هالك"; });
}
