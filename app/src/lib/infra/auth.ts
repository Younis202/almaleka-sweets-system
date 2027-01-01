import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { AsyncLocalStorage } from "node:async_hooks";
import { redirect } from "next/navigation";
import { assertPinPepper, db, dbReady } from "./db";
export { assertPinPepper, pinPepperWeak } from "./db";
import { pinGateRequired, ROLES, type Role } from "@/lib/domain/core";

export interface SessionUser {
  id: string; name: string; role: Role; branchId: string | null; mustChangePin: boolean;
  sessionId?: string;
}

const tokenHash = (t: string) => createHash("sha256").update(t).digest("hex");
const COOKIE = "almaleka_session";
const SESSION_MS = 12 * 60 * 60_000;
const SESSION_IDLE_MS = 6 * 60 * 60_000;
const MAX_SESSIONS_PER_USER = 5;

// PIN: scrypt بملح لكل مستخدم (مدمج في Node، من غير اعتماد native زيادة).
export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}
export function verifyPin(pin: string, stored: string): boolean {
  try {
    if (typeof pin !== "string" || pin.length > 8) return false;
    const [, saltHex, hashHex] = stored.split("$");
    if (!saltHex || !hashHex) return false;
    const hash = scryptSync(pin, Buffer.from(saltHex, "hex"), 32, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(hashHex, "hex");
    return hash.length === expected.length && timingSafeEqual(hash, expected);
  } catch { return false; }
}
/** بصمة PIN بـHMAC بمفتاح خادم (ALMALEKA_PIN_PEPPER) — بحث التكرار
 *  وتحديد المدير بيبقوا استعلام واحد مفهرس بدل مسح كل الهاشات
 *  (oracle توقيت + حرق CPU بـscrypt على كل مستخدم). عيّن الـpepper
 *  في الإنتاج؛ من غيره قيمة محلية ثابتة (أضعف لو قاعدة البيانات اتسربت). */
export function pinFingerprint(pin: string): string {
  assertPinPepper();
  const pepper = process.env.ALMALEKA_PIN_PEPPER || "almaleka-local-pepper-set-env-in-prod";
  return createHmac("sha256", pepper).update(pin).digest("hex");
}

// حد محاولات ثابت في قاعدة البيانات: الحجز ذرّي قبل التحقق — المحاولة
// بتتحسب الأول وبعدين الرقم يتحقق، فالمحاولات المتوازية ما بتعدّيش
// الحد كلها قبل ما أول فشل يتسجل.
const WINDOW_MS = 10 * 60_000;
export const RATE_LIMIT_MAX = 5;
/** بيحجز محاولة ويرجع العدد بعد الحجز، أو null لو الحد اتعدى.
 *  العدد بيخلي القفل تصاعدي (تأخير/تنبيه عند عتبات) مش باب مقفول. */
export async function consumeRateLimitCount(key: string, max = RATE_LIMIT_MAX): Promise<number | null> {
  await dbReady();
  const now = new Date();
  for (let attempt = 0; attempt < 8; attempt++) {
    const rec = await db.rateLimit.findUnique({ where: { key } });
    if (!rec) {
      try {
        await db.rateLimit.create({ data: { key, count: 1, windowStart: now } });
        return 1;
      } catch { continue; } // حد سبقنا — أعد القراءة
    }
    if (now.getTime() - rec.windowStart.getTime() > WINDOW_MS) {
      const r = await db.rateLimit.updateMany({
        where: { key, windowStart: rec.windowStart, count: rec.count },
        data: { count: 1, windowStart: now } });
      if (r.count === 1) return 1;
      continue;
    }
    if (rec.count >= max) return null;
    const r = await db.rateLimit.updateMany({
      where: { key, windowStart: rec.windowStart, count: rec.count },
      data: { count: { increment: 1 } } });
    if (r.count === 1) return rec.count + 1;
  }
  return null; // تنافس شديد = اقفل، مش افتح
}
export async function consumeRateLimit(key: string, max = RATE_LIMIT_MAX): Promise<boolean> {
  return (await consumeRateLimitCount(key, max)) !== null;
}
/** تأخير تصاعدي لمحاولات دخول حساب واحد من أي مصدر: بعد ٨ محاولات
 *  في النافذة التأخير بيضاعف لحد ١٥ ثانية — المهاجم بيتباطأ جدًا،
 *  والمالك الصح ما بيتقفلش بره حسابه (بيستنى ثواني ويدخل). */
export function loginDelayMs(attemptsInWindow: number): number {
  if (attemptsInWindow < 8) return 0;
  return Math.min(2 ** (attemptsInWindow - 8), 15) * 1000;
}
export async function loginRateLimited(key: string): Promise<boolean> {
  await dbReady();
  const rec = await db.rateLimit.findUnique({ where: { key } });
  if (!rec) return false;
  if (Date.now() - rec.windowStart.getTime() > WINDOW_MS) return false;
  return rec.count >= RATE_LIMIT_MAX;
}
export async function recordLoginFailure(key: string) {
  await consumeRateLimit(key, Number.MAX_SAFE_INTEGER).catch(() => undefined);
  await db.rateLimit.deleteMany({ where: { windowStart: { lt: new Date(Date.now() - 24 * 3600_000) } } }).catch(() => undefined);
}
export async function clearLoginFailures(key: string) {
  await dbReady();
  await db.rateLimit.deleteMany({ where: { key } });
}
export function weakPin(pin: string, role?: string): boolean {
  const min = role === "OWNER" || role === "ADMIN" ? 6 : 4;
  if (typeof pin !== "string" || !new RegExp(`^\\d{${min},8}$`).test(pin)) return true;
  if (/^(\d)\1+$/.test(pin)) return true;
  const seq = "0123456789", rev = "9876543210";
  if (seq.includes(pin) || rev.includes(pin)) return true;
  if (/^(\d{2})\1+$/.test(pin) || /^(\d{3})\1$/.test(pin)) return true;
  return ["1234","0000","1111","2222","3333","4444","5555","6666","7777","8888","9999","2580","0852","123456","654321","112233"].includes(pin);
}

// تصريح step-up: مرة واحدة، ٥ دقايق، مربوط بالمستخدم والعملية
// وبالمحتوى/المبلغ/الكيان/الجلسة لو اتقالوا — توكن اتعمل لعملية
// بمبلغ ما بيتصرفش على عملية تانية بمبلغ تاني.
export interface StepUpBinding {
  payloadHash?: string; amountPiasters?: number; entityId?: string; sessionId?: string;
}
const MAX_ACTIVE_GRANTS = 5;
export async function createStepUpGrant(userId: string, action: string,
  approvedById?: string, binding?: StepUpBinding): Promise<string> {
  await dbReady();
  const now = new Date();
  // تنضيف المنتهي + سقف التصاريح الحية (الأقدم بيتلغي)
  await db.stepUpGrant.deleteMany({ where: { expiresAt: { lt: now } } }).catch(() => undefined);
  const active = await db.stepUpGrant.findMany({
    where: { userId, usedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: "asc" }, select: { id: true } });
  if (active.length >= MAX_ACTIVE_GRANTS)
    await db.stepUpGrant.updateMany({
      where: { id: { in: active.slice(0, active.length - MAX_ACTIVE_GRANTS + 1).map((g) => g.id) } },
      data: { usedAt: now } });
  const token = randomBytes(32).toString("hex");
  // الربط جاي من العميل: أنواعه بتتطهر قبل الحفظ، والبايظ بيترمي
  // بدل ما يبوّظ الاستعلام أو يتخزن شكل ما بيطابقش وقت الصرف.
  const cleanBinding: StepUpBinding = {
    payloadHash: typeof binding?.payloadHash === "string"
      && /^[0-9a-f]{64}$/.test(binding.payloadHash) ? binding.payloadHash : undefined,
    amountPiasters: Number.isInteger(binding?.amountPiasters)
      ? binding!.amountPiasters : undefined,
    entityId: typeof binding?.entityId === "string" && binding.entityId.length <= 128
      ? binding.entityId : undefined,
    sessionId: typeof binding?.sessionId === "string" && binding.sessionId.length <= 128
      ? binding.sessionId : undefined,
  };
  await db.stepUpGrant.create({ data: {
    userId, action, approvedById: approvedById ?? null,
    payloadHash: cleanBinding.payloadHash ?? null,
    amountPiasters: cleanBinding.amountPiasters ?? null,
    entityId: cleanBinding.entityId ?? null,
    sessionId: cleanBinding.sessionId ?? null,
    tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 5 * 60_000) } });
  return token;
}
/** فحص تصريح من غير استهلاكه: بيرجع id التصريح والموافق لو سليم ومربوط،
 *  والاستهلاك بيحصل جوه transaction العملية نفسها (بيع بخصم) عشان فشل
 *  العملية (مخزون مثلًا) ما يحرقش موافقة المدير. */
