/**
 * فحص سلامة بيانات العرض المتراكمة من قاعدة البيانات نفسها.
 * بيتحقق إن التاريخ مترابط: فاتورة=سطورها=مدفوعاتها، قيود متوازنة،
 * مفيش أحداث في المستقبل، مخزون مش سالب، ورديات مقفولة على متوقعها،
 * وحساب المخزون/الخامات في الميزان قريب من قيمة التشغيلات الحية.
 * التشغيل: node scripts/verify-seed.mjs [path]  (أو DATABASE_URL=file:…)
 */
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sqlitePathFromUrl, isPostgresUrl } from "./backup-lib.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const argPath = process.argv[2];
if (isPostgresUrl(process.env.DATABASE_URL) && !argPath) {
  console.error("verify-seed لقاعدة ديمو SQLite بس — ابعت مسار ملف صريح"); process.exit(2);
}
const dbPath = argPath ? path.resolve(argPath)
  : sqlitePathFromUrl(process.env.DATABASE_URL ?? "file:./prisma/dev.db", root);
if (!existsSync(dbPath)) { console.error(`قاعدة الديمو مش موجودة: ${dbPath}`); process.exit(2); }
console.log(`بفحص: ${dbPath}`);
const db = new Database(dbPath, { readonly: true, fileMustExist: true });
const one = (sql) => db.prepare(sql).get();
const all = (sql) => db.prepare(sql).all();
const now = new Date().toISOString();
let failures = 0;
const check = (label, bad, detail = "") => {
  const ok = bad === 0;
  if (!ok) failures++;
  console.log(`${ok ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}${ok ? "" : ` (${bad})`}`);
};

check("سلامة SQLite (integrity_check)", db.pragma("integrity_check", { simple: true }) === "ok" ? 0 : 1);
check("مفاتيح خارجية سليمة (foreign_key_check)", db.pragma("foreign_key_check").length);
const setting = (k) => { try { return db.prepare('SELECT value FROM "Setting" WHERE key=?').get(k)?.value ?? null; } catch { return null; } };
check("موسومة ديمو ومش زرع ناقص", setting("demoData") === "1" && !setting("seedInProgress") ? 0 : 1,
  `demoData=${setting("demoData")} seedInProgress=${setting("seedInProgress") ?? "—"}`);
const counts = {};
for (const t of ["Sale", "SaleLine", "ProductionBatch", "Transfer", "CakeOrder", "Shift",
  "Purchase", "SaleReturn", "WorkMessage", "JournalEntry", "AuditEvent", "StockMovement",
  "Employee", "AttendanceRecord", "DeliveryOrder", "Customer", "EtaDocument"])
  counts[t] = one(`SELECT COUNT(*) n FROM "${t}"`).n;
console.log("الحجم:", Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(" · "));

check("سطر بيع = كمية × سعر", one(
  "SELECT COUNT(*) n FROM SaleLine WHERE ABS(lineTotalPiasters-ROUND(qtyMilli/1000.0*unitPricePiasters))>1").n);
check("فاتورة = مجموع سطورها", one(
  "SELECT COUNT(*) n FROM Sale s WHERE s.subtotalPiasters<>(SELECT COALESCE(SUM(lineTotalPiasters),0) FROM SaleLine l WHERE l.saleId=s.id)").n);
check("إجمالي = قبل الخصم − الخصم", one(
  "SELECT COUNT(*) n FROM Sale WHERE totalPiasters<>subtotalPiasters-discountPiasters").n);
check("مدفوعات = إجمالي الفاتورة", one(
  "SELECT COUNT(*) n FROM Sale s WHERE s.totalPiasters<>(SELECT COALESCE(SUM(amountPiasters),0) FROM SalePayment p WHERE p.saleId=s.id)").n);
check("كل القيود متوازنة", one(
  "SELECT COUNT(*) n FROM (SELECT entryId FROM JournalLine GROUP BY entryId HAVING SUM(debitPiasters)<>SUM(creditPiasters))").n);
