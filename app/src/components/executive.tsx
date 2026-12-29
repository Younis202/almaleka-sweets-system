"use client";
/** وضع المدير: متابعة سريعة (اسأل + قرارات + رسايل مستنية) أو كامل (قنوات ومراسلات بقواعد). */
import { useMemo, useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { Mic, Send, Check, CheckCheck, Crown, ArrowLeft, LayoutGrid, MessageSquare, ChevronDown } from "lucide-react";
import type { Snapshot, WorkMessageDTO } from "@/lib/types";
import { ar, egp, pct, qtyLabel } from "@/lib/format";
import { parseVoice } from "@/lib/domain/voice";
import { messageCreateAction, messageAckAction, messageDoneAction, verifyPinAction, transferApproveAction } from "@/app/actions";
import { useAction } from "./use-action";

const KIND: Record<string,string> = { ANNOUNCE:"إعلان", TASK:"مهمة", REQUEST:"طلب", ALERT:"تنبيه", NOTE:"ملحوظة" };
const CH: Record<string,string> = { ALL:"الكل", BRANCH:"فرع", FACTORY:"المصنع", MANAGEMENT:"الإدارة" };

const EN_Q:[RegExp,string][]=[[/needs my decision|decisions waiting/i,"إيه اللي مستني قراري"],[/briefing|summary of today|how is today/i,"كلمني عن النهاردة"],[/not closed|open shifts?|who.*shift/i,"مين ما قفلش ورديته"],[/transfers?/i,"التحويلات المستنية إيه"],[/late cakes?|cakes?.*late/i,"فيه تورت متأخرة"],[/expenses|spending/i,"مصروفاتنا كام"],[/weakest|worst branch/i,"أضعف فرع"],[/suppliers|what do we owe/i,"الموردين"],[/yesterday/i,"بيعنا امبارح كام"],[/how much.*sell|sales today|revenue/i,"بيعنا كام"],[/best branch/i,"أحسن فرع"],[/waste/i,"الهالك كام في كل فرع"],[/cakes?/i,"التورت"],[/drawer|cash/i,"الدرج"],[/running low|expir/i,"اللي قرب يخلص"],[/messages?/i,"رسايل مستنية"],[/target/i,"هدف"],[/margin/i,"هامش"],[/forecast|tomorrow|produce/i,"خطة بكرة"]];
/** اللي مستني قرار المالك — مصدر واحد للبسيط والسؤال، عشان العدد ما يختلفش */
export function decisionLines(data: Snapshot): {text:string;meta:string;screen:string;action:string;transferId?:string}[] {
  const out:{text:string;meta:string;screen:string;action:string;transferId?:string}[]=[
    ...data.transfers.filter(t=>t.status==="PENDING").map(t=>({text:`تحويل ${t.code} مستني اعتمادك`,meta:`${t.fromName} ← ${t.toName}`,screen:"branches",action:"اعتمد",transferId:t.id})),
    ...data.transfers.filter(t=>t.status==="RECEIVED_DIFF").map(t=>({text:`تحويل ${t.code} وصل بفرق`,meta:`${t.fromName} ← ${t.toName}`,screen:"branches",action:"راجع"})),
  ];
  const late=data.cakes.filter(c=>c.status!=="DELIVERED"&&c.status!=="CANCELLED"&&new Date(c.pickupAt).getTime()<Date.now());
  if(late.length) out.push({text:`${ar(late.length)} طلب تورتة متأخر عن ميعاده`,meta:late[0].branchName,screen:"cakes",action:"افتح الطلبات"});
  if(data.owner.wastePct>data.wasteLimitBps/100) out.push({text:`الهالك ${pct(data.owner.wastePct,1)} فوق الحد ${pct(data.wasteLimitBps/100)}`,meta:"آخر ٢٥ يوم إنتاج",screen:"production",action:"راجع الهالك"});
  const exp=data.inventory.find(i=>i.expiresAt&&new Date(i.expiresAt).getTime()<Date.now()+18*3600_000&&!i.isIngredient);
  if(exp) out.push({text:`${exp.itemName} — صلاحيته بتخلص الليلة`,meta:exp.branchName,screen:"inventory",action:"راجع المخزون"});
  const plan=data.ops.forecast.filter(f=>f.suggestedBatches!==null&&f.suggestedBatches>0);
  if(plan.length) out.push({text:`خطة بكرة: ${plan.slice(0,2).map(f=>`${ar(f.suggestedBatches!)} تشغيلة ${f.productName}`).join("، ")}`,meta:data.ops.mapePct!==null?`خطأ التوقّع آخر أسبوع ${pct(data.ops.mapePct,1)}`:"من بيع ٢٨ يوم والمخزون",screen:"production",action:"شوف الخطة"});
  const reorder=data.ops.reorder[0];
  if(reorder&&reorder.coverDays<5) out.push({text:`${reorder.name} يكفي ${ar(Math.round(reorder.coverDays))} أيام بس`,meta:`اطلب قبل ما يقف الإنتاج`,screen:"inventory",action:"اشتري خامات"});
  const urgent=data.messages.filter(m=>m.status!=="DONE"&&m.priority==="URGENT");
  if(urgent.length) out.push({text:`${ar(urgent.length)} رسالة عاجلة مستنية`,meta:urgent[0].title,screen:"executive",action:"افتح المراسلات"});
  return out;
}
export function answerQuestion(data: Snapshot, q: string): string {
  const raw = q.trim(); if (!raw) return "";
  if (data.user.role !== "OWNER" && data.user.role !== "ADMIN")
    return "دي من بيانات الإدارة. اسأل من زرار «اتكلم» عن شغل دورك.";
  // سؤال مركّب يتجاوب مركّب، زي الصوت بالظبط
  const parts = raw.split(/\s+و(?=[\u0600-\u06FF])|\s+and\s+/i).map(x=>x.trim()).filter(Boolean);
  if (parts.length > 1) {
    const answers = [...new Set(parts.map(p=>answerOne(data,p)))].filter(a=>a && !a.startsWith("اسألني عن:"));
    if (answers.length > 1) return answers.join(" ");
    if (answers.length === 1 && parts.length > 1) return answers[0];
  }
  return answerOne(data, raw);
}
function answerOne(data: Snapshot, q: string): string {
  let t = q.trim(); if (!t) return "";
  for (const [re,ar] of EN_Q) if (re.test(t)) { t = ar; break; }
  const sales = data.branchDay.reduce((a,b)=>a+b.salesPiasters,0);
  const yest = data.branchDay.reduce((a,b)=>a+b.yesterdayPiasters,0);
  const open = data.messages.filter(m=>m.status!=="DONE");
  const intent = parseVoice(t);
  if (/مستني قراري|قراراتي|محتاج قراري/.test(t)) { const d=decisionLines(data);
    return d.length ? `عندك ${ar(d.length)} قرار مستني: ${d.slice(0,4).map(x=>x.text).join("؛ ")}.${d.length>4?` ولسه ${ar(d.length-4)} تحت في «مستني قرارك».`:""}` : "مفيش حاجة مستنية قرارك. الدنيا نضيفة."; }
  if (/كلمني عن النهاردة|ملخص النهاردة|ملخص اليوم|أخبار الشغل/.test(t)) {
    const m=data.owner.monthSalesPiasters?((data.owner.monthSalesPiasters-data.owner.monthCostPiasters)/data.owner.monthSalesPiasters)*100:0;
    const best=[...data.owner.rows].sort((a,b)=>b.salesPiasters-a.salesPiasters)[0];
    const d=decisionLines(data);
    return `${sales?`بيعنا النهاردة ${egp(sales)} ج في ${ar(data.branchDay.reduce((a,b)=>a+b.invoices,0))} فاتورة${yest?`، ${sales>=yest?"أعلى":"أقل"} من امبارح بـ${pct(Math.abs((sales-yest)/yest*100),1)}`:""}`:`لسه مفيش بيع النهاردة، وامبارح بيعنا ${egp(yest)} ج`}. هامش الفترة ${pct(m,1)}، والأدراج ${egp(data.owner.drawerCashPiasters)} ج.${best?` أحسن فرع ${best.branchName} بـ${pct(best.targetPct)} من الهدف.`:""} ${d.length?`مستني قرارك ${ar(d.length)}، أولهم: ${d[0].text}.`:"مفيش قرارات مستنية."}${open.length?` ورسايل مفتوحة ${ar(open.length)}.`:""}`; }
  if (/مصروفات|مصاريف/.test(t)) { const top=data.expenses.slice(0,3);
    return `مصروفات الفترة ${egp(data.owner.monthExpensesPiasters)} ج.${top.length?` آخرها: ${top.map(e=>`${e.category} ${egp(e.amountPiasters)} ج`).join("، ")}.`:""}`; }
  if (/أضعف فرع|اضعف فرع|أقل فرع/.test(t)) { const r=[...data.owner.rows].sort((a,b)=>a.salesPiasters-b.salesPiasters)[0];
    return r?`أضعف فرع في الفترة ${r.branchName}: ${egp(r.salesPiasters)} ج، ${pct(r.targetPct)} من الهدف، هامش ${pct(r.marginPct)} وهالك ${pct(r.wastePct,1)}.`:"لسه مفيش بيانات فروع."; }
  if (/موردين|ديون|علينا كام/.test(t)) { const due=data.ops.supplierBalances.filter(x=>x.duePiasters>0).sort((a,b)=>b.duePiasters-a.duePiasters);
    const total=due.reduce((a,x)=>a+x.duePiasters,0);
    return due.length?`علينا للموردين ${egp(total)} ج. أكبرهم: ${due.slice(0,3).map(x=>`${x.name} ${egp(x.duePiasters)} ج`).join("، ")}.`:"مفيش مستحقات موردين مفتوحة. حساباتهم خالصة."; }
  if (/(امبارح|أمس)/.test(t) && /(بيعنا|بعنا|مبيعات)/.test(t))
    return `بيعنا امبارح ${egp(yest)} ج، والنهاردة لحد دلوقتي ${egp(sales)} ج.`;
  // فرع بعينه: «ميدان المطافي باع كام؟»
  const branchHit = data.branches.filter(b=>b.kind==="SHOP").find(b=>t.includes(b.name));
  if (branchHit && /(باع|بيع|مبيعات|كام)/.test(t)) {
    const day=data.branchDay.find(b=>b.branchId===branchHit.id);
    const row=data.owner.rows.find(r=>r.branchId===branchHit.id);
    return `${branchHit.name} باع النهاردة ${egp(day?.salesPiasters??0)} ج في ${ar(day?.invoices??0)} فاتورة${row?`، وفي الفترة ${egp(row.salesPiasters)} ج (${pct(row.targetPct)} من الهدف، هامش ${pct(row.marginPct)})`:""}.`; }
  if (/بكرة|خطة|توقع|ننتج/.test(t)) { const o=data.ops;
    if(!o.ready) return `لسه بنجمّع بيانات — خطة بكرة بعد ٧ أيام بيع كاملة (عندنا ${ar(o.activeDays)}).`;
    const top=o.forecast.filter(f=>f.suggestedBatches!==null&&f.suggestedBatches>0).slice(0,3);
    return `مبيعات بكرة المتوقعة ${o.tomorrowSalesPiasters!==null?egp(o.tomorrowSalesPiasters)+" ج":"—"}${o.mapePct!==null?` (خطأ آخر أسبوع ${pct(o.mapePct,1)})`:""}. ${top.length?"الإنتاج المقترح: "+top.map(f=>`${ar(f.suggestedBatches!)} تشغيلة ${f.productName}`).join("، ")+".":"المخزون يكفي بكرة."}`; }
  if (/تحويل/.test(t)) { const pend=data.transfers.filter(x=>x.status==="PENDING"), diff=data.transfers.filter(x=>x.status==="RECEIVED_DIFF"), transit=data.transfers.filter(x=>x.status==="IN_TRANSIT");
    if(!pend.length&&!diff.length&&!transit.length) return "مفيش تحويلات مستنية ولا في الطريق.";
    return `${pend.length?`${ar(pend.length)} تحويل مستني اعتمادك: ${pend.map(x=>`${x.code} من ${x.fromName} لـ${x.toName}`).join("؛ ")}. `:""}${diff.length?`${ar(diff.length)} وصل بفرق ومستني تقفله: ${diff.map(x=>x.code).join("، ")}. `:""}${transit.length?`${ar(transit.length)} في الطريق.`:""}`.trim(); }
  if (/ما قفل|مقفلش|قفلش|ورديات مفتوحة|وردية مفتوحة|الدرج/.test(t)) { const openS=data.shifts.filter(s=>s.status==="OPEN");
    return openS.length?`${ar(openS.length)} وردية لسه ما اتقفلتش: ${openS.map(s=>`${s.userName} في ${s.branchName}`).join("، ")}. المتوقع في الأدراج ${egp(data.owner.drawerCashPiasters)} ج بنفس حساب القفل.`:"كل الورديات مقفولة. مفيش درج مفتوح."; }
  if (/متأخر/.test(t) && /تورت|طلب/.test(t)) { const late=data.cakes.filter(c=>c.status!=="DELIVERED"&&c.status!=="CANCELLED"&&new Date(c.pickupAt).getTime()<Date.now());
    return late.length?`${ar(late.length)} طلب تورتة متأخر عن ميعاده: ${late.slice(0,4).map(c=>`${c.customerName} (${c.branchName})`).join("، ")}${late.length>4?` ولسه ${ar(late.length-4)}`:""}.`:"مفيش تورت متأخرة عن ميعادها."; }
  if (/رسايل|مراسلات/.test(t)) return open.length ? `عندك ${ar(open.length)} رسالة مفتوحة، منهم ${ar(open.filter(m=>m.priority==="URGENT").length)} عاجلة. أقدمهم: «${open[open.length-1].title}».` : "مفيش رسايل مفتوحة. الدنيا نضيفة.";
  if (/احسن فرع|أحسن فرع|افضل فرع|أفضل فرع/.test(t)) { const r=[...data.owner.rows].sort((a,b)=>b.salesPiasters-a.salesPiasters)[0]; return r?`أحسن فرع في الفترة ${r.branchName}: ${egp(r.salesPiasters)} ج، ${pct(r.targetPct)} من الهدف، هامش ${pct(r.marginPct)}.`:"لسه مفيش بيانات فروع."; }
  if (/هدف/.test(t)) return data.owner.rows.map(r=>`${r.branchName} ${pct(r.targetPct)}`).join(" · ");
  if (intent.kind==="query") {
    if (intent.topic==="sales"||intent.topic==="margin") { const m=data.owner.monthSalesPiasters?((data.owner.monthSalesPiasters-data.owner.monthCostPiasters)/data.owner.monthSalesPiasters)*100:0; return sales?`بيعنا النهاردة ${egp(sales)} ج${yest?` (\u2066${sales>=yest?"+":"−"}${pct(Math.abs((sales-yest)/yest*100),1)}\u2069 عن أمس)`:""}، وهامش الفترة ${pct(m)}.`:`لسه مفيش بيع النهاردة، وامبارح بيعنا ${egp(yest)} ج، وهامش الفترة ${pct(m)}.`; }
    if (intent.topic==="waste") return `الهالك ${pct(data.owner.wastePct,1)} والحد المسموح ${pct(data.wasteLimitBps/100)}. كل فرع: ${data.owner.rows.map(r=>`${r.branchName} ${pct(r.wastePct,1)}`).join("، ")}.`;
    if (intent.topic==="cakes") { const o=data.cakes.filter(c=>c.status!=="DELIVERED"&&c.status!=="CANCELLED"); return `طلبات تورت مفتوحة ${ar(o.length)}، جاهز منها ${ar(o.filter(c=>c.status==="READY").length)}، وعربونات ملتزمين بيها ${egp(data.owner.depositLiabilityPiasters)} ج.`; }
    if (intent.topic==="shift") { const openS=data.shifts.filter(s=>s.status==="OPEN"); return openS.length?`${ar(openS.length)} وردية لسه ما اتقفلتش: ${openS.map(s=>`${s.userName} في ${s.branchName}`).join("، ")}. المتوقع في الأدراج ${egp(data.owner.drawerCashPiasters)} ج.`:"كل الورديات مقفولة."; }
    if (intent.topic==="expiry") { const soon=data.inventory.filter(i=>i.expiresAt&&new Date(i.expiresAt).getTime()<Date.now()+86400000); return soon.length?`قرب يخلص: ${soon.slice(0,4).map(i=>`${i.itemName} (${i.branchName})`).join("، ")}.`:"مفيش حاجة صلاحيتها بتخلص النهاردة."; }
    if (intent.topic==="stock") { const low=data.products.filter(p=>Object.values(p.stockByBranch).some(v=>v<p.minStockQtyMilli)); return low.length?`قرب يخلص: ${low.slice(0,5).map(p=>p.name).join("، ")}.`:"المخزون فوق الحد الأدنى في كل الفروع."; }
  }
  return "اسألني عن: كلمني عن النهاردة، إيه اللي مستني قراري، مين ما قفلش ورديته، التحويلات المستنية، التورت المتأخرة، بيعنا كام، خطة بكرة، الهالك في كل فرع، المصروفات، الموردين، أو الدرج.";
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
  const [kind,setKind]=useState("TASK"); const [priority,setPriority]=useState("NORMAL");
  const [title,setTitle]=useState(""); const [body,setBody]=useState("");
  const [branchId,setBranchId]=useState(privileged ? "" : (data.user.branchId ?? "")); const [assigneeId,setAssigneeId]=useState("");
  const [channel,setChannel]=useState("ALL");
  const [approveId,setApproveId]=useState<string|null>(null); const [approvePin,setApprovePin]=useState("");
  const approveTransfer=(id:string)=>run(async()=>{
    const ok=await verifyPinAction(approvePin,"transfer-approve");
    if(!ok.ok) return ok;
    return transferApproveAction(id, ok.token);
  },()=>{ setApproveId(null); setApprovePin(""); refresh?.(); });
  const { pending: busy, run } = useAction(notify);
  const open = data.messages.filter(m=>m.status!=="DONE");
  const shown = channel==="ALL" ? data.messages : data.messages.filter(m=>m.channel===channel);
  const decisions = useMemo(()=>decisionLines(data),[data]);
  const best = [...data.owner.rows].sort((a,b)=>b.salesPiasters-a.salesPiasters)[0];
  const ask=(text=q)=>{ const a=answerQuestion(data,text); setAns(a); return a; };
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
      const a=ask(text);
      // الإجابة تتقال بصوت، وبعدها يسمع سؤال متابعة واحد («والهالك؟») من غير لمس
      if(a) speakAnswer(a,()=>{ if(!followUp) setTimeout(()=>speak(true),350); }); };
    r.onerror=()=>{setListening(false); if(!followUp) notify("ما سمعتكش كويس — جرّب تاني أو اكتب سؤالك",true);};
    r.onend=()=>setListening(false); setListening(true);
    try{ r.start(); }catch{ setListening(false); } };
  const send=()=>run(()=>messageCreateAction({kind,priority,title,body,branchId:branchId||undefined,assigneeId:assigneeId||undefined}),()=>{setTitle("");setBody("");setChannel(!privileged?"ALL":kind==="ANNOUNCE"?"ALL":branchId?"BRANCH":"MANAGEMENT");});

  const metaOf=(m:WorkMessageDTO)=>
    `${KIND[m.kind]}${m.priority==="URGENT"?" عاجلة":""} · ${m.branchName??CH[m.channel]} · ${m.createdByName}${m.assigneeName?` · المسؤول ${m.assigneeName}`:""}`;

  /* صف رسالة في البسيط: من غير نقطة، وزرار مارون واحد بس في القسم كله */
  const simpleMsg=(m:WorkMessageDTO, primary:boolean)=>(
    <article key={m.id} className="flex items-center gap-5 px-7 py-6 rounded-[22px] bg-panel2 shrink-0">
      <div className="flex-1 min-w-0">
        <b className="text-[24px] leading-snug block">{m.title}</b>
        <span className="block mt-2.5 text-[17px] text-grey">{metaOf(m)}</span>
      </div>
      <div className="flex gap-2.5 shrink-0">
        {m.status==="OPEN" && <button disabled={busy} onClick={()=>run(()=>messageAckAction(m.id))}
          className="min-h-[54px] px-6 rounded-[16px] bg-panel font-bold text-[17px] inline-flex items-center gap-2 hover:text-accent"><Check size={19}/> شفتها</button>}
        {m.status!=="DONE" && <button disabled={busy} onClick={()=>run(()=>messageDoneAction(m.id))}
          className={`min-h-[54px] px-7 rounded-[16px] font-bold text-[17px] inline-flex items-center gap-2 ${primary
            ? "bg-accent text-onaccent shadow-[0_3px_0_rgb(62_18_32)] hover:bg-accentlight"
            : "bg-panel hover:text-accent"}`}><CheckCheck size={19}/> خلصت</button>}
      </div>
    </article>);

  if (mode==="simple") return (
    <div className="min-h-screen xl:h-screen overflow-y-auto xl:overflow-hidden flex flex-col bg-porcelain text-ink px-4 sm:px-6 xl:px-10 pt-6 xl:pt-8 pb-6 xl:pb-8">
      <header className="shrink-0 flex flex-wrap items-center gap-x-4 gap-y-3 xl:gap-8 relative pb-5 xl:pb-7">
        <div>
          <h1 className="text-[clamp(30px,2.6vw,44px)] font-bold leading-tight whitespace-nowrap">{new Date().getHours()<12?"صباح الخير":"مساء الخير"}</h1>
          <p className="text-grey text-[18px]">{data.user.name} · الملكة · {data.todayLabel}{data.demoData?" · بيانات تجريبية للعرض":""}</p>
        </div>
        <span className="hidden min-[1400px]:block absolute left-1/2 -translate-x-1/2 text-[21px] font-semibold text-grey">النهاردة · كل الفروع</span>
        <div className="ms-auto flex flex-wrap items-center gap-2.5">
          {headerExtra}
          <button onClick={()=>onSwitch("full")}
            className="min-h-[56px] px-7 rounded-full bg-panel2 font-bold text-[18px] inline-flex items-center gap-2.5 hover:text-accent whitespace-nowrap shrink-0">
            <LayoutGrid size={22}/> شوف كل حاجة</button>
        </div>
      </header>

      <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-[minmax(0,58fr)_minmax(0,42fr)] gap-6">
        {/* البطل المارون يمين */}
        <section className="bg-brand text-white flex flex-col rounded-[32px] px-6 sm:px-9 2xl:px-12 py-7 2xl:py-10 min-h-0">
          <div className="shrink-0">
            <div className="text-[21px] text-white/85">مبيعات الفترة</div>
            <div className="text-[clamp(48px,4.6vw,92px)] font-bold leading-tight mt-4">{egp(data.owner.monthSalesPiasters)} <span className="text-[36px] font-semibold">ج</span></div>
            <div className="grid grid-cols-2 2xl:grid-cols-4 gap-4 mt-6">
              {[[ "قرارات مستنية", ar(decisions.length) ],[ "رسايل مفتوحة", ar(open.length) ],
                [ "الأدراج", `${egp(data.owner.drawerCashPiasters)} ج` ],
                [ "ورديات مفتوحة", ar(data.shifts.filter(s=>s.status==="OPEN").length) ]].map(([l,v])=>(
                <span key={l} className="block rounded-[20px] bg-white/13 px-6 py-5">
                  <span className="block text-[18px] text-white/80">{l}</span>
                  <span className="block text-[clamp(26px,2vw,36px)] font-bold mt-4 leading-none whitespace-nowrap">{v}</span>
                </span>))}
            </div>
          </div>
          <div className="grid grid-cols-1 min-[560px]:grid-cols-3 gap-4 mt-5 shrink-0">
            {[[ "مبيعات اليوم", `${egp(data.branchDay.reduce((a,b)=>a+b.salesPiasters,0))} ج` ],
              [ "فواتير اليوم", ar(data.branchDay.reduce((a,b)=>a+b.invoices,0)) ],
              [ "هامش الفترة", pct(data.owner.monthSalesPiasters?((data.owner.monthSalesPiasters-data.owner.monthCostPiasters)/data.owner.monthSalesPiasters)*100:0) ]].map(([l,v])=>(
              <span key={l} className="block rounded-[20px] bg-black/20 px-6 py-5">
                <span className="block text-[18px] text-white/80">{l}</span>
                <span className="block text-[clamp(24px,1.8vw,32px)] font-bold mt-3 leading-none whitespace-nowrap">{v}</span>
              </span>))}
          </div>
          {/* السؤال هو شغلانة البسيط — على الموبايل يفضل لازق تحت عينه مش تحت أرقام */}
          <div className="order-first xl:order-none shrink-0 pb-7 xl:pb-0 xl:pt-6 xl:mt-auto">
            <p role="status" className="text-[clamp(24px,1.9vw,36px)] font-bold leading-snug">
              {ans || (best
                ? `${best.branchName} الأول: ${egp(best.salesPiasters)} ج، ${pct(best.targetPct)} من الهدف.`
                : "اسألني عن شغلك، وأنا أجاوبك من السيستم.")}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0 mt-4 text-[18px] text-white/80">
              <span>اسأل عن:</span>
              {["كلمني عن النهاردة","إيه اللي مستني قراري؟","مين ما قفلش ورديته؟","التحويلات المستنية إيه؟","خطة بكرة؟","الهالك كام في كل فرع؟"].map((s,i)=>(
                <span key={s} className="inline-flex items-center gap-3">
                  {i>0 && <span aria-hidden>·</span>}
                  <button onClick={()=>{setQ(s);ask(s);}} className="min-h-[44px] font-semibold text-white/85 hover:text-white">{s}</button>
                </span>))}
            </div>
            <div className="flex flex-wrap gap-3 mt-4">
              <input value={q} onChange={e=>setQ(e.target.value)} onKeyDown={e=>e.key==="Enter"&&ask()}
                placeholder="اسأل عن أي حاجة…" aria-label="سؤالك للسيستم"
                className="flex-1 min-w-[200px] h-[68px] rounded-[20px] bg-white text-ink px-7 text-[20px] outline-none placeholder:text-faint"/>
              <button onClick={()=>speak()} aria-label="اسأل بصوتك" aria-pressed={listening} className={`w-[68px] h-[68px] rounded-[20px] grid place-items-center shrink-0 ${listening?"bg-brand text-white animate-pulse":"bg-white text-brand"}`}><Mic size={33}/></button>
              <button onClick={()=>ask()} className="min-h-[68px] px-8 rounded-[20px] bg-white text-brand font-bold text-[20px] shrink-0">جاوبني</button>
            </div>
          </div>
        </section>

        {/* لوح القرارات والرسايل الأبيض شمال */}
        <section className="flex flex-col min-h-0 rounded-[32px] bg-panel px-5 sm:px-7 2xl:px-9 py-7 2xl:py-9 overflow-y-auto scroll-thin">
          <h2 className="text-[32px] font-bold shrink-0">مستني قرارك</h2>
          <div className="flex flex-col gap-4 mt-6 shrink-0">
            {decisions.length ? decisions.map((d,i)=>(
              <div key={i} className="px-7 py-6 rounded-[22px] bg-panel2">
                <div className="flex items-center gap-5">
                  <div className="flex-1 min-w-0"><b className="text-[24px] block leading-snug">{d.text}</b>
                    <span className="block mt-2.5 text-[17px] text-grey">{d.meta}</span></div>
                  <button onClick={()=>{ if(d.transferId){ setApproveId(approveId===d.transferId?null:d.transferId); setApprovePin(""); }
                      else { onSwitch("full"); go(d.screen); } }}
                    aria-expanded={d.transferId ? approveId===d.transferId : undefined}
                    className={`min-h-[54px] px-7 rounded-[16px] font-bold text-[18px] shrink-0 ${i===0
                      ? "bg-accent text-onaccent shadow-[0_3px_0_rgb(62_18_32)] hover:bg-accentlight"
                      : "bg-panel hover:text-accent"}`}>{d.action}</button>
                </div>
                {d.transferId && approveId===d.transferId && (
                  <div className="flex flex-wrap items-center gap-3 mt-5">
                    <input value={approvePin} autoFocus inputMode="numeric" type="password" maxLength={8}
                      onChange={e=>setApprovePin(e.target.value.replace(/[٠-٩]/g,(x)=>String("٠١٢٣٤٥٦٧٨٩".indexOf(x))).replace(/\D/g,""))}
                      onKeyDown={e=>e.key==="Enter"&&approvePin.length>=4&&approveTransfer(d.transferId!)}
                      placeholder="الرقم السري" aria-label="الرقم السري لاعتماد التحويل"
                      className="h-[58px] w-[220px] rounded-[16px] bg-panel px-5 text-[20px] font-bold text-center tracking-[.3em] outline-none focus:ring-[3px] focus:ring-accentlight/50 placeholder:tracking-normal placeholder:text-faint"/>
                    <button disabled={busy||approvePin.length<4} onClick={()=>approveTransfer(d.transferId!)}
                      className="min-h-[58px] px-7 rounded-[16px] bg-accent text-onaccent font-bold text-[18px] shadow-[0_3px_0_rgb(62_18_32)] disabled:opacity-40">أكّد الاعتماد</button>
                    <span className="text-[17px] text-grey">الاعتماد بيحرّك البضاعة وبيتسجل باسمك.</span>
                  </div>)}
              </div>))
            : <p className="text-[19px] text-grey py-4">مفيش حاجة مستنية قرارك.</p>}
          </div>
          <h2 className="text-[32px] font-bold mt-10 shrink-0">رسايل مستنية</h2>
          <div className="flex flex-col gap-4 mt-6 shrink-0">
            {open.length ? open.slice(0,4).map((m,i)=>simpleMsg(m,i===0))
              : <p className="text-[19px] text-grey py-4">مفيش رسايل مفتوحة.</p>}
          </div>
          {open.length>4 && <p className="text-[17px] text-grey mt-4 shrink-0">ولسه {ar(open.length-4)} رسالة في المراسلات.</p>}
          <button onClick={()=>onSwitch("full")}
            className="mt-auto pt-8 self-start min-h-[52px] px-6 inline-flex items-center gap-2.5 rounded-full bg-panel2 text-[18px] font-bold hover:text-accent shrink-0">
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
    <article key={m.id}
      className={`max-w-[86%] rounded-[26px] px-8 py-7 shrink-0 ${acked
        ? "bg-brand text-white self-end"
        : done ? "bg-panel2 self-start opacity-80" : "bg-panel shadow-[0_2px_14px_rgb(60_30_35/.07)] self-start"}`}>
      <b className="text-[25px] leading-snug block">{m.title}</b>
      <p className={`text-[19px] mt-3 leading-relaxed ${acked?"text-white/90":"text-grey"}`}>{m.body}</p>
      <div className="flex flex-wrap items-center gap-2.5 mt-5">
        <span className={`px-4 py-1.5 rounded-full text-[16px] font-semibold ${acked?"bg-white/15":"bg-panel2"}`}>
          {KIND[m.kind]}{m.priority==="URGENT"?" عاجلة":""}</span>
        <span className={`px-4 py-1.5 rounded-full text-[16px] font-semibold ${acked?"bg-white/15":"bg-panel2"}`}>
          {m.branchName??CH[m.channel]}</span>
        {m.assigneeName && <span className={`px-4 py-1.5 rounded-full text-[16px] font-semibold ${acked?"bg-white/15":"bg-panel2"}`}>
          المسؤول: {m.assigneeName}</span>}
        <span className={`px-4 py-1.5 rounded-full text-[16px] font-semibold ${acked?"bg-white/15":"bg-panel2"}`}>
          من {m.createdByName}</span>
        {m.ackedByName && <span className={`px-4 py-1.5 rounded-full text-[16px] font-semibold ${acked?"bg-white/15":"bg-panel2"}`}>
          شافها {m.ackedByName}</span>}
      </div>
      <div className="flex gap-2.5 mt-5">
        {m.status==="OPEN" && <button disabled={busy} onClick={()=>run(()=>messageAckAction(m.id))}
          className="min-h-[50px] px-6 rounded-full bg-panel2 font-bold text-[17px] inline-flex items-center gap-2 hover:text-accent"><Check size={19}/> شفتها</button>}
        {acked && <span className="min-h-[50px] px-6 rounded-full bg-[#dcead9] text-[#2f5d3a] font-bold text-[17px] inline-flex items-center gap-2"><Check size={19}/> شفتها</span>}
        {m.status!=="DONE" && canDone(m) && <button disabled={busy} onClick={()=>run(()=>messageDoneAction(m.id))}
          className={`min-h-[50px] px-7 rounded-full font-bold text-[17px] inline-flex items-center gap-2 ${acked
            ? "bg-white/85 text-brand hover:bg-white"
            : "bg-accent text-onaccent shadow-[0_3px_0_rgb(62_18_32)] hover:bg-accentlight"}`}><CheckCheck size={19}/> خلصت</button>}
        {done && <span className="min-h-[50px] px-6 rounded-full bg-panel font-bold text-[17px] text-success inline-flex items-center gap-2"><CheckCheck size={19}/> اتقفلت</span>}
      </div>
    </article>);};

  return (
    <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-visible scroll-thin grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] 2xl:grid-cols-[330px_minmax(0,1fr)_420px] gap-6">
      {/* القنوات */}
      <aside className="bg-panel rounded-[32px] px-7 py-8 flex flex-col min-h-0">
        <h2 className="text-[30px] font-bold shrink-0">القنوات</h2>
        <div className="flex lg:flex-col gap-4 mt-6 overflow-x-auto lg:overflow-y-auto scroll-thin pe-1 pb-1 lg:pb-0">
          {channels.map(([c,label,sub])=>{
            const active = channel===c; const n = openIn(c);
            return (
            <button key={c} onClick={()=>setChannel(c)} aria-pressed={active}
              className={`text-start px-6 lg:px-7 py-5 lg:py-6 rounded-[22px] shrink-0 min-w-[210px] lg:min-w-0 ${active
                ? "bg-brand text-white shadow-[0_3px_0_rgb(62_18_32)]"
                : "bg-panel2 hover:text-accent"}`}>
              <span className="block text-[24px] font-bold leading-snug">{label}</span>
              <span className={`block mt-2.5 text-[17px] ${active?"text-white/75":"text-grey"}`}>
                {n ? `${ar(n)} مفتوحة · ${sub}` : `مفيش مفتوح · ${sub}`}</span>
            </button>);})}
        </div>
        {privileged && <button onClick={()=>onSwitch("simple")}
          className="mt-auto pt-6 self-start min-h-[52px] px-6 rounded-full bg-panel2 font-bold text-[18px] inline-flex items-center gap-2.5 hover:text-accent shrink-0">
          <Crown size={21}/> ارجع للبسيط</button>}
      </aside>

      {/* الفقاعات */}
      <section className="bg-porcelain rounded-[32px] px-9 py-8 flex flex-col min-h-0">
        <div className="flex items-baseline justify-between gap-4 shrink-0">
          <h2 className="text-[32px] font-bold">{channelName}</h2>
          <span className="text-[17px] text-grey">آخر {ar(shown.length)} رسالة · {ar(openIn(channel))} مفتوحة</span>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin flex flex-col gap-5 mt-7 pe-1">
          {shown.length?shown.map(bubble):<p className="text-[19px] text-grey py-8">لسه مفيش رسايل هنا.</p>}
        </div>
        <button onClick={()=>document.getElementById("msg-title")?.focus()}
          className="mt-6 shrink-0 flex items-center justify-between rounded-[20px] bg-panel2 px-7 h-[68px] text-[19px] text-grey hover:text-ink">
          <span>اكتب رسالة…</span><Mic size={24} className="text-accent"/></button>
      </section>

      {/* القواعد + رسالة جديدة */}
      <aside className="bg-panel rounded-[32px] px-8 py-8 overflow-y-auto scroll-thin min-h-0">
        <h2 className="text-[30px] font-bold">القواعد</h2>
        <ol className="mt-6 flex flex-col">
          {["الإعلان العام للمالك والمدير بس",
            "العاجل يروح لفرع أو شخص بعينه",
            "كل رسالة ليها مسؤول واحد",
            "«شفتها» وبعدين «خلصت»، ومفيش حذف"].map((r,i)=>(
            <li key={r} className="flex items-center gap-4 py-4 border-b border-panel2 last:border-0">
              <span className="w-9 h-9 rounded-full bg-ink text-porcelain grid place-items-center text-[17px] font-bold shrink-0">{ar(i+1)}</span>
              <span className="text-[19px] font-medium leading-relaxed">{r}</span>
            </li>))}
        </ol>
        <p className="text-grey text-[17px]">أنواع الرسالة: إعلان · مهمة · طلب · تنبيه · ملحوظة</p>

        <h2 className="text-[28px] font-bold mt-10">رسالة جديدة</h2>
        <div className="flex flex-col gap-5 mt-6">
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
                <ChevronDown size={20} className="absolute end-4 top-1/2 -translate-y-1/2 text-grey pointer-events-none"/>
              </span></label>))}
          <label className="block">
            <span className="text-[17px] font-semibold text-grey block mb-2.5">العنوان</span>
            <input id="msg-title" value={title} onChange={e=>setTitle(e.target.value)} placeholder="العنوان في سطر" aria-label="عنوان الرسالة"
              className="w-full h-[58px] rounded-[18px] bg-panel2 px-5 text-[18px] font-medium outline-none focus:ring-[3px] focus:ring-accentlight/50 placeholder:text-faint"/>
          </label>
          <label className="block">
            <span className="text-[17px] font-semibold text-grey block mb-2.5">المطلوب</span>
            <textarea value={body} onChange={e=>setBody(e.target.value)} placeholder="المطلوب بالظبط…" aria-label="نص الرسالة" rows={4}
              className="w-full rounded-[18px] bg-panel2 px-5 py-4 text-[18px] font-medium outline-none resize-none focus:ring-[3px] focus:ring-accentlight/50 placeholder:text-faint"/>
          </label>
          <button disabled={busy} onClick={send}
            className="min-h-[64px] rounded-[18px] bg-accent text-onaccent font-bold text-[19px] shadow-[0_3px_0_rgb(62_18_32)] hover:bg-accentlight inline-flex items-center justify-center gap-2.5">
            <Send size={22}/> ابعت جوه السيستم</button>
        </div>
      </aside>
    </div>);
}