export async function peekStepUpGrant(userId: string, action: string,
  token?: string, binding?: StepUpBinding):
  Promise<{ grantId: string; approverId: string | null } | undefined> {
  if (!token || typeof token !== "string" || token.length > 128) return undefined;
  await dbReady();
  const g = await db.stepUpGrant.findUnique({ where: { tokenHash: tokenHash(token) } });
  if (!g || g.userId !== userId || g.action !== action || g.usedAt || g.expiresAt.getTime() < Date.now())
    return undefined;
  if (g.payloadHash && binding?.payloadHash !== g.payloadHash) return undefined;
  if (g.amountPiasters !== null && binding?.amountPiasters !== g.amountPiasters) return undefined;
  if (g.entityId && binding?.entityId !== g.entityId) return undefined;
  if (g.sessionId && binding?.sessionId !== g.sessionId) return undefined;
  if (g.approvedById) {
    if (g.approvedById === userId) return undefined;
    const approver = await db.user.findUnique({ where: { id: g.approvedById } });
    if (!approver || !approver.active || approver.mustChangePin
        || (approver.role !== "OWNER" && approver.role !== "ADMIN")) return undefined;
  }
  return { grantId: g.id, approverId: g.approvedById };
}
/* نطاق تصاريح العملية الحالية: التوكن بيتصرف قبل الخدمة، فلو الخدمة
 * رفضت لسبب عمل (مخزون/حد/حالة) التصريح بيرجع حي بدل ما يتحرق
 * والمستخدم يعيد الرقم. وإعادة نفس العملية بنفس مفتاح عدم التكرار
 * ونفس التوكن بعد نجاحها مكررة آمنة بترجع نتيجة الخدمة المكررة،
 * مش خطأ توكن — التوكن مربوط بمفتاح العملية اللي صرفته. */
