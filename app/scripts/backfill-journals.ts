/** قيود افتتاحية من أحداث البذرة (تجميعي، موسوم) — مرة واحدة، ديمو بس.
 *  Guard: refuses production, Postgres, and any DB not flagged demoData=1,
 *  so it can never invent opening journals on real books. */
import { db } from "../src/lib/infra/db";
import { saleJournal, depositJournal, expenseJournal, purchaseJournal } from "../src/lib/domain/accounting";
async function main(){
 if (process.env.NODE_ENV === "production") throw new Error("backfill ممنوع في الإنتاج");
 if (/^postgres(ql)?:\/\//.test(process.env.DATABASE_URL ?? "")) throw new Error("backfill للديمو المحلي بس، مش Postgres");
 const demo = await db.setting.findUnique({ where: { key: "demoData" } });
 if (demo?.value !== "1") throw new Error("القاعدة مش موسومة ديمو (demoData=1) — backfill مرفوض");
 if(await db.journalEntry.count()){console.log("journals exist, skip");return;}
 const [sales,expenses,purchases,cakes]=await Promise.all([
  db.sale.aggregate({_sum:{totalPiasters:true,costPiasters:true}}),
  db.expense.aggregate({_sum:{amountPiasters:true}}),
  db.purchase.aggregate({_sum:{totalPiasters:true}}),
  db.cakeOrder.aggregate({_sum:{depositPiasters:true}})]);
 const entries=[
  saleJournal(sales._sum.totalPiasters??0,sales._sum.costPiasters??0,"CASH"),
  expenseJournal(expenses._sum.amountPiasters??0,"تشغيل"),
  purchaseJournal(purchases._sum.totalPiasters??0),
  depositJournal(cakes._sum.depositPiasters??0)];
 await db.$transaction(entries.map((e)=>db.journalEntry.create({data:{source:"opening-"+e.source,summary:e.summary+" (افتتاحي من بيانات العرض)",lines:{create:e.lines}}})));
 console.log("backfilled",entries.length);
}
main().catch((e)=>{console.error(e instanceof Error?e.message:e);process.exitCode=1;}).finally(()=>db.$disconnect());
