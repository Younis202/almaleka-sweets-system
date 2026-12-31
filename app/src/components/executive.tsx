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
import { messageCreateAction, messageAckAction, messageDoneAction, verifyPinAction, transferApproveAction } from "@/app/actions";
import { useAction } from "./use-action";
import { PageHeader, Section, StatStrip, StatusBadge, RowMenu, MenuItem, Tabs, Empty } from "./ui";
import { askRag, looksLikeRagQuestion, RagCitations } from "./rag-client";
import { erxActions, erxBrief, erxExcellence } from "@/lib/domain/erx";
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
export function decisionLines(data: Snapshot): {text:string;meta:string;screen:string;action:string;transferId?:string}[] {
  /* ERX: طابور التنفيذ مرتّب بالأثر × الاستعجال — مصدر واحد للبسيط والسؤال */
  return erxActions(data).map(a=>({text:a.text,meta:a.meta,screen:a.screen,action:a.action,transferId:a.transferId}));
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
    return b.top.length ? `${b.headline} وبعدها ${b.top.slice(1).map(x=>x.text).join("، ")||"مفيش"}. تميّز التشغيل ${ar(b.excellence)} من ١٠٠.`
      : "مفيش حاجة مستنية تنفيذ. تميّز التشغيل ١٠٠ من ١٠٠."; }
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
        ? `${x.name} ليه رصيد دائن عندنا ${egp(-x.duePiasters)} ج — دفعنا زيادة عن مشترياته.`
        : `حساب ${x.name} خالص، مفيش مستحق.`).join(" ");
  }
  if (has(/موردين|ديون|علينا كام|suppliers?|what do we owe/)) {
    const due=data.ops.supplierBalances.filter(x=>x.duePiasters>0).sort((a,b)=>b.duePiasters-a.duePiasters);
    const credit=data.ops.supplierBalances.filter(x=>x.duePiasters<0);
    const total=due.reduce((a,x)=>a+x.duePiasters,0);
    if (!due.length && !credit.length) return "مفيش مستحقات موردين مفتوحة. حساباتهم خالصة.";
    return `${due.length?`علينا للموردين ${egp(total)} ج. أكبرهم: ${due.slice(0,3).map(x=>`${x.name} ${egp(x.duePiasters)} ج`).join("، ")}.`:"مفيش مستحق موردين."}${credit.length?` وفيه رصيد دائن لينا عند ${credit.map(x=>`${x.name} ${egp(-x.duePiasters)} ج`).join("، ")}.`:""}`; }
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
    return low.length?`تحت الحد الأدنى: ${low.slice(0,5).map(p=>p.name).join("، ")}${low.length>5?` ولسه ${ar(low.length-5)} صنف`:""}.`:"المخزون فوق الحد الأدنى في كل الفروع."; }
  return "اسألني عن: كلمني عن النهاردة، إيه اللي مستني قراري، صافي الربح، مين ما قفلش ورديته، التحويلات المستنية، التورت المتأخرة، بيعنا كام، خطة بكرة، الهالك في كل فرع، المصروفات، الموردين، سعر أو باقي صنف، أو الدرج.";
}


const closeMenus = () =>
  document.querySelectorAll("details[open]").forEach((d) => d.removeAttribute("open"));

