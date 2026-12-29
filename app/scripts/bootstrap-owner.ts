/**
 * إنشاء أول مالك في تشغيل حقيقي — مرة واحدة بس.
 * الاستعمال (الرقم ما يتحطش في الكود ولا يتلوج):
 *   BOOTSTRAP_OWNER_NAME="…" BOOTSTRAP_OWNER_CODE=owner BOOTSTRAP_OWNER_PIN=… \
 *   DATABASE_URL=postgresql://… npx tsx scripts/bootstrap-owner.ts
 * بيرفض لو في أي مستخدم أصلًا، وبيعمل فروع البداية الحقيقية لو اتبعتت
 * BOOTSTRAP_BRANCHES="ميدان المطافي,سيراميك الجارحي,مسجد الشيخ عبد العليم"
 * والمصنع دايمًا. الرقم مؤقت إجباري التغيير أول دخول.
 */
import { makeClient } from "../src/lib/infra/db";
import { hashPin, weakPin } from "../src/lib/infra/auth";
import { writeAudit } from "../src/lib/infra/audit";

async function main() {
  const name = process.env.BOOTSTRAP_OWNER_NAME?.trim();
  const code = (process.env.BOOTSTRAP_OWNER_CODE ?? "owner").trim().toLowerCase();
  const pin = process.env.BOOTSTRAP_OWNER_PIN ?? "";
  if (!name) throw new Error("BOOTSTRAP_OWNER_NAME ناقص");
  if (!/^[a-z0-9_-]{3,30}$/.test(code)) throw new Error("BOOTSTRAP_OWNER_CODE لازم حروف/أرقام قصيرة");
  if (weakPin(pin, "OWNER")) throw new Error("رقم المالك ضعيف: ٦-٨ أرقام، مش متسلسل ولا مكرر ولا معروف");
  const db = makeClient();
  try {
    if (await db.user.count() > 0) throw new Error("في مستخدمين أصلًا — الـbootstrap مرة واحدة بس");
    const branchNames = (process.env.BOOTSTRAP_BRANCHES ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    const owner = await db.$transaction(async (tx) => {
      const t = tx as never as Parameters<typeof writeAudit>[0] & typeof db;
      for (const [i, bn] of branchNames.entries())
        await t.branch.create({ data: { code: `branch-${i + 1}`, name: bn, kind: "SHOP" } });
      await t.branch.create({ data: { code: "factory", name: "المصنع", kind: "FACTORY" } });
      const o = await t.user.create({ data: { name, loginCode: code, role: "OWNER",
        pinHash: hashPin(pin), mustChangePin: true } });
      await t.setting.upsert({ where: { key: "demoData" }, create: { key: "demoData", value: "0" },
        update: { value: "0" } });
      await writeAudit(t, { actorId: o.id, action: "system.bootstrap", entity: "User", entityId: o.id,
        summary: `اتعمل أول مالك (${name}) وفروع البداية` });
      return o;
    });
    console.log(`اتعمل المالك ${owner.name} بكود دخول ${code} — الرقم مؤقت وهيتغير أول دخول.`);
  } finally { await db.$disconnect(); }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