interface GrantScope { grants: Set<string>; operationKey?: string }
const grantScope = new AsyncLocalStorage<GrantScope>();
export function withGrantScope<T>(fn: () => Promise<T>): Promise<T> {
  return grantScope.run({ grants: new Set() }, fn);
}
export function setGrantOperationKey(key: string) {
  const scope = grantScope.getStore();
  if (scope) scope.operationKey = key;
}
/** إرجاع تصاريح العملية الحالية بعد فشلها — اللي لسه ما انتهاش بس. */
export async function restoreTrackedGrants() {
  const scope = grantScope.getStore();
  if (!scope?.grants.size) return;
  await db.stepUpGrant.updateMany({
    where: { id: { in: [...scope.grants] }, expiresAt: { gt: new Date() } },
    data: { usedAt: null, operationKey: null } }).catch(() => undefined);
  scope.grants.clear();
}

/** استهلاك تصريح مع معرفة مين وافق: undefined = تصريح بايظ/منتهي/مش مربوط،
 *  null = تصريح سليم من غير موافق (رقم الشخص نفسه)، string = id المدير الموافق.
 *  الموافق بيتعاد فحصه وقت الصرف: نشط، مدير/مالك، مش هو الفاعل، رقمه مبدّل. */
export async function consumeStepUpGrantApprover(userId: string, action: string,
  token?: string, binding?: StepUpBinding): Promise<string | null | undefined> {
  const peek = await peekStepUpGrant(userId, action, token, binding);
  if (!peek) {
    // إعادة نفس العملية (نفس مفتاح عدم التكرار) بنفس التوكن بعد ما
    // نجحت: التصريح مستخدم بس مربوط بنفس العملية — بنعدي للخدمة
    // وهي بترجع المكررة. توكن لعملية تانية أو من غير مفتاح: مرفوض.
    const opKey = grantScope.getStore()?.operationKey;
    if (!opKey || !token || typeof token !== "string" || token.length > 128)
      return undefined;
    const g = await db.stepUpGrant.findUnique({ where: { tokenHash: tokenHash(token) } });
    if (!g || g.userId !== userId || g.action !== action || !g.usedAt
        || g.operationKey !== opKey || g.expiresAt.getTime() < Date.now())
      return undefined;
    if (g.payloadHash && binding?.payloadHash !== g.payloadHash) return undefined;
    if (g.amountPiasters !== null && binding?.amountPiasters !== g.amountPiasters) return undefined;
    if (g.entityId && binding?.entityId !== g.entityId) return undefined;
    if (g.sessionId && binding?.sessionId !== g.sessionId) return undefined;
    if (g.approvedById) {
      if (g.approvedById === userId) return undefined;
      const approver = await db.user.findUnique({ where: { id: g.approvedById } });
      if (!approver || !approver.active || approver.mustChangePin
          || (approver.role !== "OWNER" && approver.role !== "ADMIN")) return undefined;
    }
    return g.approvedById;
  }
  const r = await db.stepUpGrant.updateMany({
    where: { id: peek.grantId, usedAt: null },
    data: { usedAt: new Date(),
      operationKey: grantScope.getStore()?.operationKey ?? null } });
  if (r.count === 1) grantScope.getStore()?.grants.add(peek.grantId);
  return r.count === 1 ? peek.approverId : undefined;
}
export async function consumeStepUpGrant(userId: string, action: string,
  token?: string, binding?: StepUpBinding): Promise<boolean> {
  return (await consumeStepUpGrantApprover(userId, action, token, binding)) !== undefined;
}
/** إلغاء كل تصاريح مستخدم (تغيير/تصفير رقم، إيقاف حساب). */
export async function revokeStepUpGrants(userId: string) {
  await dbReady();
  await db.stepUpGrant.updateMany({
    where: { userId, usedAt: null }, data: { usedAt: new Date() } }).catch(() => undefined);
  await db.stepUpGrant.updateMany({
    where: { approvedById: userId, usedAt: null }, data: { usedAt: new Date() } }).catch(() => undefined);
}

