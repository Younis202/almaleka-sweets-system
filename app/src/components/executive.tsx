"use client";
/** البسيط والمراسلات — البسيط ملخص قصير: أرقام + أهم قرارات كصفوف
 *  (قرار + زرار) + اسأل السيستم + رسايل مستنية، من غير hero فاضي.
 *  المراسلات قائمة هادية: أكشن رئيسي واحد لكل رسالة والباقي في ⋯. */
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n, translateText } from "@/lib/i18n";
import { Mic, Send, LayoutGrid } from "lucide-react";
import type { Snapshot, WorkMessageDTO } from "@/lib/types";
import { ar, egp, pct, qtyLabel } from "@/lib/format";
import { pinDigits } from "./money-input";
import { messageCreateAction, messageAckAction, messageDoneAction, messageEscalateAction, summaryMessageAction, verifyPinAction, transferApproveAction } from "@/app/actions";
import { useAction } from "./use-action";
import { PageHeader, Section, StatStrip, StatusBadge, RowMenu, MenuItem, Tabs, Empty } from "./ui";
import { askRag, looksLikeRagQuestion, RagCitations } from "./rag-client";
import { erxActions, erxBrief, erxQueueSummary } from "@/lib/domain/erx";
import type { RagCitation } from "@/lib/domain/rag";

const KIND: Record<string,string> = { ANNOUNCE:"إعلان", TASK:"مهمة", REQUEST:"طلب", ALERT:"تنبيه", NOTE:"ملحوظة" };
const CH: Record<string,string> = { ALL:"الكل", BRANCH:"فرع", FACTORY:"المصنع", MANAGEMENT:"الإدارة" };

