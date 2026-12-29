/**
 * فحص سلامة بيانات العرض المتراكمة من قاعدة البيانات نفسها.
 * بيتحقق إن التاريخ مترابط: فاتورة=سطورها=مدفوعاتها، قيود متوازنة،
 * مفيش أحداث في المستقبل، مخزون مش سالب، ورديات مقفولة على متوقعها،
 * وحساب المخزون/الخامات في الميزان قريب من قيمة التشغيلات الحية.
 * التشغيل: node scripts/verify-seed.mjs
 */
import Database from "better-sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const db = new Database(path.join(root, "prisma/dev.db"), { readonly: true });
const one = (sql) => db.prepare(sql).get();
const all = (sql) => db.prepare(sql).all();
const now = new Date().toISOString();
let failures = 0;
const check = (label, bad, detail = "") => {
  const ok = bad === 0;
  if (!ok) failures++;
  console.log(`${ok ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}${ok ? "" : ` (${bad})`}`);
};

const counts = {};
for (const t of ["Sale", "SaleLine", "ProductionBatch", "Transfer", "CakeOrder", "Shift",
  "Purchase", "SaleReturn", "WorkMessage", "JournalEntry", "AuditEvent", "StockMovement",
  "Employee", "AttendanceRecord", "DeliveryOrder", "Customer", "EtaDocument"])
  counts[t] = one(`SELECT COUNT(*) n FROM "${t}"`).n;
console.log("الحجم:", Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(" · "));

check("سطر بيع = كمية × سعر", one(
  "SELECT COUNT(*) n FROM SaleLine WHERE ABS(lineTotalPiasters-ROUND(qtyMilli/1000.0*unitPricePiasters))>1").n);
check("فاتورة = مجموع سطورها", one(
  "SELECT COUNT(*) n FROM Sale s WHERE s.subtotalPiasters<>(SELECT SUM(lineTotalPiasters) FROM SaleLine l WHERE l.saleId=s.id)").n);
check("إجمالي = قبل الخصم − الخصم", one(
  "SELECT COUNT(*) n FROM Sale WHERE totalPiasters<>subtotalPiasters-discountPiasters").n);
check("مدفوعات = إجمالي الفاتورة", one(
  "SELECT COUNT(*) n FROM Sale s WHERE s.totalPiasters<>(SELECT SUM(amountPiasters) FROM SalePayment p WHERE p.saleId=s.id)").n);
check("كل القيود متوازنة", one(
  "SELECT COUNT(*) n FROM (SELECT entryId FROM JournalLine GROUP BY entryId HAVING SUM(debitPiasters)<>SUM(creditPiasters))").n);
check("مخزون مش سالب", one("SELECT COUNT(*) n FROM InventoryBatch WHERE qtyMilli<0").n);
check("مفيش منتج منتهي لسه في المخزون", one(
  `SELECT COUNT(*) n FROM InventoryBatch WHERE productId IS NOT NULL AND qtyMilli>0 AND expiresAt<'${now}'`).n);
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
  check(`ميزان ${label} يطابق التشغيلات`, diff > Math.max(250, actual * 0.02) ? 1 : 0,
    `دفتر ${Math.round(ledger).toLocaleString("en")} ج · فعلي ${Math.round(actual).toLocaleString("en")} ج`);
}
const daily = all(`SELECT date(createdAt,'+2 hours') d, COUNT(*) n, SUM(totalPiasters)/100 rev
  FROM Sale GROUP BY d ORDER BY d DESC LIMIT 7`);
console.log("آخر ٧ أيام:", daily.map((r) => `${r.d}: ${r.n} فاتورة/${Math.round(r.rev).toLocaleString("en")}ج`).join(" · "));
const trial = all(`SELECT account, (SUM(debitPiasters)-SUM(creditPiasters))/100 bal
  FROM JournalLine GROUP BY account ORDER BY account`);
console.log("أرصدة الميزان:", trial.map((r) => `${r.account}=${Math.round(r.bal).toLocaleString("en")}`).join(" · "));
console.log(failures ? `\n✗ ${failures} فحص وقع` : "\n✓ كل فحوص سلامة البذرة عدّت");
process.exit(failures ? 1 : 0);
