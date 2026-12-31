"use client";
/** وضع المدير: متابعة سريعة (اسأل + قرارات + رسايل مستنية) أو كامل (قنوات ومراسلات بقواعد). */
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n, translateText } from "@/lib/i18n";
import { Mic, Send, Check, CheckCheck, Crown, ArrowLeft, LayoutGrid, MessageSquare } from "lucide-react";
import type { Snapshot, WorkMessageDTO } from "@/lib/types";
import { ar, egp, pct, qtyLabel } from "@/lib/format";
import { pinDigits } from "./money-input";
import { parseVoice } from "@/lib/domain/voice";
import { messageCreateAction, messageAckAction, messageDoneAction, verifyPinAction, transferApproveAction } from "@/app/actions";
import { useAction } from "./use-action";
import { ShowMore } from "./shared";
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


/* مخططات v2 (بحث ٢٥): البسيط = هيدر صباح الخير على خلفية بيضاء دافية،
   بطل مارون يمين، ولوح أبيض شمال للقرارات والرسايل — زرار مارون واحد
   في كل قسم، من غير نقط ولا أشرطة فروع ولا روابط مسطرة.
   الكامل = قنوات صفوف + فقاعات + قواعد مرقمة ونموذج رسالة كامل. */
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
     الخادم ويرجع بمصادره. الشكل المعتمد ما اتلمسش — مصادر تحت الإجابة بس. */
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
    `${KIND[m.kind]}${m.priority==="URGENT"?" عاجلة":""} · ${m.branchName??CH[m.channel]} · ${m.createdByName}${m.assigneeName?` · المسؤول ${m.assigneeName}`:""}`;

  /* صف رسالة في البسيط: من غير نقطة، وزرار مارون واحد بس في القسم كله */
  const simpleMsg=(m:WorkMessageDTO, primary:boolean)=>(
    <article key={m.id} className="flex flex-col min-[560px]:flex-row min-[560px]:items-center gap-3 min-[560px]:gap-5 px-5 sm:px-6 py-4 rounded-[22px] bg-panel2 shrink-0">
      <div className="flex-1 min-w-0">
        <b data-no-i18n className="text-[21px] leading-snug block">{m.title}</b>
        <span className="block mt-1.5 text-[16px] text-grey">{metaOf(m)}</span>
      </div>
      <div className="flex gap-2.5 shrink-0">
        {m.status==="OPEN" && <button disabled={busy} onClick={()=>run(()=>messageAckAction(m.id))}
          className="min-h-[54px] px-6 rounded-[16px] bg-panel font-bold text-[17px] inline-flex items-center gap-2 hover:text-accent"><Check size={19}/> شفتها</button>}
        {m.status!=="DONE" && <button disabled={busy} onClick={()=>run(()=>messageDoneAction(m.id))}
          className={`min-h-[54px] px-7 rounded-[16px] font-bold text-[17px] inline-flex items-center gap-2 ${primary
            ? "bg-accent text-onaccent ds-press hover:bg-accentlight"
            : "bg-panel hover:text-accent"}`}><CheckCheck size={19}/> خلصت</button>}
      </div>
    </article>);

  if (mode==="simple") return (
    <div className="min-h-[100dvh] overflow-y-auto scroll-thin flex flex-col bg-porcelain text-ink px-4 sm:px-6 xl:px-10 pt-6 xl:pt-8 pb-6 xl:pb-8">
      <header className="shrink-0 flex flex-wrap items-center gap-x-4 gap-y-3 xl:gap-8 relative pb-5 xl:pb-7">
        <div>
          <h1 className="text-[clamp(28px,2.6vw,44px)] font-bold leading-tight">{new Date().getHours()<12?"صباح الخير":"مساء الخير"}</h1>
          <p className="text-grey text-[18px]"><span data-no-i18n>{data.user.name}</span> · الملكة · {data.todayLabel}{data.demoData?" · بيانات تجريبية للعرض":""}</p>
        </div>
        <span className="hidden min-[1400px]:block absolute left-1/2 -translate-x-1/2 text-[22px] font-semibold text-grey">النهاردة · كل الفروع</span>
        <div className="ms-auto flex flex-wrap items-center gap-2.5">
          {headerExtra}
          <button onClick={()=>onSwitch("full")}
            className="min-h-[56px] px-7 rounded-full bg-panel2 font-bold text-[18px] inline-flex items-center gap-2.5 hover:text-accent whitespace-nowrap shrink-0">
            <LayoutGrid size={22}/> شوف كل حاجة</button>
        </div>
      </header>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,58fr)_minmax(0,42fr)] gap-6">
        {/* البطل المارون يمين */}
        <section className="bg-brand text-white flex flex-col rounded-[32px] px-6 sm:px-8 py-6 min-h-0">
          <div className="shrink-0">
            <div className="text-[22px] text-white/85">مبيعات الفترة</div>
            <div className="text-[clamp(38px,9.5vw,92px)] whitespace-nowrap font-bold leading-tight mt-4">{egp(data.owner.monthSalesPiasters)} <span className="text-[36px] font-semibold">ج</span></div>
            <p className="text-[17px] text-white/85 mt-3">قرارات مستنية <b className="text-white">{ar(decisions.length)}</b> · تميّز التشغيل <b className="text-white">{ar(erxExcellence(data).score)}</b> · ورديات مفتوحة <b className="text-white">{ar(data.shifts.filter(s=>s.status==="OPEN").length)}</b></p>
            <div className="grid grid-cols-2 min-[900px]:grid-cols-4 gap-3 mt-5 items-stretch">
              {[[ "مبيعات اليوم", `${egp(data.branchDay.reduce((a,b)=>a+b.salesPiasters,0))} ج` ],
                [ "فواتير اليوم", ar(data.branchDay.reduce((a,b)=>a+b.invoices,0)) ],
                [ "هامش الفترة", pct(data.owner.monthSalesPiasters?((data.owner.monthSalesPiasters-data.owner.monthCostPiasters)/data.owner.monthSalesPiasters)*100:0) ],
                [ "الأدراج", `${egp(data.owner.drawerCashPiasters)} ج` ]].map(([l,v])=>(
                <span key={l} className="block min-w-0 h-full rounded-[20px] bg-white/13 px-4 sm:px-5 py-4">
                  <span className="block text-[16px] text-white/80">{l}</span>
                  <span className="block text-[clamp(21px,1.9vw,32px)] font-bold mt-2.5 leading-none">{v}</span>
                </span>))}
            </div>
          </div>
          {/* السؤال هو شغلانة البسيط — على الموبايل يفضل لازق تحت عينه مش تحت أرقام */}
          <div className="order-first xl:order-none shrink-0 pb-7 xl:pb-0 xl:pt-6 xl:mt-auto">
            <p role="status" className="text-[clamp(24px,1.9vw,36px)] font-bold leading-snug">
              {ans || (best
                ? `${best.branchName} الأول: ${egp(best.salesPiasters)} ج، ${pct(best.targetPct)} من الهدف.`
                : "")}
            </p>
            <RagCitations citations={citations} dark locale={en?"en":"ar"}/>
            <div className="flex items-center gap-2.5 mt-4 text-[17px] text-white/80 overflow-x-auto scroll-thin pb-1">
              <span className="shrink-0">اسأل عن:</span>
              {["كلمني عن النهاردة","إيه اللي مستني قراري؟","مين ما قفلش ورديته؟","التحويلات المستنية إيه؟","خطة بكرة؟","الهالك كام في كل فرع؟","وصفة البسبوسة فيها إيه؟"].map((s)=>(
                <button key={s} onClick={()=>{setQ(s);ask(s);}} className="min-h-[46px] px-4 rounded-full bg-white/12 font-bold text-white hover:bg-white/22 whitespace-nowrap shrink-0">{s}</button>
              ))}
            </div>
            <div className="flex flex-wrap gap-3 mt-4">
              <input value={q} onChange={e=>setQ(e.target.value)} onKeyDown={e=>e.key==="Enter"&&ask()}
                placeholder="اسأل عن أي حاجة…" aria-label="سؤالك للسيستم"
                className="flex-1 min-w-[min(200px,100%)] h-[68px] rounded-[20px] bg-white text-ink px-5 sm:px-7 text-[20px] outline-none placeholder:text-faint"/>
              <button onClick={()=>speak()} aria-label="اسأل بصوتك" aria-pressed={listening} className={`w-[68px] h-[68px] rounded-[20px] grid place-items-center shrink-0 ${listening?"bg-brand text-white animate-pulse":"bg-white text-brand"}`}><Mic size={33}/></button>
              <button onClick={()=>ask()} className="min-h-[68px] px-6 sm:px-8 rounded-[20px] bg-white text-brand font-bold text-[20px] shrink-0">جاوبني</button>
            </div>
          </div>
        </section>

        {/* لوح القرارات والرسايل الأبيض شمال */}
        <section className="flex flex-col min-h-0 rounded-[32px] bg-panel px-5 sm:px-7 py-6">
          <h2 className="text-[28px] font-bold shrink-0">مستني قرارك{decisions.length ? <span className="text-accent"> · {ar(decisions.length)}</span> : ""}</h2>
          <div className="flex flex-col gap-3 mt-5 shrink-0">
            {decisions.length ? (showAllDecisions ? decisions : decisions.slice(0,3)).map((d,i)=>(
              <div key={i} className="px-5 sm:px-6 py-4 rounded-[22px] bg-panel2">
                <div className="flex flex-col min-[560px]:flex-row min-[560px]:items-center gap-3 min-[560px]:gap-5">
                  <div className="flex-1 min-w-0"><b className="text-[21px] block leading-snug">{d.text}</b>
                    <span className="block mt-1.5 text-[16px] text-grey">{d.meta}</span></div>
                  <button onClick={()=>{ if(d.transferId){ setApproveId(approveId===d.transferId?null:d.transferId); setApprovePin(""); }
                      else { onSwitch("full"); go(d.screen); } }}
                    aria-expanded={d.transferId ? approveId===d.transferId : undefined}
                    aria-controls={d.transferId ? `exec-approve-${d.transferId}` : undefined}
                    className={`min-h-[54px] px-7 rounded-[16px] font-bold text-[18px] shrink-0 ${i===0
                      ? "bg-accent text-onaccent ds-press hover:bg-accentlight"
                      : "bg-panel hover:text-accent"}`}>{d.action}</button>
                </div>
                {d.transferId && approveId===d.transferId && (
                  <div id={`exec-approve-${d.transferId}`} className="flex flex-wrap items-center gap-3 mt-5">
                    <input value={approvePin} autoFocus inputMode="numeric" type="password" maxLength={8}
                      onChange={e=>setApprovePin(pinDigits(e.target.value))}
                      onKeyDown={e=>e.key==="Enter"&&approvePin.length>=4&&approveTransfer(d.transferId!)}
                      placeholder="الرقم السري" aria-label="الرقم السري لاعتماد التحويل"
                      className="h-[58px] w-full max-w-[220px] rounded-[16px] bg-panel px-5 text-[20px] font-bold text-center tracking-[.3em] outline-none focus:ring-[3px] focus:ring-accentlight/50 placeholder:tracking-normal placeholder:text-faint"/>
                    <button disabled={busy||approvePin.length<4} onClick={()=>approveTransfer(d.transferId!)}
                      className="min-h-[58px] px-7 rounded-[16px] bg-accent text-onaccent font-bold text-[18px] ds-press disabled:opacity-40">أكّد الاعتماد</button>
                  </div>)}
              </div>))
            : <p className="text-[18px] text-grey py-3">مفيش حاجة مستنية قرارك.</p>}
            {decisions.length>3 && (
              <button onClick={()=>setShowAllDecisions(v=>!v)} aria-expanded={showAllDecisions}
                className="w-full min-h-[48px] rounded-[16px] bg-panel2 text-accent text-[17px] font-bold hover:bg-pinksoft">
                {showAllDecisions ? "اقفل الباقي" : `شوف الباقي — لسه ${ar(decisions.length-3)}`}</button>
            )}
          </div>
          <h2 className="text-[28px] font-bold mt-8 shrink-0">رسايل مستنية{open.length ? <span className="text-accent"> · {ar(open.length)}</span> : ""}</h2>
          <p className="text-[16px] text-grey mt-1.5">منها عاجلة <b className="text-ink">{ar(open.filter(m=>m.priority==="URGENT").length)}</b> · اتقفلت <b className="text-ink">{ar(data.messages.filter(m=>m.status==="DONE").length)}</b></p>
          <div className="flex flex-col gap-3 mt-4 shrink-0">
            {open.length ? (showAllMsgs ? open : open.slice(0,4)).map((m,i)=>simpleMsg(m,i===0))
              : <p className="text-[18px] text-grey py-3">مفيش رسايل مفتوحة.</p>}
            {open.length>4 && (
              <button onClick={()=>setShowAllMsgs(v=>!v)} aria-expanded={showAllMsgs}
                className="w-full min-h-[48px] rounded-[16px] bg-panel2 text-accent text-[17px] font-bold hover:bg-pinksoft">
                {showAllMsgs ? "اقفل الباقي" : `شوف الباقي — لسه ${ar(open.length-4)} رسالة`}</button>
            )}
          </div>
          <button onClick={()=>onSwitch("full")}
            className="mt-6 self-start min-h-[52px] px-6 inline-flex items-center gap-2.5 rounded-full bg-panel2 text-[18px] font-bold hover:text-accent shrink-0">
            <MessageSquare size={22}/> كل المراسلات والقواعد <ArrowLeft size={20}/></button>
        </section>
      </div>
    </div>);

  /* ===== ١٣ المراسلات: قنوات + فقاعات + قواعد ونموذج ===== */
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
  const openIn = (c:string)=> c==="ALL" ? open.length
    : data.messages.filter(m=>m.channel===c && m.status!=="DONE").length;

  const bubble=(m:WorkMessageDTO)=>{
    const acked = m.status==="ACKED";
    const done = m.status==="DONE";
    return (
    <article key={m.id} id={`exec-msg-${m.id}`}
      className={`max-w-full sm:max-w-[86%] rounded-[24px] px-5 sm:px-7 py-5 shrink-0 ${acked
        ? "bg-pinksoft self-end"
        : done ? "bg-panel2 self-start opacity-80"
        : `bg-panel ds-elev-panel self-start${m.priority==="URGENT" ? " ring-2 ring-danger/60" : ""}`}`}>
      <b data-no-i18n className="text-[22px] leading-snug block">{m.title}</b>
      <p data-no-i18n className="text-[18px] mt-2 leading-relaxed text-grey">{m.body}</p>
      <p className="text-[16px] text-grey mt-3">
        {KIND[m.kind]}{m.priority==="URGENT"?" عاجلة":""} · <span data-no-i18n>{m.branchName??CH[m.channel]}</span>
        {m.assigneeName && <> · المسؤول: <span data-no-i18n>{m.assigneeName}</span></>}
        {" "}· من <span data-no-i18n>{m.createdByName}</span>
        {m.ackedByName && <> · شافها <span data-no-i18n>{m.ackedByName}</span></>}
      </p>
      <div className="flex gap-2.5 mt-4">
        {m.status==="OPEN" && <button disabled={busy} onClick={()=>run(()=>messageAckAction(m.id))}
          className="min-h-[50px] px-6 rounded-full bg-panel2 font-bold text-[17px] inline-flex items-center gap-2 hover:text-accent"><Check size={19}/> شفتها</button>}
        {acked && <span className="min-h-[50px] px-6 rounded-full bg-successsoft text-successdeep font-bold text-[17px] inline-flex items-center gap-2"><Check size={19}/> شفتها</span>}
        {m.status!=="DONE" && canDone(m) && <button disabled={busy} onClick={()=>run(()=>messageDoneAction(m.id))}
          className="min-h-[50px] px-7 rounded-full font-bold text-[17px] inline-flex items-center gap-2 bg-accent text-onaccent ds-press hover:bg-accentlight"><CheckCheck size={19}/> خلصت</button>}
        {done && <span className="min-h-[50px] px-6 rounded-full bg-panel font-bold text-[17px] text-success inline-flex items-center gap-2"><CheckCheck size={19}/> اتقفلت</span>}
      </div>
    </article>);};

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-3 gap-2.5" role="tablist" aria-label="المراسلات">
        {([["msgs","الرسايل"],["compose","رسالة جديدة"],["rules","القواعد"]] as const).map(([k,label])=>(
          <button key={k} role="tab" aria-selected={fullTab===k} onClick={()=>setFullTab(k)}
            className={`min-h-[52px] px-3 rounded-full text-[17px] leading-snug ${fullTab===k ? "bg-accent text-onaccent font-bold ds-elev-accent" : "bg-panel font-semibold hover:text-accent"}`}>
            {label}{k==="msgs" && open.length ? ` · ${ar(open.length)}` : ""}</button>
        ))}
      </div>

      {fullTab==="msgs" && (<>
      {/* القنوات */}
      <aside className="bg-panel rounded-[32px] px-5 sm:px-7 py-6 flex flex-col">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <h2 className="text-[26px] font-bold">القنوات</h2>
          <p className="text-[16px] text-grey">مفتوحة <b className="text-ink">{ar(open.length)}</b> · عاجلة <b className="text-ink">{ar(open.filter(m=>m.priority==="URGENT").length)}</b> · شافها ومستنية تقفل <b className="text-ink">{ar(data.messages.filter(m=>m.status==="ACKED").length)}</b> · اتقفلت <b className="text-ink">{ar(data.messages.filter(m=>m.status==="DONE").length)}</b></p>
          {privileged && <button onClick={()=>onSwitch("simple")}
            className="ms-auto min-h-[48px] px-5 rounded-full bg-panel2 font-bold text-[17px] inline-flex items-center gap-2.5 hover:text-accent shrink-0">
            <Crown size={20}/> ارجع للبسيط</button>}
        </div>
        <div className={`grid grid-cols-2 gap-3 mt-5 items-stretch ${channels.length > 2 ? "xl:grid-cols-4" : "xl:grid-cols-2"}`}>
          {channels.map(([c,label,sub])=>{
            const active = channel===c; const n = openIn(c);
            return (
            <button key={c} onClick={()=>setChannel(c)} aria-pressed={active} aria-controls="exec-messages"
              className={`text-start px-5 py-4 rounded-[22px] h-full min-w-0 ${active
                ? "bg-brand text-white ds-press"
                : "bg-panel2 hover:text-accent"}`}>
              <span className="block text-[21px] font-bold leading-snug">{label}</span>
              <span className={`block mt-1.5 text-[16px] ${active?"text-white/75":"text-grey"}`}>
                {n ? `${ar(n)} مفتوحة · ${sub}` : `مفيش مفتوح · ${sub}`}</span>
            </button>);})}
        </div>
      </aside>

      {/* الفقاعات */}
      <section className="bg-porcelain rounded-[32px] px-5 sm:px-8 py-6 flex flex-col min-h-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 shrink-0">
          <h2 className="text-[28px] font-bold">{channelName}</h2>
          <span className="text-[17px] text-grey">آخر {ar(shown.length)} رسالة · {ar(openIn(channel))} مفتوحة</span>
        </div>
        <div id="exec-messages" className="flex flex-col gap-4 mt-5">
          {shown.length?<ShowMore initial={8}>{shown.map(bubble)}</ShowMore>:<p className="text-[18px] text-grey py-6">لسه مفيش رسايل هنا.</p>}
        </div>
        <button onClick={()=>{ setFullTab("compose"); setTimeout(()=>document.getElementById("msg-title")?.focus(),60); }}
          className="mt-5 shrink-0 flex items-center justify-between rounded-[20px] bg-panel2 px-6 h-[60px] text-[18px] text-grey hover:text-ink">
          <span>اكتب رسالة…</span><Mic size={24} className="text-accent"/></button>
      </section>
      </>)}

      {fullTab==="rules" && (
      <aside className="bg-panel rounded-[32px] px-5 sm:px-8 py-6">
        <h2 className="text-[28px] font-bold">القواعد</h2>
        <ol className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3 items-stretch">
          {["الإعلان العام للمالك والمدير بس",
            "العاجل يروح لفرع أو شخص بعينه",
            "كل رسالة ليها مسؤول واحد",
            "«شفتها» وبعدين «خلصت»، ومفيش حذف"].map((r,i)=>(
            <li key={r} className="flex items-center gap-4 rounded-[20px] bg-panel2 px-5 py-4 h-full">
              <span className="w-9 h-9 rounded-full bg-ink text-porcelain grid place-items-center text-[17px] font-bold shrink-0">{ar(i+1)}</span>
              <span className="text-[19px] font-medium leading-relaxed">{r}</span>
            </li>))}
        </ol>
      </aside>
      )}

      {fullTab==="compose" && (
      <aside className="bg-panel rounded-[32px] px-5 sm:px-8 py-6">
        <h2 className="text-[28px] font-bold">رسالة جديدة</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 mt-5">
          {([["نوع الرسالة",kind,setKind,Object.entries(KIND).filter(([k])=>privileged||k!=="ANNOUNCE")],
            ["الأولوية",priority,setPriority,[["NORMAL","عادية"],["URGENT","عاجلة"]]],
            ["الفرع",branchId,setBranchId,[["","من غير فرع"],...(privileged?data.branches:data.branches.filter(b=>b.id===data.user.branchId)).map(b=>[b.id,b.name])]],
            ["المسؤول",assigneeId,setAssigneeId,[["","من غير مسؤول"],...data.users.filter(u=>u.active).map(u=>[u.id,u.name])]],
          ] as [string,string,(v:string)=>void,[string,string][]][]).map(([label,val,set,opts])=>(
            <label key={label} className="block">
              <span className="text-[17px] font-semibold text-grey block mb-2.5">{label}</span>
              <span className="relative block">
                <select aria-label={label} value={val} onChange={e=>set(e.target.value)}
                  className="w-full h-[58px] rounded-[18px] bg-panel2 ps-5 pe-11 text-[18px] font-medium outline-none cursor-pointer focus:ring-[3px] focus:ring-accentlight/50">
                  {opts.map(([k,v])=><option key={k} value={k}>{v}</option>)}
                </select>
              </span></label>))}
          <label className="block md:col-span-2">
            <span className="text-[17px] font-semibold text-grey block mb-2.5">العنوان</span>
            <input id="msg-title" value={title} onChange={e=>setTitle(e.target.value)} placeholder="العنوان في سطر" aria-label="عنوان الرسالة"
              className="w-full h-[58px] rounded-[18px] bg-panel2 px-5 text-[18px] font-medium outline-none focus:ring-[3px] focus:ring-accentlight/50 placeholder:text-faint"/>
          </label>
          <label className="block md:col-span-2">
            <span className="text-[17px] font-semibold text-grey block mb-2.5">المطلوب</span>
            <textarea value={body} onChange={e=>setBody(e.target.value)} placeholder="المطلوب بالظبط…" aria-label="نص الرسالة" rows={4}
              className="w-full rounded-[18px] bg-panel2 px-5 py-4 text-[18px] font-medium outline-none resize-none focus:ring-[3px] focus:ring-accentlight/50 placeholder:text-faint"/>
          </label>
          <button disabled={busy} onClick={send}
            className="md:col-span-2 min-h-[64px] rounded-[18px] bg-accent text-onaccent font-bold text-[19px] ds-press hover:bg-accentlight inline-flex items-center justify-center gap-2.5">
            <Send size={22}/> ابعت جوه السيستم</button>
        </div>
      </aside>
      )}
    </div>);
}
