/** محاسبة قيد مزدوج + جاهزية ETA بصدق: قيود متوازنة من أحداث حقيقية،
 *  ولا ادعاء تكامل مع المصلحة قبل بيانات تسجيل واختبار فعلي. */
export interface JournalLine{account:string;debitPiasters:number;creditPiasters:number}
export interface JournalEntry{source:string;summary:string;lines:JournalLine[]}
export const ACC={cash:"١٠١٠ نقدية",card:"١٠٢٠ بنك/محفظة",sales:"٤٠١٠ مبيعات",cogs:"٥٠١٠ تكلفة مبيعات",inventory:"١١٠٠ مخزون",deposit:"٢١٠٠ عربون تورت (التزام)",waste:"٥٠٢٠ هالك",expense:"٥١٠٠ مصروفات",payable:"٢٠١٠ موردون",raw:"١١١٠ خامات",vat:"٢٢٠٠ ضريبة قيمة مضافة",discount:"٤٠٢٠ خصم مبيعات",returns:"٤٠٣٠ مرتجعات مبيعات",payroll:"٥٢٠٠ مرتبات وأجور",advances:"١٢٠٠ سلف موظفين",deliveryIncome:"٤٠٤٠ إيراد توصيل",deliveryTransit:"١١٢٠ بضاعة خارجة للتوصيل",loyaltyLiability:"٢١١٠ التزام نقاط ولاء",loyaltyExpense:"٥٣٠٠ تكلفة نقاط ولاء",customerCredit:"٢١٢٠ أرصدة عملاء (قسائم)",deliveryDeposit:"٢١٣٠ مقدم توصيل (التزام)",customerReceivable:"١٢١٠ مستحق عند عملاء توصيل",accruedConversion:"٢٠٢٠ تكاليف إنتاج مستحقة (عمالة وتغليف)"} as const;
const L=(account:string,debit=0,credit=0):JournalLine=>({account,debitPiasters:debit,creditPiasters:credit});
export function saleJournal(total:number,cost:number,method:string):JournalEntry{
 return {source:"sale",summary:"بيع",lines:[L(method==="CASH"?ACC.cash:ACC.card,total),L(ACC.sales,0,total),L(ACC.cogs,cost),L(ACC.inventory,0,cost)]};
}
export function depositJournal(amount:number):JournalEntry{
 return {source:"cake-deposit",summary:"عربون تورتة — التزام مش مبيعات",lines:[L(ACC.cash,amount),L(ACC.deposit,0,amount)]};
}
export function wasteJournal(cost:number,raw=false):JournalEntry{
 return {source:"waste",summary:raw?"هالك خامات":"هالك",lines:[L(ACC.waste,cost),L(raw?ACC.raw:ACC.inventory,0,cost)]};
}
export function purchaseJournal(total:number):JournalEntry{
 return {source:"purchase",summary:"شراء خامات",lines:[L(ACC.raw,total),L(ACC.payable,0,total)]};
}
export function expenseJournal(amount:number,category:string):JournalEntry{
 return {source:"expense",summary:`مصروف ${category}`,lines:[L(ACC.expense,amount),L(ACC.cash,0,amount)]};
}
export const balanced=(e:JournalEntry)=>e.lines.reduce((a,l)=>a+l.debitPiasters-l.creditPiasters,0)===0;
/** حقول ETA المطلوبة قبل أي إرسال — الحالة صريحة. */
export interface EtaReadiness{taxId:string|null;branchCode:string|null;activityCode:string|null;certificateReady:boolean;itemCodesRegistered?:boolean;status:"غير مهيأة"|"جاهزة للاختبار"|"متصلة"}
export function etaStatus(r:Omit<EtaReadiness,"status">):EtaReadiness{
 const ready=Boolean(r.taxId&&r.branchCode&&r.activityCode&&r.certificateReady&&r.itemCodesRegistered);
 return {...r,status:ready?"جاهزة للاختبار":"غير مهيأة"};
}

