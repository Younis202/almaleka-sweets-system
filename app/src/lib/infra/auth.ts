import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db, dbReady } from "./db";
import { pinGateRequired, ROLES, type Role } from "@/lib/domain/core";

export interface SessionUser {
  id: string; name: string; role: Role; branchId: string | null; mustChangePin: boolean;
}

const tokenHash = (t: string) => createHash("sha256").update(t).digest("hex");
const COOKIE = "almaleka_session";
const SESSION_MS = 12 * 60 * 60_000;

// PIN: scrypt بملح لكل مستخدم (مدمج في Node، من غير اعتماد native زيادة).
export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}
export function verifyPin(pin: string, stored: string): boolean {
  try {
    const [, saltHex, hashHex] = stored.split("$");
    if (!saltHex || !hashHex) return false;
    const hash = scryptSync(pin, Buffer.from(saltHex, "hex"), 32, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(hashHex, "hex");
    return hash.length === expected.length && timingSafeEqual(hash, expected);
  } catch { return false; }
}

// حد محاولات ثابت في قاعدة البيانات: بيعيش بعد إعادة التشغيل ومشترك بين النسخ.
const WINDOW_MS = 10 * 60_000;
export async function loginRateLimited(key: string): Promise<boolean> {
  await dbReady();
  const rec = await db.rateLimit.findUnique({ where: { key } });
  if (!rec) return false;
  if (Date.now() - rec.windowStart.getTime() > WINDOW_MS) return false;
  return rec.count >= 5;
}
export async function recordLoginFailure(key: string) {
  await dbReady();
  const rec = await db.rateLimit.findUnique({ where: { key } });
  if (!rec || Date.now() - rec.windowStart.getTime() > WINDOW_MS) {
    await db.rateLimit.upsert({ where: { key }, create: { key, count: 1, windowStart: new Date() }, update: { count: 1, windowStart: new Date() } });
  } else {
    await db.rateLimit.update({ where: { key }, data: { count: { increment: 1 } } });
  }
  // تنظيف دوري خفيف للنوافذ القديمة
  await db.rateLimit.deleteMany({ where: { windowStart: { lt: new Date(Date.now() - 24 * 3600_000) } } }).catch(() => undefined);
}
export async function clearLoginFailures(key: string) {
  await dbReady();
  await db.rateLimit.deleteMany({ where: { key } });
}
export function weakPin(pin: string, role?: string): boolean {
  // المالك والمدير: ٦-٨ أرقام إلزاميًا. الكاشير والمصنع: ٤-٨ (سرعة كاونتر + حد محاولات).
  const min = role === "OWNER" || role === "ADMIN" ? 6 : 4;
  if (!new RegExp(`^\\d{${min},8}$`).test(pin)) return true;
  if (/^(\d)\1+$/.test(pin)) return true;
  const seq = "0123456789", rev = "9876543210";
  if (seq.includes(pin) || rev.includes(pin)) return true;
  if (/^(\d{2})\1+$/.test(pin) || /^(\d{3})\1$/.test(pin)) return true;
  return ["1234","0000","1111","2222","3333","4444","5555","6666","7777","8888","9999","2580","0852","123456","654321","112233"].includes(pin);
}
// تصريح step-up: بعد إدخال الرقم السري، توكن مرة واحدة مربوط بالمستخدم والعملية و٥ دقايق.
export async function createStepUpGrant(userId: string, action: string, approvedById?: string): Promise<string> {
  await dbReady();
  const token = randomBytes(32).toString("hex");
  await db.stepUpGrant.create({ data: { userId, action, approvedById: approvedById ?? null, tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 5 * 60_000) } });
  return token;
}
/** استهلاك تصريح مع معرفة مين وافق: undefined = تصريح بايظ/منتهي،
 *  null = تصريح سليم من غير موافق (رقم الشخص نفسه)، string = id المدير الموافق. */
export async function consumeStepUpGrantApprover(userId: string, action: string, token?: string): Promise<string | null | undefined> {
  if (!token) return undefined;
  await dbReady();
  const g = await db.stepUpGrant.findUnique({ where: { tokenHash: tokenHash(token) } });
  if (!g || g.userId !== userId || g.action !== action || g.usedAt || g.expiresAt.getTime() < Date.now()) return undefined;
  const r = await db.stepUpGrant.updateMany({ where: { id: g.id, usedAt: null }, data: { usedAt: new Date() } });
  return r.count === 1 ? g.approvedById : undefined;
}
export async function consumeStepUpGrant(userId: string, action: string, token?: string): Promise<boolean> {
  return (await consumeStepUpGrantApprover(userId, action, token)) !== undefined;
}


export function assertNotDemoInProduction() {
  if (process.env.NODE_ENV === "production" && process.env.ALMALEKA_DEMO_MODE === "1" && process.env.ALMALEKA_ALLOW_DEMO_PROD !== "1")
    throw new Error("وضع التجربة ممنوع في الإنتاج");
}
export async function createSession(userId: string, userAgent?: string | null) {
  await dbReady();
  const token = randomBytes(32).toString("hex");
  await db.session.create({
    data: { userId, tokenHash: tokenHash(token), userAgent: userAgent?.slice(0, 200) ?? null, expiresAt: new Date(Date.now() + SESSION_MS) },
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
  if (!token) return null;
  await dbReady();
  const session = await db.session.findUnique({ where: { tokenHash: tokenHash(token) }, include: { user: true } });
  if (!session || session.revokedAt || session.expiresAt.getTime() < Date.now()) return null;
  const u = session.user;
  if (!u.active || !(ROLES as string[]).includes(u.role)) return null;
  return { id: u.id, name: u.name, role: u.role as Role, branchId: u.branchId, mustChangePin: u.mustChangePin };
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
