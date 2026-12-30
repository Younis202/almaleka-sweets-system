/**
 * إنشاء أول مالك في تشغيل حقيقي — مرة واحدة بس، على قاعدة فاضية تمامًا.
 *   BOOTSTRAP_OWNER_NAME="…" BOOTSTRAP_OWNER_CODE=owner BOOTSTRAP_OWNER_PIN=… \
 *   BOOTSTRAP_BRANCHES="ميدان المطافي,سيراميك الجارحي,مسجد الشيخ عبد العليم" \
 *   npm run db:bootstrap
 * بيرفض: ديمو شغال، مستخدمين/فروع موجودين، demoData=1، فروع فاضية
 * (إلا BOOTSTRAP_ALLOW_NO_SHOPS=1 صراحة)، أسماء فروع مكررة/المصنع.
 * الفحص بيتعاد جوه الـtransaction (Serializable على Postgres) ضد السباق،
 * والقيود الفريدة (loginCode/branch code+name) هي الحارس الأخير.
 * الرقم مؤقت إجباري التغيير أول دخول؛ مفيش جدول تاريخ أرقام في المخطط،
 * فمنع إعادة استعمال رقم قديم مسؤولية تغيير الرقم في التطبيق (backend).
 */
import { makeClient } from "../src/lib/infra/db";
import { hashPin, pinFingerprint, weakPin } from "../src/lib/infra/auth";
import { normalizeName } from "../src/lib/domain/core";
import { writeAudit } from "../src/lib/infra/audit";

async function main() {
  if (process.env.ALMALEKA_DEMO_MODE === "1") throw new Error("bootstrap ممنوع في وضع الديمو");
  if (process.env.NODE_ENV === "production" && !process.env.DATABASE_URL)
    throw new Error("DATABASE_URL ناقص في الإنتاج — bootstrap ما بيخمنش قاعدة");
  const pool = process.env.PG_POOL_MAX;
  if (pool !== undefined && (!Number.isInteger(Number(pool)) || Number(pool) < 1 || Number(pool) > 50))
    throw new Error("PG_POOL_MAX لازم عدد صحيح ١–٥٠");
  const name = process.env.BOOTSTRAP_OWNER_NAME?.trim();
  const code = (process.env.BOOTSTRAP_OWNER_CODE ?? "owner").trim().toLowerCase();
  const pin = process.env.BOOTSTRAP_OWNER_PIN ?? "";
  if (!name || name.length > 80) throw new Error("BOOTSTRAP_OWNER_NAME ناقص أو طويل");
  if (!/^[a-z0-9_-]{3,30}$/.test(code)) throw new Error("BOOTSTRAP_OWNER_CODE لازم حروف/أرقام قصيرة");
  if (weakPin(pin, "OWNER")) throw new Error("رقم المالك ضعيف: ٦-٨ أرقام، مش متسلسل ولا مكرر ولا معروف");
  const branchNames = (process.env.BOOTSTRAP_BRANCHES ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!branchNames.length && process.env.BOOTSTRAP_ALLOW_NO_SHOPS !== "1")
    throw new Error("BOOTSTRAP_BRANCHES فاضية — ابعت فروع المحلات، أو BOOTSTRAP_ALLOW_NO_SHOPS=1 لو مصنع بس قصدًا");
  const norm = normalizeName;
  if (new Set(branchNames.map(norm)).size !== branchNames.length)
    throw new Error("أسماء فروع مكررة في BOOTSTRAP_BRANCHES");
  if (branchNames.some((b) => norm(b) === "المصنع" || b.length > 80))
    throw new Error("اسم فرع «المصنع» محجوز للمصنع، والأسماء لحد ٨٠ حرف");
  const isPg = /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL ?? "");
  const db = makeClient();
  try {
    const owner = await db.$transaction(async (tx) => {
      const t = tx as never as Parameters<typeof writeAudit>[0] & typeof db;
      if (await t.user.count() > 0) throw new Error("في مستخدمين أصلًا — الـbootstrap مرة واحدة بس");
      if (await t.branch.count() > 0) throw new Error("في فروع أصلًا — bootstrap على قاعدة فاضية بس، راجع القاعدة دي يدويًا");
      const demo = await t.setting.findUnique({ where: { key: "demoData" } });
      if (demo?.value === "1") throw new Error("القاعدة موسومة بيانات ديمو — bootstrap ممنوع عليها");
      for (const [i, bn] of branchNames.entries())
        await t.branch.create({ data: { code: `branch-${i + 1}`, name: bn, normalizedName: normalizeName(bn), kind: "SHOP" } });
      await t.branch.create({ data: { code: "factory", name: "المصنع", normalizedName: normalizeName("المصنع"), kind: "FACTORY" } });
      const o = await t.user.create({ data: { name, normalizedName: normalizeName(name),
        loginCode: code, role: "OWNER", pinHash: hashPin(pin),
        pinFingerprint: pinFingerprint(pin), mustChangePin: true } });
      await t.setting.upsert({ where: { key: "demoData" }, create: { key: "demoData", value: "0" },
        update: { value: "0" } });
      await writeAudit(t, { actorId: o.id, action: "system.bootstrap", entity: "User", entityId: o.id,
        summary: `اتعمل أول مالك (${name}) وفروع البداية` });
      return o;
    }, isPg ? { isolationLevel: "Serializable" } : undefined);
    console.log(`اتعمل المالك ${owner.name} بكود دخول ${code} — الرقم مؤقت وهيتغير أول دخول.`);
  } finally { await db.$disconnect(); }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