export default function Executive({ data, notify, go, mode, onSwitch, refresh, headerExtra }: {
  data: Snapshot; notify:(m:string,e?:boolean)=>void; go:(s:string)=>void;
  mode:"simple"|"full"; onSwitch:(m:"simple"|"full")=>void; refresh?:()=>void; headerExtra?:ReactNode;
}) {
  const { locale } = useI18n(); const en = locale==="en";
  const privileged = data.user.role==="OWNER" || data.user.role==="ADMIN";
  const canDone = (m:WorkMessageDTO)=> privileged || m.assigneeId===data.user.id || m.createdById===data.user.id;
  const [q,setQ]=useState(""); const [ans,setAns]=useState(""); const [listening,setListening]=useState(false);
  const [citations,setCitations]=useState<RagCitation[]>([]);
  const [kind,setKind]=useState("TASK"); const [priority,setPriority]=useState("NORMAL");
  const [title,setTitle]=useState(""); const [body,setBody]=useState("");
  const [branchId,setBranchId]=useState(privileged ? "" : (data.user.branchId ?? "")); const [assigneeId,setAssigneeId]=useState("");
  const [channel,setChannel]=useState("ALL");
  const [showAllDecisions,setShowAllDecisions]=useState(false);
  const [showAllMsgs,setShowAllMsgs]=useState(false);
  const [msgsShown,setMsgsShown]=useState(8);
  const [fullTab,setFullTab]=useState<"msgs"|"compose"|"rules">("msgs");
  const [approveId,setApproveId]=useState<string|null>(null); const [approvePin,setApprovePin]=useState("");
  const approveTransfer=(id:string)=>run(async()=>{
    const ok=await verifyPinAction(approvePin,"transfer-approve",{entityId:id});
    if(!ok.ok) return ok;
    return transferApproveAction(id, ok.token);
  },()=>{ setApproveId(null); setApprovePin(""); refresh?.(); });
  const { pending: busy, run } = useAction(notify);
  const open = data.messages.filter(m=>m.status!=="DONE");
  const shown = channel==="ALL" ? data.messages : data.messages.filter(m=>m.channel===channel);
  const decisions = useMemo(()=>decisionLines(data),[data]);
  const best = [...data.owner.rows].sort((a,b)=>b.salesPiasters-a.salesPiasters)[0];
  /* المواضيع المعروفة بتتجاوب محليًا من الـsnapshot زي ما هي؛ سؤال
     وصفة/خامة/عميل/مساعدة أو سؤال المحلي ما عرفوش بيروح للـRAG على
     الخادم ويرجع بمصادره. */
  const askGen=useRef(0);
  const ask=async(text=q):Promise<string>=>{
    // سؤال أحدث يبطل اللي قبله: إجابة بطيئة ما تدهسش إجابة سؤال
    // اتسأل بعدها ولا تتقال بصوت على إنها جوابه
    const gen=++askGen.current;
    const local=answerQuestion(data,text);
    const localMiss=local.startsWith("اسألني عن:");
    // عميل/طلب توصيل شغل RAG (بيانات كيان بعينه) — المحلي ما بيجاوبهمش،
    // فما يقعش في «اسألني عن» ولا يخترع. طلبات التورت محلية زي ما هي.
    const ragQ=looksLikeRagQuestion(text)
      || (/عميل|زبون|اوردر|أوردر|طلب توصيل|customer|delivery order/i.test(text)
        && !/تورت|cake/i.test(text));
    const shown=(a:string)=>en?translateText(a):a;
    if(!ragQ && !localMiss){ const a=shown(local); setAns(a); setCitations([]); return a; }
    const rag=await askRag(text,en?"en":"ar");
    if(gen!==askGen.current) return "";
    if(rag && rag.status!=="unknown"){ const a=shown(rag.answer);
      setAns(a); setCitations(rag.citations); return a; }
    if(rag && localMiss){ const a=shown(rag.answer); setAns(a); setCitations([]); return a; }
    const a=shown(local); setAns(a); setCitations([]); return a;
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
  const send=()=>run(()=>messageCreateAction({kind,priority,title,body,branchId:branchId||undefined,assigneeId:assigneeId||undefined}),()=>{setTitle("");setBody("");setChannel(!privileged?"ALL":kind==="ANNOUNCE"?"ALL":branchId?"BRANCH":"MANAGEMENT");setFullTab("msgs");});

  const metaOf=(m:WorkMessageDTO)=>
    `${KIND[m.kind]} · ${m.branchName??CH[m.channel]} · من ${m.createdByName}${m.assigneeName?` · المسؤول ${m.assigneeName}`:""}${m.ackedByName?` · شافها ${m.ackedByName}`:""}`;

  /** صف رسالة واحد للبسيط والمراسلات: أكشن رئيسي واحد (خلصت، أو
   *  شفتها لو ما يقدرش يقفلها) والباقي في ⋯. */
  const msgRow=(m:WorkMessageDTO, withBody:boolean)=>{
    const done=m.status==="DONE", acked=m.status==="ACKED";
    const primaryDone=!done && canDone(m);
    return (
    <li key={m.id} id={`exec-msg-${m.id}`} className="py-3">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <p data-no-i18n className="font-semibold leading-snug">{m.title}</p>
          {withBody && <p data-no-i18n className="text-sm text-grey mt-0.5 leading-relaxed">{m.body}</p>}
          <p className="text-sm text-grey mt-0.5">{metaOf(m)}</p>
        </div>
        {m.priority==="URGENT" && !done && <StatusBadge tone="danger">عاجلة</StatusBadge>}
        {acked && <StatusBadge tone="success">شفتها</StatusBadge>}
        {done
          ? <StatusBadge tone="success">اتقفلت</StatusBadge>
          : primaryDone
            ? <button disabled={busy} className="btn btn-ghost btn-sm shrink-0"
                onClick={()=>run(()=>messageDoneAction(m.id))}>خلصت</button>
            : m.status==="OPEN"
              ? <button disabled={busy} className="btn btn-ghost btn-sm shrink-0"
                  onClick={()=>run(()=>messageAckAction(m.id))}>شفتها</button>
              : null}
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
    <div className="flex flex-col gap-3">
      <PageHeader
        title={new Date().getHours()<12?"صباح الخير":"مساء الخير"}
        sub={`${data.user.name} · الملكة · ${data.todayLabel}${data.demoData?" · بيانات تجريبية للعرض":""}`}
        actions={<>
          {headerExtra}
          <button onClick={()=>onSwitch("full")} className="btn btn-ghost btn-sm">
            <LayoutGrid size={16}/> شوف كل حاجة
          </button>
        </>} />

      <StatStrip items={[
        { label: "مبيعات الفترة", value: `${egp(data.owner.monthSalesPiasters)} ج` },
        { label: "مبيعات اليوم", value: `${egp(data.branchDay.reduce((a,b)=>a+b.salesPiasters,0))} ج` },
        { label: "فواتير اليوم", value: ar(data.branchDay.reduce((a,b)=>a+b.invoices,0)) },
        { label: "هامش الفترة", value: pct(data.owner.monthSalesPiasters?((data.owner.monthSalesPiasters-data.owner.monthCostPiasters)/data.owner.monthSalesPiasters)*100:0) },
        { label: "الأدراج", value: `${egp(data.owner.drawerCashPiasters)} ج` },
      ]} />

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-3 items-start">
        <div className="flex flex-col gap-3 min-w-0">
          <Section title={`مستني قرارك${decisions.length ? ` · ${ar(decisions.length)}` : ""}`}
            sub={`تميّز التشغيل ${ar(erxExcellence(data).score)} من ١٠٠ · ورديات مفتوحة ${ar(data.shifts.filter(s=>s.status==="OPEN").length)}`}>
            {decisions.length ? (
              <ul className="divide-y divide-hairline">
                {(showAllDecisions ? decisions : decisions.slice(0,3)).map((d,i)=>(
                  <li key={i} className="py-3">
                    <div className="flex items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold leading-snug">{d.text}</p>
                        <p className="text-sm text-grey">{d.meta}</p>
                      </div>
                      <button className={`btn btn-sm shrink-0 ${i===0 ? "btn-primary" : "btn-ghost"}`}
                        aria-expanded={d.transferId ? approveId===d.transferId : undefined}
                        aria-controls={d.transferId ? `exec-approve-${d.transferId}` : undefined}
                        onClick={()=>{ if(d.transferId){ setApproveId(approveId===d.transferId?null:d.transferId); setApprovePin(""); }
                          else { onSwitch("full"); go(d.screen); } }}>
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
                        <button disabled={busy||approvePin.length<4} className="btn btn-primary btn-sm"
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

          <Section title="اسأل السيستم">
            <p role="status" className="text-lg font-semibold leading-relaxed">
              {ans || (best
                ? `${best.branchName} الأول: ${egp(best.salesPiasters)} ج، ${pct(best.targetPct)} من الهدف.`
                : "")}
            </p>
            <RagCitations citations={citations} locale={en?"en":"ar"}/>
            <div className="flex flex-wrap items-center gap-1.5 mt-3">
              <span className="text-sm text-grey">اسأل عن:</span>
              {["كلمني عن النهاردة","إيه اللي مستني قراري؟","مين ما قفلش ورديته؟","التحويلات المستنية إيه؟","خطة بكرة؟","الهالك كام في كل فرع؟","وصفة البسبوسة فيها إيه؟"].map((s)=>(
                <button key={s} onClick={()=>{setQ(s);ask(s);}}
                  className="btn btn-quiet btn-sm !min-h-[34px]">{s}</button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2 mt-3">
              <input value={q} onChange={e=>setQ(e.target.value)}
                onKeyDown={e=>e.key==="Enter"&&ask()}
                placeholder="اسأل عن أي حاجة…" aria-label="سؤالك للسيستم"
                className="flex-1 min-w-[min(200px,100%)]"/>
              <button onClick={()=>speak()} aria-label="اسأل بصوتك" aria-pressed={listening}
                className={`btn btn-ghost !px-3 ${listening?"!text-danger animate-pulse":""}`}>
                <Mic size={20}/>
              </button>
              <button onClick={()=>ask()} className="btn btn-primary">جاوبني</button>
            </div>
          </Section>
        </div>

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

  return (
    <div className="flex flex-col gap-3">
      <Tabs value={fullTab} onChange={setFullTab} options={[
        { value: "msgs", label: "الرسايل", count: open.length || undefined },
        { value: "compose", label: "رسالة جديدة" },
        { value: "rules", label: "القواعد" },
      ]} />

      {fullTab==="msgs" && (<>
        <div className="flex flex-wrap items-center gap-3">
          <Tabs value={channel} onChange={(c)=>{ setChannel(c); setMsgsShown(8); }}
            options={channels.map(([c,label])=>({
              value: c, label, count: openIn(c) || undefined }))} />
          {privileged && (
            <button onClick={()=>onSwitch("simple")} className="btn btn-ghost btn-sm ms-auto">
              ارجع للبسيط
            </button>
          )}
        </div>
        <p className="text-sm text-grey -mt-2">
          {channelSub} · مفتوحة <b className="text-ink">{ar(open.length)}</b>
          {" "}· عاجلة <b className="text-ink">{ar(open.filter(m=>m.priority==="URGENT").length)}</b>
          {" "}· شافها ومستنية تقفل <b className="text-ink">{ar(data.messages.filter(m=>m.status==="ACKED").length)}</b>
          {" "}· اتقفلت <b className="text-ink">{ar(data.messages.filter(m=>m.status==="DONE").length)}</b>
        </p>

        <Section title={channelName}
          sub={`آخر ${ar(shown.length)} رسالة · ${ar(openIn(channel))} مفتوحة`}
          actions={
            <button className="btn btn-primary btn-sm"
              onClick={()=>{ setFullTab("compose");
                setTimeout(()=>document.getElementById("msg-title")?.focus(),60); }}>
              اكتب رسالة…
            </button>
          }>
          {shown.length ? (
            <ul id="exec-messages" className="divide-y divide-hairline">
              {shown.slice(0,msgsShown).map((m)=>msgRow(m,true))}
            </ul>
          ) : <Empty>لسه مفيش رسايل هنا.</Empty>}
          {shown.length>msgsShown && (
            <button className="btn btn-quiet btn-sm mt-2"
              onClick={()=>setMsgsShown(v=>v+8)}>
              شوف الباقي — لسه {ar(shown.length-msgsShown)}
            </button>
          )}
        </Section>
      </>)}

      {fullTab==="rules" && (
        <Section title="القواعد">
          <ol className="flex flex-col divide-y divide-hairline">
            {["الإعلان العام للمالك والمدير بس",
              "العاجل يروح لفرع أو شخص بعينه",
              "كل رسالة ليها مسؤول واحد",
              "«شفتها» وبعدين «خلصت»، ومفيش حذف"].map((r,i)=>(
              <li key={r} className="flex items-center gap-3 py-3">
                <span className="w-7 h-7 rounded-[10px] bg-panel2 grid place-items-center text-sm font-bold shrink-0">{ar(i+1)}</span>
                <span>{r}</span>
              </li>))}
          </ol>
        </Section>
      )}

      {fullTab==="compose" && (
        <Section title="رسالة جديدة">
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
            <label className="block min-w-0 md:col-span-2">
              <span className="block text-sm font-semibold text-grey mb-1.5">المطلوب</span>
              <textarea value={body} onChange={e=>setBody(e.target.value)}
                placeholder="المطلوب بالظبط…" aria-label="نص الرسالة" rows={4}
                className="w-full resize-none"/>
            </label>
          </div>
          <button disabled={busy} onClick={send} className="btn btn-primary mt-4">
            <Send size={16}/> ابعت جوه السيستم
          </button>
        </Section>
      )}
    </div>);
}