export function splitSaleJournal(subtotal:number,discount:number,cost:number,payments:{method:string;amountPiasters:number}[]):JournalEntry{
 const lines=payments.map(p=>L(p.method==="CASH"?ACC.cash:p.method==="CREDIT"?ACC.customerCredit:ACC.card,p.amountPiasters));
 if(discount>0)lines.push(L(ACC.discount,discount));
 lines.push(L(ACC.sales,0,subtotal),L(ACC.cogs,cost),L(ACC.inventory,0,cost));
 return {source:"sale",summary:discount?"بيع بخصم":"بيع",lines};
}
export function returnJournal(total:number,restockedCost:number,totalCost:number,method:string):JournalEntry{
 const waste=Math.max(0,totalCost-restockedCost);
 const lines=[L(ACC.returns,total),L(method==="CASH"?ACC.cash:method==="CREDIT"?ACC.customerCredit:ACC.card,0,total)];
 if(restockedCost>0)lines.push(L(ACC.inventory,restockedCost));
 if(waste>0)lines.push(L(ACC.waste,waste));
 if(totalCost>0)lines.push(L(ACC.cogs,0,totalCost));
 return {source:"sale-return",summary:"مرتجع بيع",lines};
}

export function cakeDeliveryJournal(deposit:number,balance:number):JournalEntry{
 const lines:JournalLine[]=[];
 if(balance>0)lines.push(L(ACC.cash,balance));
 if(deposit>0)lines.push(L(ACC.deposit,deposit));
 lines.push(L(ACC.sales,0,deposit+balance));
 return {source:"cake-delivery",summary:"تسليم تورتة — العربون بقى إيراد والباقي اتقبض",lines};
}

export function productionJournal(rawCost:number,conversionCost:number):JournalEntry{
 const lines=[L(ACC.inventory,rawCost+conversionCost)];
 if(rawCost>0)lines.push(L(ACC.raw,0,rawCost));
 // تكلفة التحويل (عمالة/تغليف/مصروفات) مستحقة داخليًا — مش دين مورد،
 // عشان ما تزودش مستحقات الموردين ولا تتلخبط مع دفعاتهم.
 if(conversionCost>0)lines.push(L(ACC.accruedConversion,0,conversionCost));
 return {source:"production",summary:"إنتاج: خامات وتحويل بقوا منتج نهائي",lines};
}
export function adjustJournal(deltaCost:number):JournalEntry{
 return deltaCost<0
  ? {source:"inventory-adjust",summary:"تسوية نقص مخزون",lines:[L(ACC.waste,-deltaCost),L(ACC.inventory,0,-deltaCost)]}
  : {source:"inventory-adjust",summary:"تسوية زيادة مخزون",lines:[L(ACC.inventory,deltaCost),L(ACC.waste,0,deltaCost)]};
}

export function cakeCancelJournal(deposit:number,refund:number):JournalEntry{
 const lines:JournalLine[]=[];
 if(deposit>0)lines.push(L(ACC.deposit,deposit));
 if(refund>0)lines.push(L(ACC.cash,0,refund));
 if(deposit-refund>0)lines.push(L(ACC.sales,0,deposit-refund));
 return {source:"cake-cancel",summary:"إلغاء تورتة — رد عربون والباقي المحتجَز إيراد",lines};
}
export function supplierPaymentJournal(amount:number,method:string):JournalEntry{
 return {source:"supplier-payment",summary:"دفع مستحق مورد",lines:[L(ACC.payable,amount),L(method==="CASH"?ACC.cash:ACC.card,0,amount)]};
}
/** استرداد من مورد بعد مرتجع شراء اتدفع تمنه: الفلوس رجعت، والرصيد
 *  المدين في حساب الموردين (لينا عنده) بيقفل قصاد النقدية/البنك. */
export function supplierRefundJournal(amount:number,method:string):JournalEntry{
 return {source:"supplier-refund",summary:"استرداد من مورد بعد مرتجع شراء مدفوع",lines:[L(method==="CASH"?ACC.cash:ACC.card,amount),L(ACC.payable,0,amount)]};
}