export function assertNotDemoInProduction() {
  if (process.env.NODE_ENV === "production" && process.env.ALMALEKA_DEMO_MODE === "1" && process.env.ALMALEKA_ALLOW_DEMO_PROD !== "1")
    throw new Error("وضع التجربة ممنوع في الإنتاج");
}
export async function createSession(userId: string, userAgent?: string | null) {
  await dbReady();
  const now = new Date();
  // تنضيف المنتهي/الملغي القديم + سقف جلسات حية لكل مستخدم
  await db.session.deleteMany({ where: { OR: [
    { expiresAt: { lt: new Date(now.getTime() - 30 * 86400_000) } },
    { revokedAt: { lt: new Date(now.getTime() - 30 * 86400_000) } }] } }).catch(() => undefined);
  const active = await db.session.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: "asc" }, select: { id: true } });
  if (active.length >= MAX_SESSIONS_PER_USER)
    await db.session.updateMany({
      where: { id: { in: active.slice(0, active.length - MAX_SESSIONS_PER_USER + 1).map((s) => s.id) } },
      data: { revokedAt: now } });
  const token = randomBytes(32).toString("hex");
  await db.session.create({
    data: { userId, tokenHash: tokenHash(token), userAgent: userAgent?.slice(0, 200) ?? null,
      lastSeenAt: now, expiresAt: new Date(Date.now() + SESSION_MS) },
  });
  const jar = await cookies();
  jar.set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" && process.env.ALMALEKA_DEMO_MODE !== "1",
    sameSite: "lax", path: "/", maxAge: SESSION_MS / 1000,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await db.session.updateMany({ where: { tokenHash: tokenHash(token), revokedAt: null }, data: { revokedAt: new Date() } });
  jar.delete(COOKIE);
}