check("مخزون مش سالب", one("SELECT COUNT(*) n FROM InventoryBatch WHERE qtyMilli<0").n);
// تقادم الصلاحية: البذرة بتهلك المنتهي آخر اليوم، والفحص ممكن يشتغل بعد
// الزرع بأيام فتشغيلات هتنتهي طبيعيًا. الفشل الحقيقي = منتهي من أكتر من
// ٤٨ ساعة ولسه كمية موجبة (كان لازم يتهلك)؛ اللي انتهى قريب تحذير بس.
const staleBefore = new Date(Date.now() - 48 * 3600_000).toISOString();
check("مفيش مخزون منتهي من أكتر من ٤٨ ساعة", one(
  `SELECT COUNT(*) n FROM InventoryBatch WHERE qtyMilli>0 AND expiresAt IS NOT NULL AND expiresAt<'${staleBefore}'`).n);
const expiringSoon = one(
  `SELECT COUNT(*) n FROM InventoryBatch WHERE qtyMilli>0 AND expiresAt>='${staleBefore}' AND expiresAt<'${now}'`).n;
if (expiringSoon) console.log(`⚠ ${expiringSoon} تشغيلة انتهت خلال آخر ٤٨ ساعة ولسه فيها كمية — طبيعي لو الفحص بعد الزرع، تهلك في التشغيل الجاي`);
for (const [t, col] of [["Sale", "createdAt"], ["ProductionBatch", "createdAt"], ["Transfer", "createdAt"],
  ["WorkMessage", "createdAt"], ["AuditEvent", "createdAt"], ["Shift", "openedAt"], ["JournalEntry", "createdAt"]])
  check(`مفيش ${t} في المستقبل`, one(`SELECT COUNT(*) n FROM "${t}" WHERE ${col}>'${now}'`).n);
check("وردية مقفولة: عدّ = متوقع + فرق", one(
  "SELECT COUNT(*) n FROM Shift WHERE status='CLOSED' AND countedCashPiasters<>expectedCashPiasters+variancePiasters").n);
check("مرتجع ما عدّاش المباع", one(
  "SELECT COUNT(*) n FROM SaleLine WHERE returnedQtyMilli>qtyMilli").n);
check("عربون ما عدّاش إجمالي التورتة", one(
  "SELECT COUNT(*) n FROM CakeOrder WHERE depositPiasters>totalPiasters").n);
check("تسلسل تدقيق متصل", one(
  "SELECT COUNT(*) n FROM AuditEvent WHERE seq<1").n +
  (one("SELECT MAX(seq) m, COUNT(*) n FROM AuditEvent").m === counts.AuditEvent ? 0 : 1));

{ // سلسلة hash التدقيق بتتحسب من جديد بنفس صيغة النظام
  const events = all("SELECT seq,prevHash,hash,actorId,action,entity,entityId,summary,createdAt FROM AuditEvent ORDER BY seq");
  let prev = "GENESIS", bad = 0;
  for (const [i, e] of events.entries()) {
    const payload = JSON.stringify([1, e.seq, e.prevHash, e.actorId ?? "", e.action, e.entity,
      e.entityId ?? "", e.summary, new Date(e.createdAt).toISOString()]);
    const hash = createHash("sha256").update(payload).digest("hex");
    if (e.seq !== i + 1 || e.prevHash !== prev || hash !== e.hash) bad++;
    prev = e.hash;
  }
  check("سلسلة hash التدقيق سليمة", bad, `${events.length} حدث`);
}
check("تخصيصات التحويل = كمية السطر", one(
  `SELECT COUNT(*) n FROM TransferLine l WHERE EXISTS (SELECT 1 FROM TransferLineAllocation a WHERE a.transferLineId=l.id)
   AND l.qtyMilli<>(SELECT SUM(qtyMilli) FROM TransferLineAllocation a WHERE a.transferLineId=l.id)`).n);
