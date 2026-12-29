/** دليل تعلّم بحوث العمليات على نسخة قاعدة: توقّع قبل/بعد حقن بيع أسبوع،
 *  وبوابة الصدق على قاعدة فاضية. ما بيلمسش قاعدة التشغيل. */
import { rmSync } from "node:fs";
import { execSync } from "node:child_process";

const mode = process.argv[2] ?? "learn";
if (mode === "learn") {
  rmSync("/tmp/almaleka-or.db", { force: true });
  execSync("sqlite3 prisma/dev.db \"VACUUM INTO '/tmp/almaleka-or.db'\"", { stdio: "pipe" });
  process.env.DATABASE_URL = "file:/tmp/almaleka-or.db";
} else {
  rmSync("/tmp/almaleka-empty.db", { force: true });
  execSync("npx prisma db push", { env: { ...process.env, DATABASE_URL: "file:/tmp/almaleka-empty.db", CHECKPOINT_DISABLE: "1" }, stdio: "pipe" });
  process.env.DATABASE_URL = "file:/tmp/almaleka-empty.db";
}
const { db } = await import("../src/lib/infra/db");
const { loadSnapshot } = await import("../src/lib/infra/queries");

if (mode === "empty") {
  const branch = await db.branch.create({ data: { code: "matafi", name: "ميدان المطافي" } });
  const user = await db.user.create({ data: { name: "المالك", role: "OWNER", pinHash: "x" } });
  void branch;
  const snap = await loadSnapshot({ id: user.id, name: user.name, role: "OWNER", branchId: null } as never);
  console.log(JSON.stringify({ ready: snap.ops.ready, activeDays: snap.ops.activeDays,
    tomorrowSalesPiasters: snap.ops.tomorrowSalesPiasters, forecast: snap.ops.forecast.length,
    bestSellers: snap.ops.bestSellers.length }, null, 2));
  process.exit(0);
}

const owner = await db.user.findFirstOrThrow({ where: { role: "OWNER" } });
const actor = { id: owner.id, name: owner.name, role: "OWNER", branchId: null } as never;
const pick = (s: Awaited<ReturnType<typeof loadSnapshot>>) => {
  const f = s.ops.forecast.find((x) => x.productName.includes("بسبوسة"));
  return { tomorrowSalesEGP: Math.round((s.ops.tomorrowSalesPiasters ?? 0) / 100),
    mapePct: s.ops.mapePct, basbousaForecastKg: f ? f.forecastQtyMilli / 1000 : null,
    basbousaSuggested: f?.suggestedBatches ?? null,
    basbousaLearnedWasteBps: f?.learnedWasteBps ?? null,
    bestSeller1: s.ops.bestSellers[0]?.productName, bestSeller1Share: s.ops.bestSellers[0]?.sharePct,
    reorderTop: s.ops.reorder[0] ? `${s.ops.reorder[0].name} cover=${s.ops.reorder[0].coverDays}d` : null };
};
const before = pick(await loadSnapshot(actor));
// حقن بيع بسبوسة ٢٥ كجم/يوم آخر ٧ أيام كاملة في المطافي (سجلات بيع حقيقية الشكل)
const matafi = await db.branch.findFirstOrThrow({ where: { code: "matafi" } });
const basbousa = await db.product.findFirstOrThrow({ where: { code: "basbousa" } });
for (let d = 7; d >= 1; d--) {
  const at = new Date(); at.setDate(at.getDate() - d); at.setHours(14, 0, 0, 0);
  const total = 25 * basbousa.pricePiasters;
  await db.sale.create({ data: {
    code: `OR-EVIDENCE-${d}`, branchId: matafi.id, userId: owner.id, paymentMethod: "CASH",
    subtotalPiasters: total, totalPiasters: total, costPiasters: Math.round(total * 0.68),
    paidPiasters: total, idempotencyKey: `or-evidence-${d}-${Date.now()}`, createdAt: at,
    lines: { create: [{ productId: basbousa.id, qtyMilli: 25000, unitPricePiasters: basbousa.pricePiasters, lineTotalPiasters: total }] },
    payments: { create: [{ method: "CASH", amountPiasters: total }] },
  } });
}
const after = pick(await loadSnapshot(actor));
console.log(JSON.stringify({ before, after }, null, 2));
process.exit(0);