export async function currentUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (!token || token.length > 128) return null;
  await dbReady();
  const session = await db.session.findUnique({ where: { tokenHash: tokenHash(token) }, include: { user: true } });
  if (!session || session.revokedAt || session.expiresAt.getTime() < Date.now()) return null;
  // خمول طويل = الجلسة ماتت حتى لو لسه ما انتهتش مطلقًا
  if (Date.now() - session.lastSeenAt.getTime() > SESSION_IDLE_MS) {
    await db.session.updateMany({ where: { id: session.id, revokedAt: null },
      data: { revokedAt: new Date() } }).catch(() => undefined);
    return null;
  }
  if (Date.now() - session.lastSeenAt.getTime() > 5 * 60_000)
    await db.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
      .catch(() => undefined);
  const u = session.user;
  if (!u.active || !(ROLES as string[]).includes(u.role)) return null;
  return { id: u.id, name: u.name, role: u.role as Role, branchId: u.branchId,
    mustChangePin: u.mustChangePin, sessionId: session.id };
}

export async function requireUser(): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (pinGateRequired(process.env, user.mustChangePin)) redirect("/change-pin");
  return user;
}
export function pinGateBlocked(user: SessionUser): boolean {
  return pinGateRequired(process.env, user.mustChangePin);
}

/** مصدر رؤية الرسايل الواحد للفعل (ack/done/escalate) — نفس قاعدة
 *  القراءة في queries.ts: القناة هي الحكم، MANAGEMENT بفرع ما توصلش
 *  لكاشير الفرع، والمسندة/المرسلة توصل لصاحبها أيًا كانت قناتها.
 *  (queries.ts لسه عندها نسختها للقراءة — توحيدها هناك على فريقها.) */
export function messageVisibleTo(
  user: { id: string; role: string; branchId?: string | null },
  m: { channel: string; branchId: string | null; assigneeId: string | null; createdById: string },
): boolean {
  const privileged = user.role === "OWNER" || user.role === "ADMIN";
  if (privileged && !user.branchId) return true;
  if (m.assigneeId === user.id || m.createdById === user.id) return true;
  if (m.channel === "ALL") return true;
  if (m.channel === "FACTORY") return user.role === "FACTORY";
  if (m.channel === "BRANCH") return !!m.branchId && m.branchId === user.branchId;
  if (m.channel === "MANAGEMENT")
    return privileged && (!m.branchId || m.branchId === user.branchId);
  return false;
}

/** رسالة خطأ آمنة للعميل: أخطاء الدومين العربية بتعدي، وأي حاجة تانية
 *  (Prisma، SQL، stack) بتتحول لرسالة عامة والتفاصيل في لوج الخادم بس. */
export function safeErrorMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : "";
  const isDomain = /[\u0600-\u06FF]/.test(msg) && msg.length <= 240
    && !/prisma|invocation|sql|constraint|unique|foreign|stack|ECONN|ENOENT/i.test(msg);
  if (isDomain) return msg;
  console.error("[almaleka] internal error:", e);
  return "حصل خطأ داخلي — حاول تاني، ولو اتكرر بلّغ المدير";
}