check("تخصيصات المرتجع = كمية السطر", one(
  `SELECT COUNT(*) n FROM SaleReturnLine l WHERE EXISTS (SELECT 1 FROM SaleReturnAllocation a WHERE a.returnLineId=l.id)
   AND l.qtyMilli<>(SELECT SUM(qtyMilli) FROM SaleReturnAllocation a WHERE a.returnLineId=l.id)`).n);
check("طلب توصيل = أصنافه + رسومه", one(
  "SELECT COUNT(*) n FROM DeliveryOrder WHERE totalPiasters<>subtotalPiasters+deliveryFeePiasters").n);
check("طلب متسلّم مقبوض كامل", one(
  "SELECT COUNT(*) n FROM DeliveryOrder WHERE status='DELIVERED' AND paidPiasters<>totalPiasters").n);
check("نقاط العميل = مجموع حركات الولاء", one(
  `SELECT COUNT(*) n FROM Customer c WHERE c.points<>(SELECT COALESCE(SUM(points),0) FROM LoyaltyTransaction l WHERE l.customerId=c.id)`).n);
check("زيارات العميل = طلباته المتسلّمة", one(
  `SELECT COUNT(*) n FROM Customer c WHERE c.visits<>(SELECT COUNT(*) FROM DeliveryOrder d WHERE d.customerId=c.id AND d.status='DELIVERED')`).n);
check("مفيش ETA مبعوت من غير إرسال فعلي", one(
  "SELECT COUNT(*) n FROM EtaDocument WHERE status='SUBMITTED' OR submittedAt IS NOT NULL OR etaUuid IS NOT NULL").n);
check("حضور: يوم واحد لكل موظف", one(
  "SELECT COUNT(*) n FROM (SELECT employeeId,date,COUNT(*) c FROM AttendanceRecord GROUP BY employeeId,date HAVING c>1)").n);

// حساب المخزون في الميزان مقابل قيمة التشغيلات الحية
for (const [label, account, cond] of [
  ["منتج نهائي", "١١٠٠ مخزون", "productId IS NOT NULL"],
  ["خامات", "١١١٠ خامات", "ingredientId IS NOT NULL"],
]) {
  const ledger = one(`SELECT COALESCE(SUM(debitPiasters-creditPiasters),0) v FROM JournalLine WHERE account='${account}'`).v / 100;
  const actual = one(`SELECT COALESCE(SUM(qtyMilli*unitCostPiasters/100000.0),0) v FROM InventoryBatch WHERE qtyMilli>0 AND ${cond}`).v;
  const diff = Math.abs(ledger - actual);
  check(`ميزان ${label} يطابق التشغيلات`, diff > Math.max(50, actual * 0.005) ? 1 : 0,
    `دفتر ${Math.round(ledger).toLocaleString("en")} ج · فعلي ${Math.round(actual).toLocaleString("en")} ج · فرق ${Math.round(diff)} ج (سماحية ٠٫٥٪)`);
}
const cairoDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo",
  year: "numeric", month: "2-digit", day: "2-digit" });
const byDay = new Map();
for (const r of all("SELECT createdAt, totalPiasters FROM Sale")) {
  const d = cairoDay.format(new Date(r.createdAt));
  const cur = byDay.get(d) ?? { d, n: 0, rev: 0 }; cur.n++; cur.rev += r.totalPiasters / 100; byDay.set(d, cur);
}
const daily = [...byDay.values()].sort((a, b) => b.d.localeCompare(a.d)).slice(0, 7);
console.log("آخر ٧ أيام (قاهرة):", daily.map((r) => `${r.d}: ${r.n} فاتورة/${Math.round(r.rev).toLocaleString("en")}ج`).join(" · "));
const trial = all(`SELECT account, (SUM(debitPiasters)-SUM(creditPiasters))/100 bal
  FROM JournalLine GROUP BY account ORDER BY account`);
console.log("أرصدة الميزان:", trial.map((r) => `${r.account}=${Math.round(r.bal).toLocaleString("en")}`).join(" · "));
console.log(failures ? `\n✗ ${failures} فحص وقع` : "\n✓ كل فحوص سلامة البذرة عدّت");
process.exit(failures ? 1 : 0);