/* ---- قيود النمو: مرتبات / توصيل / ولاء ---- */
/** سلفة موظف: أصل على الموظف، مش مصروف — بتتقفل مع دفع المرتب. */
export function payrollAdvanceJournal(amount:number):JournalEntry{
 return {source:"payroll-advance",summary:"سلفة موظف على المرتب",lines:[L(ACC.advances,amount),L(ACC.cash,0,amount)]};
}
/** دفع مرتب: المصروف = المدفوع + جزء السلفة المتقفل، والباقي كاش/بنك. */
export function payrollPaymentJournal(amount:number,advanceClear:number,method:string):JournalEntry{
 const lines=[L(ACC.payroll,amount+advanceClear)];
 if(advanceClear>0)lines.push(L(ACC.advances,0,advanceClear));
 lines.push(L(method==="BANK"?ACC.card:ACC.cash,0,amount));
 return {source:"payroll-pay",summary:"دفع مرتبات",lines};
}
/** خروج طلب التوصيل: البضاعة لسه ملك المحل لحد التسليم. */
export function deliveryDispatchJournal(cost:number):JournalEntry{
 return {source:"delivery-dispatch",summary:"طلب توصيل خرج من الفرع",lines:[L(ACC.deliveryTransit,cost),L(ACC.inventory,0,cost)]};
}
/** مقدم طلب توصيل: التزام لحد التسليم، مش إيراد. */
export function deliveryPrepaidJournal(amount:number,method:string):JournalEntry{
 return {source:"delivery-prepaid",summary:"مقدم طلب توصيل — التزام لحد التسليم",
  lines:[L(method==="CASH"?ACC.cash:ACC.card,amount),L(ACC.deliveryDeposit,0,amount)]};
}
/** تسليم طلب التوصيل بقبضه الحقيقي: المقدم بيقفل التزامه، وقبض
 *  السائق الفعلي كاش/بنك، والناقص مستحق عند العميل — عمره ما يتقيد
 *  مقبوض كامل وهو ما اتقبضش. */
export function deliveryDeliveredJournal(subtotal:number,fee:number,cost:number,method:string,
  opts?:{prepaidPiasters?:number;collectedPiasters?:number}):JournalEntry{
 const prepaid=opts?.prepaidPiasters??0;
 const collected=opts?.collectedPiasters??Math.max(0,subtotal+fee-prepaid);
 const short=Math.max(0,subtotal+fee-prepaid-collected);
 const lines:JournalLine[]=[];
 if(collected>0)lines.push(L(method==="CASH"?ACC.cash:ACC.card,collected));
 if(prepaid>0)lines.push(L(ACC.deliveryDeposit,prepaid));
 if(short>0)lines.push(L(ACC.customerReceivable,short));
 lines.push(L(ACC.sales,0,subtotal));
 if(fee>0)lines.push(L(ACC.deliveryIncome,0,fee));
 if(cost>0)lines.push(L(ACC.cogs,cost),L(ACC.deliveryTransit,0,cost));
 return {source:"delivery-delivered",
  summary:short>0?"تسليم طلب توصيل — ناقص قبض مستحق عند العميل":"تسليم طلب توصيل وقبض قيمته",lines};
}
/** مرتجع توصيل بعد قبض جزئي: الرد بالمدفوع فعليًا بس، والمستحق
 *  الناقص بيتلغي قصاد المرتجعات — ما بنردش فلوس ما اتقبضتش. */