/** تطبيع بحث: همزات/ة/ى/تشكيل/أرقام عربية — «المطافى» تلاقي «المطافي» */
export const normSearch = (x: string) => x.toLowerCase()
  .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
  .replace(/[ً-ٰٟـ]/g, "")
  .replace(/[إأآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
  .replace(/ؤ/g, "و").replace(/ئ/g, "ي")
  .replace(/[؟?!،؛:()"«»]/g, " ").replace(/\s+/g, " ").trim();
const searchTokens = (x: string) => normSearch(x).split(" ")
  .map((w) => w.replace(/^ال/, "")).filter((w) => w.length > 2);
/** مطابقة كيان بالاسم العربي أو ترجمته الإنجليزية — كل كلمات الاسم أو
 *  كلمة مميزة واحدة، والغامض بيرجع أكتر من واحد بدل اختيار صامت. */
function matchEntities<T extends { name: string }>(list: T[], q: string): T[] {
  const nq = normSearch(q), qt = new Set(searchTokens(q));
  const scored = list.map((x) => {
    const names = [x.name, translateText(x.name)];
    let best = 0;
    for (const name of names) {
      const nn = normSearch(name), nt = searchTokens(name);
      if (nn && nq.includes(nn)) best = Math.max(best, 100);
      else if (nt.length && nt.every((w) => qt.has(w))) best = Math.max(best, 80);
      else if (nt.some((w) => w.length >= 4 && qt.has(w))) best = Math.max(best, 50);
    }
    return { x, best };
  }).filter((r) => r.best > 0).sort((a, b) => b.best - a.best);
  if (!scored.length) return [];
  return scored.filter((r) => r.best === scored[0].best).map((r) => r.x);
}

/** اللي مستني قرار المالك — مصدر واحد للبسيط والسؤال، عشان العدد ما يختلفش */
export function decisionLines(data: Snapshot): {text:string;meta:string;screen:string;sub?:string;action:string;transferId?:string;impactPiasters:number;impactBasis:string;lane:string;why:string}[] {
  /* ERX: طابور التنفيذ مرتّب بالأثر × الاستعجال — مصدر واحد للبسيط والسؤال */
  return erxActions(data).map(a=>({text:a.text,meta:a.meta,screen:a.screen,sub:a.sub,action:a.action,transferId:a.transferId,impactPiasters:a.impactPiasters,impactBasis:a.impactBasis,lane:a.lane,why:a.why}));
}
/** ملخص طابور ERX الصادق بديل رقم تميّز التشغيل المخترع. */
export function erxQueueLabel(data: Snapshot): string {
  const q = erxQueueSummary(data);
  if (!q.total) return "طابور التنفيذ فاضي";
  return `طابور التنفيذ ${ar(q.total)}: دلوقتي ${ar(q.lanes.now)} · النهاردة ${ar(q.lanes.today)} · خطة ${ar(q.lanes.plan)}`
    + (q.measuredImpactPiasters > 0 ? ` · أثر مقاس ${egp(q.measuredImpactPiasters)} ج على المحك` : "")
    + (q.unmeasuredCount > 0 ? ` · ${ar(q.unmeasuredCount)} أثره غير مقاس` : "");
}
export function answerQuestion(data: Snapshot, q: string): string {
  const raw = q.trim(); if (!raw) return "";
  if (data.user.role !== "OWNER" && data.user.role !== "ADMIN")
    return "دي من بيانات الإدارة. اسأل من زرار «اتكلم» عن شغل دورك.";
  // مركّب يتفصل عند موضوع جديد بس — «و» جوه اسم صنف/فرع ما تكسرش السؤال
  const parts = raw.split(/\s+و(?=(?:الهامش|المبيعات|بيعنا|الهالك|المصروفات|الموردين|الدرج|التورت|الرسايل|خطة|أحسن|احسن|أضعف|اضعف|صافي|الهدف|هدف|الورديات|التحويلات|الصلاحية))|\s+and\s+(?=(?:the\s+)?(?:margin|sales|waste|expenses|suppliers|drawer|cakes|messages|forecast|best|weakest|net|target|shifts|transfers))/i)
    .map(x=>x.trim()).filter(Boolean);
  if (parts.length > 1) {
    const answers = [...new Set(parts.map(p=>answerOne(data,p)))].filter(a=>a && !a.startsWith("اسألني عن:"));
    if (answers.length) return answers.join(" ");
  }
  return answerOne(data, raw);
}
function answerOne(data: Snapshot, q: string): string {
  const t = q.trim(); if (!t) return "";
  const n = normSearch(t);
  const has = (re: RegExp) => re.test(n) || re.test(t.toLowerCase());
  // مدير مربوط بفرع نطاقه فرعه — حتى لو الـsnapshot فيها الكل
  const scopeBranch = data.user.role === "ADMIN" && data.user.branchId ? data.user.branchId : null;
  const branchDay = scopeBranch ? data.branchDay.filter(b=>b.branchId===scopeBranch) : data.branchDay;
  const rows = scopeBranch ? data.owner.rows.filter(r=>r.branchId===scopeBranch) : data.owner.rows;
  const sales = branchDay.reduce((a,b)=>a+b.salesPiasters,0);
  const yest = branchDay.reduce((a,b)=>a+b.yesterdayPiasters,0);
  const open = data.messages.filter(m=>m.status!=="DONE")
    .sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
  const month = has(/الشهر|الفتره|period|month/);
  const todayScope = has(/النهارده|اليوم|today/);
  const branchHits = matchEntities(data.branches.filter(b=>b.kind==="SHOP"), t);
  const productHits = matchEntities(data.products.filter(p=>p.active), t);
  const supplierHits = matchEntities(data.ops.supplierBalances, t);

  /* رسايل: أحدث/أقدم/بحث جوه العنوان والنص */
  if (has(/رسايل|مراسلات|messages?|inbox/)) {
    const term = t.split(/\s+عن\s+/)[1]?.trim();
    if (term && !/^(النهارده|امبارح)/.test(term)) {
      const hits = data.messages.filter(m=>normSearch(`${m.title} ${m.body}`).includes(normSearch(term)));
      return hits.length
        ? `لقيت ${ar(hits.length)} رسالة عن «${term}»، أحدثها: «${[...hits].sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0].title}».`
        : `مفيش رسايل عن «${term}».`;
    }
    if (!open.length) return "مفيش رسايل مفتوحة. الدنيا نضيفة.";
    const urgent = open.filter(m=>m.priority==="URGENT").length;
    return `عندك ${ar(open.length)} رسالة مفتوحة${urgent?`، منهم ${ar(urgent)} عاجلة`:""}. أحدثهم: «${open[open.length-1].title}»، وأقدمهم: «${open[0].title}»${data.meta.truncated.messages?" (القائمة مسقوفة — فيه أقدم في المراسلات)":""}.`;
  }
  if (has(/اهم حاجه|أهم حاجة|اعمل ايه دلوقتي|what matters most|next action/)) { const b=erxBrief(data);
    return b.top.length ? `${b.headline} وبعدها ${b.top.slice(1).map(x=>x.text).join("، ")||"مفيش"}. ${erxQueueLabel(data)}.`
      : "مفيش حاجة مستنية تنفيذ. طابور التنفيذ فاضي."; }
  if (has(/مستني قراري|قراراتي|محتاج قراري|needs my decision|decisions waiting/)) { const d=decisionLines(data);
    return d.length ? `عندك ${ar(d.length)} قرار مستني: ${d.slice(0,4).map(x=>x.text).join("؛ ")}.${d.length>4?` ولسه ${ar(d.length-4)} تحت في «مستني قرارك».`:""}` : "مفيش حاجة مستنية قرارك. الدنيا نضيفة."; }
  if (has(/كلمني عن النهارده|ملخص|اخبار الشغل|briefing|summary of today|how is today/) && !branchHits.length && !productHits.length) {
    const m=data.owner.monthSalesPiasters?((data.owner.monthSalesPiasters-data.owner.monthCostPiasters)/data.owner.monthSalesPiasters)*100:0;
    const best=[...rows].sort((a,b)=>b.salesPiasters-a.salesPiasters)[0];
    const d=decisionLines(data);
    return `${sales?`بيعنا النهاردة ${egp(sales)} ج في ${ar(branchDay.reduce((a,b)=>a+b.invoices,0))} فاتورة${yest?`، ${sales>=yest?"أعلى":"أقل"} من امبارح بـ${pct(Math.abs((sales-yest)/yest*100),1)}`:""}`:`لسه مفيش بيع النهاردة، وامبارح بيعنا ${egp(yest)} ج`}. هامش آخر ٢٥ يوم ${pct(m,1)}، والأدراج ${egp(data.owner.drawerCashPiasters)} ج.${best?` أحسن فرع ${best.branchName} بـ${pct(best.targetPct)} من الهدف.`:""} ${d.length?`مستني قرارك ${ar(d.length)}، أولهم: ${d[0].text}.`:"مفيش قرارات مستنية."}${open.length?` ورسايل مفتوحة ${ar(open.length)}.`:""}`; }
  /* صافي ربح الفترة — بعد تكلفة البضاعة والمصروفات، ومتسمي باسمه */
  if (has(/صافي|net profit|bottom line/)) {
    if (branchHits.length === 1) {
      const r = rows.find(x=>x.branchId===branchHits[0].id);
      return r ? `صافي ${r.branchName} لوحده مش محسوب (المصروفات مش متقسمة فرع هنا) — هامشه الإجمالي ${pct(r.marginPct)} على مبيعات ${egp(r.salesPiasters)} ج آخر ٢٥ يوم.` : "لسه مفيش بيانات للفرع ده.";
    }
    const net = data.owner.netProfitPiasters;
    if (net === null || net === undefined)
      return "الصافي العام مش محسوب لحساب مربوط بفرع — المحاسبة العامة للمالك، وهامش فرعك باين في بطاقته.";
    const b = data.owner.netBreakdown;
    return `صافي حقيقي آخر ٢٥ يوم ${egp(net)} ج من القيود — إيراد ${egp(b?.revenuePiasters ?? 0)} ج ناقص تكلفة بضاعة ${egp(b?.cogsPiasters ?? 0)} ومرتبات ${egp(b?.payrollPiasters ?? 0)} وهالك ${egp(b?.wastePiasters ?? 0)} ومصروفات ${egp(b?.expensesPiasters ?? 0)} وولاء ${egp(b?.loyaltyPiasters ?? 0)} وفرق درج ${egp(b?.variancePiasters ?? 0)} ج. عربون التورت التزام مش إيراد لحد التسليم.`;
  }
  /* مورد بعينه / رصيد دائن / إجمالي المستحق */
  if (supplierHits.length && has(/مورد|علينا|رصيد|دائن|حساب|supplier|owe|credit|balance/)) {
    return supplierHits.map(x=>x.duePiasters>0
      ? `علينا لـ${x.name} ${egp(x.duePiasters)} ج (مشتريات ${egp(x.purchasedPiasters)} ج، اتدفع ${egp(x.paidPiasters)} ج).`
      : x.duePiasters<0
        ? `${x.name} لينا عنده ${egp(-x.duePiasters)} ج قابلة للاسترداد — مرتجع اتدفع تمنه.`
        : `حساب ${x.name} خالص، مفيش مستحق.`).join(" ");
  }
  if (has(/موردين|ديون|علينا كام|suppliers?|what do we owe/)) {
    const due=data.ops.supplierBalances.filter(x=>x.duePiasters>0).sort((a,b)=>b.duePiasters-a.duePiasters);
    const credit=data.ops.supplierBalances.filter(x=>x.duePiasters<0);
    const advance=data.ops.supplierBalances.filter(x=>(x.advancePiasters??0)>0);
    const total=due.reduce((a,x)=>a+x.duePiasters,0);
    if (!due.length && !credit.length && !advance.length) return "مفيش مستحقات موردين مفتوحة. حساباتهم خالصة.";
    return `${due.length?`علينا للموردين ${egp(total)} ج. أكبرهم: ${due.slice(0,3).map(x=>`${x.name} ${egp(x.duePiasters)} ج`).join("، ")}.`:"مفيش مستحق موردين."}${credit.length?` ولينا عند ${credit.map(x=>`${x.name} ${egp(-x.duePiasters)} ج`).join("، ")} قابلة للاسترداد.`:""}${advance.length?` ودفعات مقدمة على طلبات لسه ما استلمتش عند ${advance.map(x=>`${x.name} ${egp(x.advancePiasters??0)} ج`).join("، ")} — دي مش رصيد للاسترداد.`:""}`; }
  /* صنف بعينه: سعر/باقي/توقّع — والمكرر بالاسم يتعرض كله */
  if (productHits.length && has(/بكام|سعر|تمن|price|باقي|مخزون|عندنا|stock|left|توقع|بكره|forecast/)) {
    const branch = branchHits.length === 1 ? branchHits[0] : null;
    // مدير مربوط: مخزون فرع تاني غايب من الـsnapshot مش صفر — السعر
    // عام ويتجاوب، الباقي/التوقّع لفرع بره نطاقه ما يتخترعش صفر.
    if (branch && scopeBranch && branch.id !== scopeBranch
        && !has(/بكام|سعر|تمن|price/))
      return `نطاقك ${data.branches.find(x=>x.id===scopeBranch)?.name ?? "فرعك"} بس — مخزون ${branch.name} مش في نطاقك.`;
    return productHits.map(p=>{
      if (has(/بكام|سعر|تمن|price/))
        return `${p.name}${productHits.length>1?` (${p.category})`:""}: ${egp(p.pricePiasters)} ج ${p.sellBy==="WEIGHT"?"الكيلو":p.sellBy==="BOX"?"العلبة":"القطعة"}.`;
      if (has(/توقع|بكره|forecast/)) {
        const f = data.ops.forecast.find(x=>x.productId===p.id);
        return f ? `${p.name} متوقع بكرة ${qtyLabel(f.forecastQtyMilli,p.sellBy)}، ومخزونه ${qtyLabel(f.stockQtyMilli,p.sellBy)}${f.suggestedBatches?`، والمقترح ${ar(f.suggestedBatches)} تشغيلة`:""}.`
          : `${p.name} لسه مالوش توقّع كافي — مخزونه ${qtyLabel(Object.values(p.stockByBranch).reduce((a,b)=>a+b,0),p.sellBy)}.`;
      }
      const stock = branch ? (p.stockByBranch[branch.id] ?? 0)
        : Object.entries(p.stockByBranch).filter(([id])=>data.branches.find(b=>b.id===id)?.kind==="SHOP")
            .reduce((a,[,v])=>a+v,0);
      const exp = branch ? p.nearestExpiryByBranch[branch.id] : null;
      return `باقي ${p.name}${productHits.length>1?` (${p.category})`:""} ${qtyLabel(stock,p.sellBy)}${branch?` في ${branch.name}`:" في الفروع"}${exp?new Date(exp).getTime()<=Date.now()?"، وفيه تشغيلة منتهية اعزلها":`, وأقرب صلاحية ${new Date(exp).toLocaleDateString("ar-EG",{day:"numeric",month:"long"})}`:""}.`;
    }).join(" ");
  }
  /* فرع بعينه قبل المواضيع العامة */
  if (branchHits.length > 1 && has(/باع|بيع|مبيعات|كام|هالك|هامش|هدف|sales|waste|margin|target/))
    return `قصدك أنهي فرع؟ ${branchHits.map(b=>b.name).join(" ولا ")}؟`;
  if (branchHits.length === 1) {
    const b = branchHits[0];
    if (scopeBranch && b.id !== scopeBranch) return `نطاقك ${data.branches.find(x=>x.id===scopeBranch)?.name ?? "فرعك"} بس — بيانات ${b.name} مش في نطاقك.`;
    const day=data.branchDay.find(x=>x.branchId===b.id);
    const row=data.owner.rows.find(r=>r.branchId===b.id);
    if (has(/هالك|waste/)) return `هالك ${b.name} ${pct(row?.wastePct ?? day?.wastePct ?? 0,1)} والحد ${pct(data.wasteLimitBps/100)}.`;
    if (has(/هامش|margin/)) return row?`هامش ${b.name} آخر ٢٥ يوم ${pct(row.marginPct)} على مبيعات ${egp(row.salesPiasters)} ج.`:"لسه مفيش بيانات هامش للفرع ده.";
    if (has(/هدف|target/)) return row?`${b.name} ${pct(row.targetPct)} من هدف الفترة، وبيع النهاردة ${egp(day?.salesPiasters??0)} ج من هدف يومي ${egp(b.targetPiasters)} ج.`:"لسه مفيش هدف مسجل للفرع ده.";
    if (has(/امبارح|yesterday/)) return `${b.name} باع امبارح ${egp(day?.yesterdayPiasters??0)} ج، والنهاردة لحد دلوقتي ${egp(day?.salesPiasters??0)} ج.`;
    if (has(/باع|بيع|مبيعات|كام|sales/))
      return month && row
        ? `${b.name} باع آخر ٢٥ يوم ${egp(row.salesPiasters)} ج (${pct(row.targetPct)} من الهدف، هامش ${pct(row.marginPct)}).`
        : `${b.name} باع النهاردة ${egp(day?.salesPiasters??0)} ج في ${ar(day?.invoices??0)} فاتورة${row?`، وفي آخر ٢٥ يوم ${egp(row.salesPiasters)} ج (${pct(row.targetPct)} من الهدف)`:""}.`;
  }
  if (has(/اضعف فرع|اقل فرع|اوحش فرع|weakest|worst branch/)) {
    if (todayScope) { const d=[...branchDay].sort((a,b)=>a.salesPiasters-b.salesPiasters)[0];
      const name=data.branches.find(b=>b.id===d?.branchId)?.name;
      return d?`أضعف فرع النهاردة ${name}: ${egp(d.salesPiasters)} ج في ${ar(d.invoices)} فاتورة.`:"لسه مفيش بيانات فروع."; }
    const r=[...rows].sort((a,b)=>a.salesPiasters-b.salesPiasters)[0];
    return r?`أضعف فرع آخر ٢٥ يوم ${r.branchName}: ${egp(r.salesPiasters)} ج، ${pct(r.targetPct)} من الهدف، هامش ${pct(r.marginPct)} وهالك ${pct(r.wastePct,1)}.`:"لسه مفيش بيانات فروع."; }
  if (has(/احسن فرع|افضل فرع|best branch|top branch/)) {
    if (todayScope) { const d=[...branchDay].sort((a,b)=>b.salesPiasters-a.salesPiasters)[0];
      const name=data.branches.find(b=>b.id===d?.branchId)?.name;
      return d?`أحسن فرع النهاردة ${name}: ${egp(d.salesPiasters)} ج في ${ar(d.invoices)} فاتورة.`:"لسه مفيش بيانات فروع."; }
    const r=[...rows].sort((a,b)=>b.salesPiasters-a.salesPiasters)[0];
    return r?`أحسن فرع آخر ٢٥ يوم ${r.branchName}: ${egp(r.salesPiasters)} ج، ${pct(r.targetPct)} من الهدف، هامش ${pct(r.marginPct)}.`:"لسه مفيش بيانات فروع."; }
  if (has(/مصروفات|مصاريف|expenses|spending/)) { const top=data.expenses.slice(0,3);
    return `مصروفات آخر ٢٥ يوم ${egp(data.owner.monthExpensesPiasters)} ج.${top.length?` آخرها: ${top.map(e=>`${e.category} ${egp(e.amountPiasters)} ج`).join("، ")}.`:""}`; }
  if (has(/امبارح|امس|yesterday/) && has(/بيعنا|بعنا|مبيعات|sales|sold/))
    return `بيعنا امبارح ${egp(yest)} ج، والنهاردة لحد دلوقتي ${egp(sales)} ج.`;
  if (has(/بكره|خطه|توقع|ننتج|forecast|tomorrow/)) { const o=data.ops;
    if(!o.ready) return `لسه بنجمّع بيانات — خطة بكرة بعد ٧ أيام بيع كاملة (عندنا ${ar(o.activeDays)}).`;
    const top=o.forecast.filter(f=>f.suggestedBatches!==null&&f.suggestedBatches>0);
    return `مبيعات بكرة المتوقعة ${o.tomorrowSalesPiasters!==null?egp(o.tomorrowSalesPiasters)+" ج":"—"}${o.wapePct!=null?` (خطأ التوقّع WAPE ${pct(o.wapePct,1)})`:""}. ${top.length?"الإنتاج المقترح: "+top.slice(0,3).map(f=>`${ar(f.suggestedBatches!)} تشغيلة ${f.productName}`).join("، ")+(top.length>3?` ولسه ${ar(top.length-3)} صنف`:"")+".":"المخزون يكفي بكرة."}${o.expiryRisk.length?` وخطر انتهاء: ${o.expiryRisk.slice(0,2).map(r=>`${r.productName} في ${r.branchName}`).join("، ")}.`:""}`; }
  if (has(/تحويل|transfers?/)) { const pend=data.transfers.filter(x=>x.status==="PENDING"), diff=data.transfers.filter(x=>x.status==="RECEIVED_DIFF"), transit=data.transfers.filter(x=>x.status==="IN_TRANSIT");
    if(!pend.length&&!diff.length&&!transit.length) return "مفيش تحويلات مستنية ولا في الطريق.";
    return `${pend.length?`${ar(pend.length)} تحويل مستني اعتمادك: ${pend.slice(0,4).map(x=>`${x.code} من ${x.fromName} لـ${x.toName}`).join("؛ ")}${pend.length>4?` ولسه ${ar(pend.length-4)}`:""}. `:""}${diff.length?`${ar(diff.length)} وصل بفرق ومستني تقفله: ${diff.map(x=>x.code).join("، ")}. `:""}${transit.length?`${ar(transit.length)} في الطريق.`:""}`.trim(); }
  if (has(/ما قفل|مقفلش|قفلش|ورديات|ورديه|الدرج|drawer|shift|not closed/)) { const openS=data.shifts.filter(s=>s.status==="OPEN");
    return openS.length?`${ar(openS.length)} وردية لسه ما اتقفلتش: ${openS.slice(0,4).map(s=>`${s.userName} في ${s.branchName}`).join("، ")}${openS.length>4?` ولسه ${ar(openS.length-4)}`:""}. المتوقع في الأدراج ${egp(data.owner.drawerCashPiasters)} ج بنفس حساب القفل${data.meta.truncated.shifts?" (قائمة الورديات مسقوفة)":""}.`:"كل الورديات مقفولة. مفيش درج مفتوح."; }
  if (has(/تورت|cakes?/)) { const o=data.cakes.filter(c=>c.status!=="DELIVERED"&&c.status!=="CANCELLED");
    const late=o.filter(c=>new Date(c.pickupAt).getTime()<Date.now());
    if (has(/متاخر|late/)) return late.length?`${ar(late.length)} طلب تورتة متأخر عن ميعاده: ${late.slice(0,4).map(c=>`${c.customerName} (${c.branchName})`).join("، ")}${late.length>4?` ولسه ${ar(late.length-4)}`:""}.`:"مفيش تورت متأخرة عن ميعادها.";
    return `طلبات تورت مفتوحة ${ar(o.length)}، جاهز منها ${ar(o.filter(c=>c.status==="READY").length)}${late.length?`، ومتأخر ${ar(late.length)}`:""}، وعربونات ملتزمين بيها ${egp(data.owner.depositLiabilityPiasters)} ج.`; }
  if (has(/هدف|target/)) return rows.length?rows.map(r=>`${r.branchName} ${pct(r.targetPct)} من الهدف`).join(" · ")+".":"لسه مفيش أهداف مسجلة.";
  if (has(/هالك|هدر|waste/)) return `الهالك ${pct(data.owner.wastePct,1)} والحد المسموح ${pct(data.wasteLimitBps/100)}. كل فرع: ${rows.map(r=>`${r.branchName} ${pct(r.wastePct,1)}`).join("، ")}.`;
  if (has(/صلاحي|منتهي|expir/)) {
    const expired=data.inventory.filter(i=>i.expiresAt&&new Date(i.expiresAt).getTime()<=Date.now());
    const soon=data.inventory.filter(i=>i.expiresAt&&new Date(i.expiresAt).getTime()>Date.now()&&new Date(i.expiresAt).getTime()<Date.now()+86400000);
    if (!expired.length&&!soon.length) return "مفيش حاجة منتهية ولا صلاحيتها بتخلص النهاردة.";
    return `${expired.length?`منتهي واعزله: ${expired.slice(0,4).map(i=>`${i.itemName} (${i.branchName})`).join("، ")}${expired.length>4?` ولسه ${ar(expired.length-4)}`:""}. `:""}${soon.length?`صلاحيته بتخلص النهاردة: ${soon.slice(0,4).map(i=>`${i.itemName} (${i.branchName})`).join("، ")}.`:""}`.trim(); }
  if (has(/هامش|margin|ربح|profit/)) { const m=data.owner.monthSalesPiasters?((data.owner.monthSalesPiasters-data.owner.monthCostPiasters)/data.owner.monthSalesPiasters)*100:0;
    return `هامش آخر ٢٥ يوم ${pct(m,1)} على مبيعات ${egp(data.owner.monthSalesPiasters)} ج، وبيع النهاردة ${egp(sales)} ج.`; }
  if (has(/بيعنا|بعنا|مبيعات|ايراد|sales|revenue|sold/)) {
    if (month) return `مبيعات آخر ٢٥ يوم ${egp(data.owner.monthSalesPiasters)} ج، وبيع النهاردة لحد دلوقتي ${egp(sales)} ج.`;
    const m=data.owner.monthSalesPiasters?((data.owner.monthSalesPiasters-data.owner.monthCostPiasters)/data.owner.monthSalesPiasters)*100:0;
    return sales?`بيعنا النهاردة ${egp(sales)} ج${yest?` (⁦${sales>=yest?"+":"−"}${pct(Math.abs((sales-yest)/yest*100),1)}⁩ عن أمس)`:""}، وهامش آخر ٢٥ يوم ${pct(m)}.`:`لسه مفيش بيع النهاردة، وامبارح بيعنا ${egp(yest)} ج، وهامش آخر ٢٥ يوم ${pct(m)}.`; }
  if (has(/مخزون|باقي|stock|left/)) { const low=data.products.filter(p=>p.active&&Object.values(p.stockByBranch).some(v=>v<p.minStockQtyMilli));
    return low.length?`تحت الحد: ${low.slice(0,5).map(p=>p.name).join("، ")}${low.length>5?` ولسه ${ar(low.length-5)} صنف`:""}.`:"المخزون فوق الحد الأدنى في كل الفروع."; }
  return "اسألني عن: كلمني عن النهاردة، إيه اللي مستني قراري، صافي الربح، مين ما قفلش ورديته، التحويلات المستنية، التورت المتأخرة، بيعنا كام، خطة بكرة، الهالك في كل فرع، المصروفات، الموردين، سعر أو باقي صنف، أو الدرج.";
}


const closeMenus = () =>
  document.querySelectorAll("details[open]").forEach((d) => d.removeAttribute("open"));

export default function Executive({ data, notify, go, mode, onSwitch, refresh, headerExtra, customerPresent }: {
  data: Snapshot; notify:(m:string,e?:boolean)=>void; go:(s:string,sub?:string)=>void;
  mode:"simple"|"full"; onSwitch:(m:"simple"|"full")=>void; refresh?:()=>void; headerExtra?:ReactNode; customerPresent?:boolean;
}) {
  const { locale } = useI18n(); const en = locale==="en";
  const privileged = data.user.role==="OWNER" || data.user.role==="ADMIN";
  const canDone = (m:WorkMessageDTO)=> privileged || m.assigneeId===data.user.id || m.createdById===data.user.id;
  const [q,setQ]=useState(""); const [ans,setAns]=useState("");
  const [thread,setThread]=useState<{q:string;a:string}[]>([]); const [listening,setListening]=useState(false);
  const [citations,setCitations]=useState<RagCitation[]>([]);
  const [ragOptions,setRagOptions]=useState<string[]>([]);
  const [kind,setKind]=useState("TASK"); const [priority,setPriority]=useState("NORMAL");
  const [title,setTitle]=useState(""); const [body,setBody]=useState("");
  const [branchId,setBranchId]=useState(privileged ? "" : (data.user.branchId ?? "")); const [assigneeId,setAssigneeId]=useState("");
  const [channel,setChannel]=useState("ALL");
  const [msgQ,setMsgQ]=useState(""); const [archive,setArchive]=useState(false);
  const [linked,setLinked]=useState(""); const [attach,setAttach]=useState<{name:string;data:string}|null>(null);
  const [showAllDecisions,setShowAllDecisions]=useState(false);
  const [showAllMsgs,setShowAllMsgs]=useState(false);
  const [msgsShown,setMsgsShown]=useState(9);
  const [fullTab,setFullTab]=useState<"msgs"|"compose"|"rules">("msgs");
  const [approveId,setApproveId]=useState<string|null>(null); const [approvePin,setApprovePin]=useState("");
  const approveTransfer=(id:string)=>run(async()=>{
    const ok=await verifyPinAction(approvePin,"transfer-approve",{entityId:id});
    if(!ok.ok) return ok;
    return transferApproveAction(id, ok.token);
  },()=>{ setApproveId(null); setApprovePin(""); refresh?.(); });
  const { pending: busy, run } = useAction(notify);
  const open = data.messages.filter(m=>m.status!=="DONE");
  const shown = (channel==="ALL" ? data.messages : data.messages.filter(m=>m.channel===channel))
    .filter(m=>archive ? m.status==="DONE" : m.status!=="DONE")
    .filter(m=>!msgQ.trim() || normSearch(`${m.title} ${m.body} ${m.createdByName} ${m.linkedLabel ?? ""}`).includes(normSearch(msgQ)));
  const decisions = useMemo(()=>decisionLines(data),[data]);
  const best = [...data.owner.rows].sort((a,b)=>b.salesPiasters-a.salesPiasters)[0];
  /* المواضيع المعروفة بتتجاوب محليًا من الـsnapshot زي ما هي؛ سؤال
     وصفة/خامة/عميل/مساعدة أو سؤال المحلي ما عرفوش بيروح للـRAG على
     الخادم ويرجع بمصادره. */
  const askGen=useRef(0);
  const shown0=(a:string)=>en?translateText(a):a;
  const record=(text:string,a:string)=>{ setAns(a); if(text.trim()&&a) setThread(t=>[...t.slice(-11),{q:text.trim(),a}]); };
  const ask=async(text=q):Promise<string>=>{
    // سؤال أحدث يبطل اللي قبله: إجابة بطيئة ما تدهسش إجابة سؤال
    // اتسأل بعدها ولا تتقال بصوت على إنها جوابه
    const gen=++askGen.current;
    if(customerPresent){ const a=shown0("زبون واقف — الأرقام الداخلية مقفولة من الشاشة والصوت لحد ما يتقفل بالرقم السري"); record(text,a); setCitations([]); return a; }
    const local=answerQuestion(data,text);
    const localMiss=local.startsWith("اسألني عن:");
    // عميل/طلب توصيل شغل RAG (بيانات كيان بعينه) — المحلي ما بيجاوبهمش،
    // فما يقعش في «اسألني عن» ولا يخترع. طلبات التورت محلية زي ما هي.
    const ragQ=looksLikeRagQuestion(text)
      || (/عميل|زبون|اوردر|أوردر|طلب توصيل|customer|delivery order/i.test(text)
        && !/تورت|cake/i.test(text));
    const shown=(a:string)=>en?translateText(a):a;
    if(!ragQ && !localMiss){ const a=shown(local); record(text,a); setCitations([]); return a; }
    const rag=await askRag(text,en?"en":"ar",customerPresent);
    if(gen!==askGen.current) return "";
    if(rag && rag.status!=="unknown"){ const a=shown(rag.answer);
      record(text,a); setCitations(rag.citations);
      setRagOptions(rag.status==="ambiguous" ? rag.options ?? [] : []);
      return a; }
    if(rag && localMiss){ const a=shown(rag.answer); record(text,a); setCitations([]); return a; }
    const a=shown(local); record(text,a); setCitations([]); return a;
  };
  const speakAnswer=(text:string,again:()=>void)=>{ try{
      const u=new SpeechSynthesisUtterance(text); u.lang=en?"en-US":"ar-EG"; u.rate=1.02;
      const v=speechSynthesis.getVoices().find(x=>x.lang.toLowerCase().startsWith(en?"en":"ar"));
      if(v) u.voice=v;
      let done=false; const finish=()=>{ if(!done){done=true; again();} };
      u.onend=finish; u.onerror=finish;
      speechSynthesis.cancel(); speechSynthesis.speak(u);
      setTimeout(finish, Math.min(14000, 2000+text.length*95));
    }catch{ again(); } };
  const speak=(followUp=false)=>{ const w=window as never as {SpeechRecognition?:new()=>{lang:string;interimResults:boolean;onresult:(e:{results:ArrayLike<ArrayLike<{transcript:string}>&{isFinal:boolean}>})=>void;onerror:(()=>void)|null;onend:(()=>void)|null;start:()=>void;stop:()=>void};webkitSpeechRecognition?:new()=>{lang:string;interimResults:boolean;onresult:(e:{results:ArrayLike<ArrayLike<{transcript:string}>&{isFinal:boolean}>})=>void;onerror:(()=>void)|null;onend:(()=>void)|null;start:()=>void;stop:()=>void}};
    const SR=w.SpeechRecognition||w.webkitSpeechRecognition;
    if(!SR){ if(!followUp) notify("المتصفح ده مش بيدعم الكلام — اكتب سؤالك",true); return; }
    const r=new SR(); r.lang=en?"en-US":"ar-EG"; r.interimResults=true;
    r.onresult=(e)=>{ const res=e.results[e.results.length-1]; const text=res[0].transcript; setQ(text);
      if(!res.isFinal) return;
      setListening(false);
      // الإجابة تتقال بصوت، وبعدها يسمع سؤال متابعة واحد («والهالك؟») من غير لمس
      void ask(text).then(a=>{ if(a) speakAnswer(a,()=>{ if(!followUp) setTimeout(()=>speak(true),350); }); }); };
    r.onerror=()=>{setListening(false); if(!followUp) notify("ما سمعتكش كويس — جرّب تاني أو اكتب سؤالك",true);};
    r.onend=()=>setListening(false); setListening(true);
    try{ r.start(); }catch{ setListening(false); } };
  const send=()=>{ const [linkedType,linkedId]=linked?linked.split(":"):[]; 
    run(()=>messageCreateAction({kind,priority,title,body,branchId:branchId||undefined,assigneeId:assigneeId||undefined,
      linkedType:linkedType||undefined,linkedId:linkedId||undefined,
      attachmentName:attach?.name,attachmentData:attach?.data}),
    ()=>{setTitle("");setBody("");setLinked("");setAttach(null);setArchive(false);
      setChannel(!privileged?"ALL":kind==="ANNOUNCE"?"ALL":branchId?"BRANCH":"MANAGEMENT");setFullTab("msgs");}); };
  const TEMPLATES:{label:string;kind:string;priority:string;title:string;body:string;toFactory?:boolean}[]=[
    {label:"نقص صنف",kind:"REQUEST",priority:"URGENT",title:"نقص صنف في الفرع",body:"الصنف قرب يخلص عندنا — محتاجين تحويل النهاردة.",toFactory:true},
    {label:"طلب تحويل",kind:"REQUEST",priority:"NORMAL",title:"طلب تحويل من المصنع",body:"محتاجين تحويل للأصناف الناقصة قبل ذروة البيع.",toFactory:true},
    {label:"عطل جهاز",kind:"ALERT",priority:"URGENT",title:"عطل جهاز في الفرع",body:"في جهاز واقف وبيأثر على الشغل — محتاج صيانة أو بديل."},
    {label:"جودة صنف",kind:"ALERT",priority:"NORMAL",title:"ملاحظة جودة على صنف",body:"في صنف جودته مش زي المعتاد — راجعوا التشغيلة.",toFactory:true},
    {label:"تورتة مستعجلة",kind:"REQUEST",priority:"URGENT",title:"تورتة مستعجلة",body:"طلب تورتة ميعاده قرب — أكدوا التجهيز والتسليم.",toFactory:true},
  ];
  const applyTemplate=(tpl:typeof TEMPLATES[number])=>{
    setKind(tpl.kind); setPriority(tpl.priority); setTitle(tpl.title); setBody(tpl.body);
    const factory=data.branches.find(b=>b.kind==="FACTORY");
    if(tpl.toFactory && factory && data.user.role!=="FACTORY") setBranchId(factory.id);
    else if(!privileged && data.user.branchId) setBranchId(data.user.branchId);
  };
  const pickPhoto=(f:File)=>{
    const img=new Image(); const url=URL.createObjectURL(f);
    img.onload=()=>{ const scale=Math.min(1,900/Math.max(img.width,img.height));
      const c=document.createElement("canvas");
      c.width=Math.round(img.width*scale); c.height=Math.round(img.height*scale);
      c.getContext("2d")?.drawImage(img,0,0,c.width,c.height);
      URL.revokeObjectURL(url);
      setAttach({name:f.name,data:c.toDataURL("image/jpeg",0.72)}); };
    img.onerror=()=>notify("الصورة ما اتقرتش — جرّب صورة تانية",true);
    img.src=url;
  };

  const metaOf=(m:WorkMessageDTO)=>[
    KIND[m.kind], m.branchName??CH[m.channel], `من ${m.createdByName}`,
    ...(m.assigneeName?[`المسؤول ${m.assigneeName}`]:[]),
    ...(m.ackedByName?[`شافها ${m.ackedByName}`]:[]),
  ];

  /** صف رسالة واحد للبسيط والمراسلات: أكشن رئيسي واحد (خلصت، أو
   *  شفتها لو ما يقدرش يقفلها) والباقي في ⋯. */
  const msgRow=(m:WorkMessageDTO, withBody:boolean, card=false)=>{
    const done=m.status==="DONE", acked=m.status==="ACKED";
    const urgent=m.priority==="URGENT" && !done;
    const primaryDone=!done && canDone(m);
    return (
    <li key={m.id} id={`exec-msg-${m.id}`}
      className={card ? "card p-4 flex" : "py-4"}>
      <div className="flex items-start gap-3 flex-1 min-w-0">
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="flex flex-wrap items-center gap-2">
            <p data-no-i18n className="font-bold leading-snug">{ar(m.title)}</p>
            {urgent && <StatusBadge tone="danger">عاجلة</StatusBadge>}
            {m.escalatedAt && !done && <StatusBadge tone="danger">مصعّدة للإدارة</StatusBadge>}
            {urgent && !m.escalatedAt && m.status==="OPEN" && Date.now()-new Date(m.createdAt).getTime()>30*60000 &&
              <StatusBadge tone="warn">ما اتشافتش من نص ساعة</StatusBadge>}
            {acked && <StatusBadge tone="success">شفتها</StatusBadge>}
            {done && <StatusBadge>اتقفلت</StatusBadge>}
            {!done && !acked && !urgent && <StatusBadge tone="info">مفتوحة</StatusBadge>}
          </div>
          {withBody && <p data-no-i18n className="text-sm text-grey mt-1.5 leading-relaxed">{ar(m.body)}</p>}
          {withBody && m.linkedLabel && (
            <button className="btn btn-quiet btn-sm mt-2 self-start"
              onClick={()=>go(m.linkedType==="SALE"?"pos":m.linkedType==="TRANSFER"?"branches":"cakes")}>
              {ar(m.linkedLabel)}
            </button>)}
          {withBody && m.hasAttachment && (
            <a href={`/api/messages/${m.id}/attachment`} target="_blank" rel="noreferrer"
              className="mt-2 self-start block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/messages/${m.id}/attachment`}
                alt={m.attachmentName ?? "مرفق الرسالة"}
                className="max-w-full max-h-64 rounded-lg border border-hairline" />
            </a>)}
          <div className={`flex flex-wrap gap-1.5 ${card ? "mt-auto pt-3" : "mt-2.5"}`}>
            {metaOf(m).map((chip)=>(
              <span key={chip} className="badge">{ar(chip)}</span>
            ))}
          </div>
        </div>
        {done ? null
          : primaryDone
            ? <button disabled={busy} title={(busy) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-ghost btn-sm shrink-0"
                onClick={()=>run(()=>messageDoneAction(m.id))}>خلصت</button>
            : m.status==="OPEN"
              ? <button disabled={busy} title={(busy) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-ghost btn-sm shrink-0"
                  onClick={()=>run(()=>messageAckAction(m.id))}>شفتها</button>
              : null}
        {!done && urgent && !m.escalatedAt && m.status==="OPEN" &&
          Date.now()-new Date(m.createdAt).getTime()>30*60000 && (
          <button disabled={busy} title={(busy) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-ghost btn-sm shrink-0"
            onClick={()=>run(()=>messageEscalateAction(m.id))}>صعّدها</button>)}
        {!done && primaryDone && m.status==="OPEN" && (
          <span className="shrink-0">
            <RowMenu label={`أكشنز رسالة ${m.title}`}>
              <MenuItem onClick={()=>{ closeMenus(); run(()=>messageAckAction(m.id)); }}>
                شفتها
              </MenuItem>
            </RowMenu>
          </span>
        )}
      </div>
    </li>);};

  if (mode==="simple") return (
    <div className="flex flex-col gap-4 w-full">
      {/* البسيط ١٠٣ — البطل هو السؤال: اسأل صوت/نص، خيط محادثة،
          أرقام رفيعة، وبعدين القرارات والرسايل. صفر فقد. */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="display text-2xl font-bold leading-tight">
            {new Date().getHours()<12?"صباح الخير":"مساء الخير"}، {data.user.name}
          </h1>
          <p className="text-sm text-grey mt-0.5 font-medium">
            {data.todayLabel}{data.demoData?" · بيانات تجريبية للعرض":""}
          </p>
        </div>
        <div className="flex items-center gap-2 xl:me-[430px]">
          {headerExtra}
          <button onClick={()=>go("today")} className="btn btn-ghost btn-sm">
            <LayoutGrid size={16}/> كل حاجة
          </button>
          <button onClick={()=>onSwitch("full")} className="btn btn-ghost btn-sm">
            كل الرسائل
          </button>
        </div>
      </header>

      <section className="card p-4 sm:p-5" aria-label="اسأل السيستم">
        {thread.length ? (
          <div className="flex flex-col gap-3 mb-4 max-h-[46dvh] overflow-y-auto pe-1" aria-live="polite">
            {thread.map((t,i)=>(
              <div key={i} className="flex flex-col gap-2">
                <p className="self-start max-w-[88%] bg-[var(--c-active-bg)] text-[var(--c-active-fg)] rounded-2xl rounded-ss-md px-4 py-2.5 font-semibold leading-relaxed">{t.q}</p>
                <p className="self-end max-w-[92%] bg-porcelain border border-hairline rounded-2xl rounded-se-md px-4 py-2.5 text-base font-medium leading-relaxed">{t.a}</p>
              </div>
            ))}
            <RagCitations citations={citations} locale={en?"en":"ar"}/>
            {ragOptions.length>0 && <div className="flex flex-wrap gap-2">
              {ragOptions.map((o)=>(<button key={o} className="btn btn-ghost min-h-11"
                onClick={()=>{ setRagOptions([]); void ask(o); }}>{o}</button>))}
            </div>}
          </div>
        ) : (
          <p role="status" className="text-lg font-semibold leading-relaxed mb-4">
            {ans || (best
              ? `${best.branchName} الأول: ${egp(best.salesPiasters)} ج، ${pct(best.targetPct)} من الهدف. اسألني عن أي حاجة.`
              : "اسألني عن أي حاجة.")}
          </p>
        )}

        <div className="flex items-center gap-2">
          <input value={q} onChange={e=>setQ(e.target.value)}
            onKeyDown={e=>e.key==="Enter"&&ask()}
            placeholder="اسأل عن أي حاجة…" aria-label="سؤالك للسيستم"
            className="flex-1 min-w-0 !min-h-[52px] !text-base !rounded-xl"/>
          <button onClick={()=>speak()} aria-label="اسأل بصوتك" aria-pressed={listening}
            className={`btn btn-ghost !px-3 !min-h-[52px] !rounded-xl ${listening?"!text-danger animate-pulse":""}`}>
            <Mic size={22}/>
          </button>
          <button onClick={()=>ask()} aria-label="ابعت السؤال"
            className="btn btn-primary !px-4 !min-h-[52px] !rounded-xl">
            <Send size={19} className="rtl:-scale-x-100"/>
            <span className="hidden sm:inline">جاوبني</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 mt-3">
          {["كلمني عن النهاردة","إيه اللي مستني قراري؟","مين ما قفلش ورديته؟","التحويلات المستنية إيه؟","خطة بكرة؟","الهالك كام في كل فرع؟","وصفة البسبوسة فيها إيه؟"].map((s)=>(
            <button key={s} onClick={()=>{setQ(s);ask(s);}}
              className="btn btn-quiet btn-sm !bg-porcelain">{s}</button>
          ))}
        </div>

        <dl className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3 mt-4">
          {[
            ["مبيعات اليوم", `${egp(data.branchDay.reduce((a,b)=>a+b.salesPiasters,0))} ج`,
              `${ar(data.branchDay.filter((b) => b.salesPiasters > 0).length)} فرع باع`],
            ["فواتير اليوم", ar(data.branchDay.reduce((a,b)=>a+b.invoices,0)),
              data.branchDay.reduce((a,b)=>a+b.invoices,0) ? `متوسط ${egp(Math.round(data.branchDay.reduce((a,b)=>a+b.salesPiasters,0) / Math.max(data.branchDay.reduce((a,b)=>a+b.invoices,0), 1)))} ج` : "لسه مفيش فواتير"],
            ["مبيعات الفترة", `${egp(data.owner.monthSalesPiasters)} ج`,
              `متوسط ${egp(Math.round(data.owner.monthSalesPiasters / Math.max(data.owner.daily.length, 1) / 100) * 100)} ج/يوم`],
            ["هامش الفترة", pct(data.owner.monthSalesPiasters?((data.owner.monthSalesPiasters-data.owner.monthCostPiasters)/data.owner.monthSalesPiasters)*100:0),
              `تكلفة ${egp(Math.round(data.owner.monthCostPiasters / 100) * 100)} ج`],
            ["الأدراج", `${egp(data.owner.drawerCashPiasters)} ج`,
              `${ar(data.shifts.filter((s) => s.status === "OPEN").length)} وردية مفتوحة`],
          ].map(([l,v,sub])=>(
            <div key={l} className="min-w-0 rounded-lg bg-porcelain border border-hairline p-3.5">
              <dt>{l}</dt>
              <dd className="display text-2xl leading-tight whitespace-nowrap mt-1">{v}</dd>
              <p className="text-xs text-grey font-medium">{sub}</p>
            </div>
          ))}
        </dl>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-4 items-start">
        <Section title={`مستني قرارك${decisions.length ? ` · ${ar(decisions.length)}` : ""}`}
          sub={`${erxQueueLabel(data)} · ورديات مفتوحة ${ar(data.shifts.filter(s=>s.status==="OPEN").length)}`}>
          {decisions.length ? (
            <ul className="divide-y divide-hairline">
              {(showAllDecisions ? decisions : decisions.slice(0,3)).map((d,i)=>(
                <li key={i} className="py-3">
                  <div className="flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold leading-snug">{d.text}</p>
                      <p className="text-sm text-grey">{d.meta}{d.why && d.why !== d.meta ? ` · ${d.why}` : ""}</p>
                    </div>
                    <span className="hidden sm:block">
                      <StatusBadge tone={d.lane === "now" ? "danger" : d.lane === "today" ? "warn" : "info"}>
                        {d.lane === "now" ? "دلوقتي" : d.lane === "today" ? "النهاردة" : "خطة"}
                      </StatusBadge>
                    </span>
                    {d.impactBasis === "measured" && d.impactPiasters > 0
                      ? <span className="font-black whitespace-nowrap">{egp(d.impactPiasters)} ج</span>
                      : <StatusBadge tone="muted">أثر غير مقاس</StatusBadge>}
                    <button className={`btn btn-sm shrink-0 ${i===0 ? "btn-primary" : "btn-ghost"}`}
                      aria-expanded={d.transferId ? approveId===d.transferId : undefined}
                      aria-controls={d.transferId ? `exec-approve-${d.transferId}` : undefined}
                      onClick={()=>{ if(d.transferId){ setApproveId(approveId===d.transferId?null:d.transferId); setApprovePin(""); }
                        else { go(d.screen, d.sub); } }}>
                      {d.action}
                    </button>
                  </div>
                  {d.transferId && approveId===d.transferId && (
                    <div id={`exec-approve-${d.transferId}`}
                      className="flex flex-wrap items-center gap-2 mt-3">
                      <input value={approvePin} autoFocus inputMode="numeric" type="password" maxLength={8}
                        onChange={e=>setApprovePin(pinDigits(e.target.value))}
                        onKeyDown={e=>e.key==="Enter"&&approvePin.length>=4&&approveTransfer(d.transferId!)}
                        placeholder="الرقم السري" aria-label="الرقم السري لاعتماد التحويل"
                        className="w-44 text-center font-bold tracking-[.3em]"/>
                      <button disabled={busy||approvePin.length<4} title={(busy||approvePin.length<4) ? "كمّل البيانات المطلوبة الأول" : undefined} className="btn btn-primary btn-sm"
                        onClick={()=>approveTransfer(d.transferId!)}>أكّد الاعتماد</button>
                    </div>)}
                </li>))}
            </ul>
          ) : <Empty>مفيش حاجة مستنية قرارك.</Empty>}
          {decisions.length>3 && (
            <button onClick={()=>setShowAllDecisions(v=>!v)} aria-expanded={showAllDecisions}
              className="btn btn-quiet btn-sm mt-2">
              {showAllDecisions ? "اقفل الباقي" : `شوف الباقي — لسه ${ar(decisions.length-3)}`}
            </button>
          )}
        </Section>

        <Section title={`رسايل مستنية${open.length ? ` · ${ar(open.length)}` : ""}`}
          sub={`منها عاجلة ${ar(open.filter(m=>m.priority==="URGENT").length)} · اتقفلت ${ar(data.messages.filter(m=>m.status==="DONE").length)}`}>
          {open.length ? (
            <ul className="divide-y divide-hairline">
              {(showAllMsgs ? open : open.slice(0,4)).map((m)=>msgRow(m,false))}
            </ul>
          ) : <Empty>مفيش رسايل مفتوحة.</Empty>}
          {open.length>4 && (
            <button onClick={()=>setShowAllMsgs(v=>!v)} aria-expanded={showAllMsgs}
              className="btn btn-quiet btn-sm mt-2">
              {showAllMsgs ? "اقفل الباقي" : `شوف الباقي — لسه ${ar(open.length-4)} رسالة`}
            </button>
          )}
          <div>
            <button onClick={()=>onSwitch("full")} className="btn btn-quiet btn-sm mt-2">
              كل المراسلات والقواعد
            </button>
          </div>
        </Section>
      </div>
    </div>);


  /* ===== المراسلات: قنوات + قائمة هادية + قواعد ونموذج ===== */
  const channels: [string,string,string][] = privileged ? [
    ["ALL","الكل","كل الرسايل والإعلانات"],
    ["BRANCH","الفروع","رسايل الفروع"],
    ["FACTORY","المصنع","الإنتاج والتحويلات"],
    ["MANAGEMENT","الإدارة","المالك والمدير"],
  ] : data.user.role === "CASHIER" ? [
    ["ALL","الكل","كل الرسايل والإعلانات"],
    ["BRANCH","فرعي","رسايل فرعك"],
  ] : [
    ["ALL","الكل","كل الرسايل والإعلانات"],
    ["BRANCH","المصنع والفروع","رسايل المصنع والفروع"],
  ];
  const channelName = channels.find(c=>c[0]===channel)?.[1] ?? "الكل";
  const channelSub = channels.find(c=>c[0]===channel)?.[2] ?? "";
  const openIn = (c:string)=> c==="ALL" ? open.length
    : data.messages.filter(m=>m.channel===c && m.status!=="DONE").length;

  const urgentOpen = open.filter(m=>m.priority==="URGENT").length;
  const ackedCount = data.messages.filter(m=>m.status==="ACKED").length;
  const doneCount = data.messages.filter(m=>m.status==="DONE").length;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="الرسائل"
        sub={`${channelSub} · ${ar(open.length)} مفتوحة${urgentOpen ? ` · ${ar(urgentOpen)} عاجلة` : ""}`}
        actions={<>
          {privileged && (
            <button onClick={()=>onSwitch("simple")} className="btn btn-ghost btn-sm">
              ارجع للبسيط
            </button>
          )}
          <button className="btn btn-ghost btn-sm"
            onClick={()=>{ if("Notification" in window) void Notification.requestPermission()
              .then(p=>notify(p==="granted"?"إشعارات العاجل شغالة":"الإشعارات مقفولة من المتصفح"));
              else notify("المتصفح ده مش بيدعم الإشعارات",true); }}>
            إشعارات العاجل
          </button>
          <button className="btn btn-primary btn-sm"
            onClick={()=>{ setFullTab("compose");
              setTimeout(()=>document.getElementById("msg-title")?.focus(),60); }}>
            اكتب رسالة
          </button>
        </>} />
      <Tabs value={fullTab} onChange={setFullTab} options={[
        { value: "msgs", label: "الرسايل", count: open.length || undefined },
        { value: "compose", label: "رسالة جديدة" },
        { value: "rules", label: "القواعد" },
      ]} />

      {fullTab==="msgs" && (<>
        <StatStrip items={[
          { label: "مفتوحة", value: ar(open.length), sub: "لسه ما اتقفلتش" },
          { label: "عاجلة", value: ar(urgentOpen), sub: urgentOpen ? "محتاجة تصرف دلوقتي" : "مفيش عاجل",
            tone: urgentOpen ? "danger" : undefined },
          { label: "شافها ومستنية تقفل", value: ar(ackedCount), sub: "اتشافت ولسه مفتوحة" },
          { label: "اتقفلت", value: ar(doneCount), sub: "خلصت واتقفلت" },
        ]} />
        <div className="flex flex-wrap items-center gap-2">
          <input value={msgQ} onChange={e=>{setMsgQ(e.target.value);setMsgsShown(9);}}
            placeholder="دوّر في الرسايل…" aria-label="بحث في الرسايل"
            className="flex-1 min-w-[min(220px,100%)] !bg-panel border border-hairline shadow-[var(--shadow-card)]"/>
          <Tabs value={archive?"archive":"open"} onChange={(v)=>{setArchive(v==="archive");setMsgsShown(9);}}
            options={[{value:"open",label:"المفتوحة"},{value:"archive",label:"الأرشيف",count:doneCount||undefined}]}/>
          {privileged && <button disabled={busy} title={(busy) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-ghost btn-sm"
            onClick={()=>run(()=>summaryMessageAction({kind:"MORNING"}))}>الملخص الصباحي</button>}
          <button disabled={busy} title={(busy) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-ghost btn-sm"
            onClick={()=>run(()=>summaryMessageAction({kind:"CLOSE",
              branchId:data.user.branchId ?? data.branches.find(b=>b.kind==="SHOP")?.id}))}>
            تقرير قفل اليوم</button>
        </div>
        <Tabs value={channel} onChange={(c)=>{ setChannel(c); setMsgsShown(9); }}
          options={channels.map(([c,label])=>({
            value: c, label, count: openIn(c) || undefined }))} />

        <section aria-label={channelName}>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-3">
            <h2 className="display text-lg font-bold">{channelName}</h2>
            <p className="text-sm text-grey">
              {archive ? `${ar(shown.length)} رسالة مقفولة في الأرشيف` : `آخر ${ar(shown.length)} رسالة · ${ar(openIn(channel))} مفتوحة`}</p>
          </div>
          {shown.length ? (
            <ul id="exec-messages"
              className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 items-stretch">
              {shown.slice(0,msgsShown).map((m)=>msgRow(m,true,true))}
            </ul>
          ) : <div className="card"><Empty>{msgQ ? "مفيش رسالة بالكلمة دي." : archive ? "الأرشيف فاضي." : "لسه مفيش رسايل هنا."}</Empty></div>}
          {shown.length>msgsShown && (
            <button className="btn btn-quiet btn-sm mt-3"
              onClick={()=>setMsgsShown(v=>v+9)}>
              شوف الباقي — لسه {ar(shown.length-msgsShown)}
            </button>
          )}
        </section>
      </>)}

      {fullTab==="rules" && (
        <Section title="القواعد">
          <ol className="flex flex-col divide-y divide-hairline">
            {["الإعلان العام للمالك والمدير بس",
              "العاجل يروح لفرع أو شخص بعينه",
              "كل رسالة ليها مسؤول واحد",
              "«شفتها» وبعدين «خلصت»، ومفيش حذف"].map((r,i)=>(
              <li key={r} className="flex items-center gap-3 py-3">
                <span className="w-7 h-7 rounded-lg bg-panel2 grid place-items-center text-sm font-bold shrink-0">{ar(i+1)}</span>
                <span>{r}</span>
              </li>))}
          </ol>
        </Section>
      )}

      {fullTab==="compose" && (
        <Section title="رسالة جديدة">
          <div className="flex flex-wrap items-center gap-1.5 mb-4">
            <span className="text-sm text-grey">قالب بدوسة:</span>
            {TEMPLATES.map(tpl=>(
              <button key={tpl.label} onClick={()=>applyTemplate(tpl)}
                className="btn btn-quiet btn-sm">{tpl.label}</button>))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {([["نوع الرسالة",kind,setKind,Object.entries(KIND).filter(([k])=>privileged||k!=="ANNOUNCE")],
              ["الأولوية",priority,setPriority,[["NORMAL","عادية"],["URGENT","عاجلة"]]],
              ["الفرع",branchId,setBranchId,[["","من غير فرع"],...(privileged?data.branches:data.branches.filter(b=>b.id===data.user.branchId)).map(b=>[b.id,b.name])]],
              ["المسؤول",assigneeId,setAssigneeId,[["","من غير مسؤول"],...data.users.filter(u=>u.active).map(u=>[u.id,u.name])]],
            ] as [string,string,(v:string)=>void,[string,string][]][]).map(([label,val,set,opts])=>(
              <label key={label} className="block min-w-0">
                <span className="block text-sm font-semibold text-grey mb-1.5">{label}</span>
                <select aria-label={label} value={val} onChange={e=>set(e.target.value)}
                  className="w-full">
                  {opts.map(([k,v])=><option key={k} value={k}>{v}</option>)}
                </select>
              </label>))}
            <label className="block min-w-0 md:col-span-2">
              <span className="block text-sm font-semibold text-grey mb-1.5">العنوان</span>
              <input id="msg-title" value={title} onChange={e=>setTitle(e.target.value)}
                placeholder="العنوان في سطر" aria-label="عنوان الرسالة" className="w-full"/>
            </label>
            <label className="block min-w-0">
              <span className="block text-sm font-semibold text-grey mb-1.5">ربط بفاتورة / تحويل / تورتة</span>
              <select aria-label="ربط الرسالة" value={linked} onChange={e=>setLinked(e.target.value)} className="w-full">
                <option value="">من غير ربط</option>
                {data.recentSales.slice(0,15).map(s=><option key={s.id} value={`SALE:${s.id}`}>فاتورة {s.code}</option>)}
                {data.transfers.slice(0,15).map(s=><option key={s.id} value={`TRANSFER:${s.id}`}>تحويل {s.code}</option>)}
                {data.cakes.slice(0,15).map(s=><option key={s.id} value={`CAKE:${s.id}`}>تورتة {s.code} · {s.customerName}</option>)}
              </select>
            </label>
            <label className="block min-w-0">
              <span className="block text-sm font-semibold text-grey mb-1.5">صورة مرفقة (عطل / استلام)</span>
              <span className="btn btn-ghost w-full justify-center cursor-pointer">
                {attach ? "غيّر الصورة" : "اختار صورة"}
                <input type="file" accept="image/*" aria-label="صورة مرفقة" className="sr-only"
                  onChange={e=>{const f=e.target.files?.[0]; if(f) pickPhoto(f);}}/>
              </span>
              {attach && <span className="block text-sm text-grey mt-1.5">{attach.name} — هتتبعت مع الرسالة
                <button className="btn btn-quiet btn-sm ms-2" onClick={()=>setAttach(null)}>شيلها</button></span>}
            </label>
            <label className="block min-w-0 md:col-span-2">
              <span className="block text-sm font-semibold text-grey mb-1.5">المطلوب</span>
              <textarea value={body} onChange={e=>setBody(e.target.value)}
                placeholder="المطلوب بالظبط…" aria-label="نص الرسالة" rows={4}
                className="w-full resize-none"/>
            </label>
          </div>
          <button disabled={busy || !title.trim() || !body.trim()} title={(busy || !title.trim() || !body.trim()) ? "كمّل البيانات المطلوبة الأول" : undefined} onClick={send} className="btn btn-primary mt-4">
            <Send size={16}/> ابعت جوه السيستم
          </button>
        </Section>
      )}
    </div>);
}
