/** قيود افتتاحية من أحداث البذرة الحقيقية (تجميعي، موسوم) — مرة واحدة. */
import { db } from "../src/lib/infra/db";
import { saleJournal, depositJournal, expenseJournal, purchaseJournal } from "../src/lib/domain/accounting";
async function main(){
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
 for(const e of entries) await db.journalEntry.create({data:{source:"opening-"+e.source,summary:e.summary+" (افتتاحي من بيانات العرض)",lines:{create:e.lines}}});
 console.log("backfilled",entries.length);
}
main().finally(()=>db.$disconnect());