export function deliveryReturnJournal(total:number,paid:number,short:number,
  restockedCost:number,totalCost:number,method:string):JournalEntry{
 const waste=Math.max(0,totalCost-restockedCost);
 const lines=[L(ACC.returns,total)];
 if(paid>0)lines.push(L(method==="CASH"?ACC.cash:ACC.card,0,paid));
 if(short>0)lines.push(L(ACC.customerReceivable,0,short));
 if(restockedCost>0)lines.push(L(ACC.inventory,restockedCost));
 if(waste>0)lines.push(L(ACC.waste,waste));
 if(totalCost>0)lines.push(L(ACC.cogs,0,totalCost));
 return {source:"delivery-return",summary:"مرتجع توصيل — رد المدفوع وإلغاء المستحق",lines};
}
/** كسب نقاط: التزام على المحل بقيمة النقاط. */
export function loyaltyEarnJournal(value:number):JournalEntry{
 return {source:"loyalty-earn",summary:"نقاط ولاء اتكسبت — التزام",lines:[L(ACC.loyaltyExpense,value),L(ACC.loyaltyLiability,0,value)]};
}
/** استبدال نقاط بقسيمة/رصيد عميل: الالتزام بيتحول لرصيد مستحق للعميل. */
export function loyaltyRedeemJournal(value:number):JournalEntry{
 return {source:"loyalty-redeem",summary:"استبدال نقاط ولاء برصيد عميل",lines:[L(ACC.loyaltyLiability,value),L(ACC.customerCredit,0,value)]};
}

/** إلغاء توصيل بعد الخروج: البضاعة رجعت من الطريق للمخزون، عكس قيد الخروج. */
export function deliveryCancelJournal(cost:number):JournalEntry{
 return {source:"delivery-cancel",summary:"إلغاء طلب توصيل — البضاعة رجعت للمخزون",lines:[L(ACC.inventory,cost),L(ACC.deliveryTransit,0,cost)]};
}

/* ---- قيود الدرج والتسوية والتحويل والتورتة بالطريقة ---- */
export const ACC2 = { ownerCapital:"٣٠١٠ رأس مال/مسحوبات المالك", cashVariance:"٥٠٣٠ فرق درج",
  inventoryGain:"٤٠٥٠ مكسب تسوية مخزون", otherIncome:"٤٠٦٠ إيرادات أخرى" } as const;
const payAcc = (method?: string) => method === "CASH" || !method ? ACC.cash
  : method === "CREDIT" ? ACC.customerCredit : ACC.card;
/** عهدة افتتاح الدرج: نقدية قصاد رأس مال المالك — مش إيراد. */
export function openingCashJournal(amount:number):JournalEntry{
 return {source:"shift-open",summary:"عهدة افتتاح درج",lines:[L(ACC.cash,amount),L(ACC2.ownerCapital,0,amount)]};}
/** قفل الوردية: المعدود بيطلع من الدرج لعهدة المالك/الخزنة، فعهدة
 *  الوردية الجاية ما بتتحسبش نقدية جديدة فوق نفس الفلوس. */
export function closingCashJournal(amount:number):JournalEntry{
 return {source:"shift-close",summary:"قفل وردية — المعدود لعهدة المالك/الخزنة",lines:[L(ACC2.ownerCapital,amount),L(ACC.cash,0,amount)]};}
/** إيداع درج في البنك/الخزنة أو سحب منه — حركة نقدية مش مصروف/إيراد. */
export function drawerDepositJournal(amount:number):JournalEntry{
 return {source:"drawer-deposit",summary:"إيداع من الدرج",lines:[L(ACC.card,amount),L(ACC.cash,0,amount)]};}
export function drawerDrawingJournal(amount:number):JournalEntry{
 return {source:"drawer-drawing",summary:"مسحوبات مالك من الدرج",lines:[L(ACC2.ownerCapital,amount),L(ACC.cash,0,amount)]};}
/** فرق عدّ الدرج: عجز مصروف، زيادة إيراد — بيتقيد مش بيتدفن. */
export function shiftVarianceJournal(variance:number):JournalEntry{
 return variance<0
  ? {source:"shift-variance",summary:"عجز درج وردية",lines:[L(ACC2.cashVariance,-variance),L(ACC.cash,0,-variance)]}
  : {source:"shift-variance",summary:"زيادة درج وردية",lines:[L(ACC.cash,variance),L(ACC2.otherIncome,0,variance)]};}
/** تسوية مخزون: النقص هالك، والزيادة مكسب تسوية — وخامة غير منتج نهائي. */
export function adjustJournal2(deltaCost:number,raw=false):JournalEntry{
 const inv=raw?ACC.raw:ACC.inventory;
 return deltaCost<0
  ? {source:"inventory-adjust",summary:raw?"تسوية نقص خامات":"تسوية نقص مخزون",lines:[L(ACC.waste,-deltaCost),L(inv,0,-deltaCost)]}
  : {source:"inventory-adjust",summary:raw?"تسوية زيادة خامات":"تسوية زيادة مخزون",lines:[L(inv,deltaCost),L(ACC2.inventoryGain,0,deltaCost)]};}
/** سداد تكاليف التحويل المستحقة (عمالة/تغليف) — بيقفل المستحق. */
export function conversionSettlementJournal(amount:number,method="CASH"):JournalEntry{
 return {source:"conversion-settle",summary:"سداد تكاليف إنتاج مستحقة",lines:[L(ACC.accruedConversion,amount),L(payAcc(method),0,amount)]};}
/** تسليم تورتة بطريقة قبض وتكلفة بضاعة لو اتخصمت من مخزون. */
export function cakeDeliveryJournal2(deposit:number,balance:number,balanceMethod="CASH",cost=0):JournalEntry{
 const lines:JournalLine[]=[];
 if(balance>0)lines.push(L(payAcc(balanceMethod),balance));
 if(deposit>0)lines.push(L(ACC.deposit,deposit));
 lines.push(L(ACC.sales,0,deposit+balance));
 if(cost>0)lines.push(L(ACC.cogs,cost),L(ACC.inventory,0,cost));
 return {source:"cake-delivery",summary:"تسليم تورتة — العربون بقى إيراد والباقي اتقبض",lines};}
export function cakeDepositJournal2(amount:number,method="CASH"):JournalEntry{
 return {source:"cake-deposit",summary:"عربون تورتة — التزام مش مبيعات",lines:[L(payAcc(method),amount),L(ACC.deposit,0,amount)]};}
export function cakeCancelJournal2(deposit:number,refund:number,refundMethod="CASH"):JournalEntry{
 const lines:JournalLine[]=[];
 if(deposit>0)lines.push(L(ACC.deposit,deposit));
 if(refund>0)lines.push(L(payAcc(refundMethod),0,refund));
 if(deposit-refund>0)lines.push(L(ACC.sales,0,deposit-refund));
 return {source:"cake-cancel",summary:"إلغاء تورتة — رد عربون والباقي المحتجَز إيراد",lines};}
/** استرجاع نقاط ولاء على مرتجع: عكس قيد الكسب. */
export function loyaltyClawbackJournal(value:number):JournalEntry{
 return {source:"loyalty-clawback",summary:"استرجاع نقاط ولاء على مرتجع",lines:[L(ACC.loyaltyLiability,value),L(ACC.loyaltyExpense,0,value)]};}
/** مرتجع شراء لمورد: خامات خارجة قصاد تخفيض المستحق. */
export function purchaseReturnJournal(amount:number,inventoryCost=amount):JournalEntry{
 // المستحق بيقل بسعر الشراء، والمخزون بيقل بتكلفة التشغيلة اللي خرجت
 // فعلًا — الفرق هالك/مكسب تسوية صريح، مش رقم مخفي في حساب الخامات.
 const lines=[L(ACC.payable,amount)];
 if(inventoryCost>amount)lines.push(L(ACC.waste,inventoryCost-amount));
 if(amount>inventoryCost)lines.push(L(ACC2.inventoryGain,0,amount-inventoryCost));
 lines.push(L(ACC.raw,0,inventoryCost));
 return {source:"purchase-return",summary:"مرتجع شراء لمورد",lines};
}
/** إلغاء شراء قبل الاستلام الفعلي/بعد رد البضاعة: عكس قيد الشراء. */
export function purchaseCancelJournal(amount:number):JournalEntry{
 return {source:"purchase-cancel",summary:"إلغاء شراء",lines:[L(ACC.payable,amount),L(ACC.raw,0,amount)]};}
