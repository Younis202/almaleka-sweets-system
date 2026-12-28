"use client";
/** وضع المدير: متابعة سريعة (اسأل + قرارات + رسايل مستنية) أو كامل (قنوات ومراسلات بقواعد). */
import { useMemo, useState } from "react";
import { Mic, Send, Check, CheckCheck, Crown, ArrowLeft, LayoutGrid, MessageSquare, ChevronDown } from "lucide-react";
import type { Snapshot, WorkMessageDTO } from "@/lib/types";
import { ar, egp, pct } from "@/lib/format";
import { parseVoice } from "@/lib/domain/voice";
import { messageCreateAction, messageAckAction, messageDoneAction } from "@/app/actions";
import { useAction } from "./use-action";

const KIND: Record<string,string> = { ANNOUNCE:"إعلان", TASK:"مهمة", REQUEST:"طلب", ALERT:"تنبيه", NOTE:"ملحوظة" };
const CH: Record<string,string> = { ALL:"الكل", BRANCH:"فرع", FACTORY:"المصنع", MANAGEMENT:"الإدارة" };

export function answerQuestion(data: Snapshot, q: string): string {
  const t = q.trim(); if (!t) return "";
  const sales = data.branchDay.reduce((a,b)=>a+b.salesPiasters,0);
  const yest = data.branchDay.reduce((a,b)=>a+b.yesterdayPiasters,0);
  const open = data.messages.filter(m=>m.status!=="DONE");
  const intent = parseVoice(t);
  if (/رسايل|مراسلات|مستني|قرار/.test(t)) return open.length ? `عندك ${ar(open.length)} رسالة مفتوحة، منهم ${ar(open.filter(m=>m.priority==="URGENT").length)} عاجلة. أقدمهم: «${open[open.length-1].title}».` : "مفيش رسايل مفتوحة. الدنيا نضيفة.";
  if (/احسن فرع|أحسن فرع|افضل فرع|أفضل فرع/.test(t)) { const r=[...data.owner.rows].sort((a,b)=>b.salesPiasters-a.salesPiasters)[0]; return r?`أحسن فرع في الفترة ${r.branchName}: ${egp(r.salesPiasters)} ج، ${pct(r.targetPct)} من الهدف، هامش ${pct(r.marginPct)}.`:"لسه مفيش بيانات فروع."; }
  if (/هدف/.test(t)) return data.owner.rows.map(r=>`${r.branchName} ${pct(r.targetPct)}`).join(" · ");
  if (intent.kind==="query") {
    if (intent.topic==="sales"||intent.topic==="margin") { const m=data.owner.monthSalesPiasters?((data.owner.monthSalesPiasters-data.owner.monthCostPiasters)/data.owner.monthSalesPiasters)*100:0; return `بيعنا النهاردة ${egp(sales)} ج${yest?` (${sales>=yest?"+":"−"}${pct(Math.abs((sales-yest)/yest*100),1)} عن أمس)`:""}، وهامش الفترة ${pct(m)}.`; }
    if (intent.topic==="waste") return `الهالك ${pct(data.owner.wastePct,1)} والحد المسموح ${pct(data.wasteLimitBps/100)}.`;
    if (intent.topic==="cakes") { const o=data.cakes.filter(c=>c.status!=="DELIVERED"&&c.status!=="CANCELLED"); return `طلبات تورت مفتوحة ${ar(o.length)}، جاهز منها ${ar(o.filter(c=>c.status==="READY").length)}، وعربونات ملتزمين بيها ${egp(data.owner.depositLiabilityPiasters)} ج.`; }
    if (intent.topic==="shift") return `نقدية الأدراج ${egp(data.owner.drawerCashPiasters)} ج، ورديات مفتوحة ${ar(data.shifts.filter(s=>s.status==="OPEN").length)}.`;
    if (intent.topic==="expiry") { const soon=data.inventory.filter(i=>i.expiresAt&&new Date(i.expiresAt).getTime()<Date.now()+86400000); return soon.length?`قرب يخلص: ${soon.slice(0,4).map(i=>`${i.itemName} (${i.branchName})`).join("، ")}.`:"مفيش حاجة صلاحيتها بتخلص النهاردة."; }
    if (intent.topic==="stock") { const low=data.products.filter(p=>Object.values(p.stockByBranch).some(v=>v<p.minStockQtyMilli)); return low.length?`قرب يخلص: ${low.slice(0,5).map(p=>p.name).join("، ")}.`:"المخزون فوق الحد الأدنى في كل الفروع."; }
  }
  return "اسألني عن: بيعنا كام، الهالك، أحسن فرع، الهدف، الرسايل المستنية، التورت، الدرج، أو اللي قرب يخلص.";
}


/* مخططات v2 (بحث ٢٥): البسيط = هيدر صباح الخير على خلفية بيضاء دافية،
   بطل مارون يمين، ولوح أبيض شمال للقرارات والرسايل — زرار مارون واحد
   في كل قسم، من غير نقط ولا أشرطة فروع ولا روابط مسطرة.
   الكامل = قنوات صفوف + فقاعات + قواعد مرقمة ونموذج رسالة كامل. */
export default function Executive({ data, notify, go, mode, onSwitch }: {
  data: Snapshot; notify:(m:string,e?:boolean)=>void; go:(s:string)=>void;
  mode:"simple"|"full"; onSwitch:(m:"simple"|"full")=>void;
}) {
  const [q,setQ]=useState(""); const [ans,setAns]=useState("");
  const [kind,setKind]=useState("TASK"); const [priority,setPriority]=useState("NORMAL");
  const [title,setTitle]=useState(""); const [body,setBody]=useState("");
  const [branchId,setBranchId]=useState(""); const [assigneeId,setAssigneeId]=useState("");
  const [channel,setChannel]=useState("ALL");
  const { pending: busy, run } = useAction(notify);
  const open = data.messages.filter(m=>m.status!=="DONE");
  const shown = channel==="ALL" ? data.messages : data.messages.filter(m=>m.channel===channel);
  const decisions = useMemo(()=>[
    ...data.transfers.filter(t=>t.status==="PENDING").map(t=>({text:`تحويل ${t.code} مستني اعتمادك`,meta:`${t.fromName} ← ${t.toName}`,screen:"branches",action:"اعتمد"})),
    ...data.transfers.filter(t=>t.status==="RECEIVED_DIFF").map(t=>({text:`تحويل ${t.code} وصل بفرق`,meta:`${t.fromName} ← ${t.toName}`,screen:"branches",action:"راجع"})),
  ],[data]);
  const best = [...data.owner.rows].sort((a,b)=>b.salesPiasters-a.salesPiasters)[0];
  const ask=(text=q)=>setAns(answerQuestion(data,text));
  const speak=()=>{ const SR=(window as never as {webkitSpeechRecognition?:new()=>{lang:string;onresult:(e:{results:{[k:number]:{[k:number]:{transcript:string}}}})=>void;start:()=>void}}).webkitSpeechRecognition;
    if(!SR){notify("المتصفح ده مش بيدعم الكلام — اكتب سؤالك",true);return;}
    const r=new SR(); r.lang="ar-EG"; r.onresult=(e)=>{const text=e.results[0][0].transcript; setQ(text); ask(text);}; r.start(); };
  const send=()=>run(()=>messageCreateAction({kind,priority,title,body,branchId:branchId||undefined,assigneeId:assigneeId||undefined}),()=>{setTitle("");setBody("");});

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
    <div className="h-screen overflow-hidden flex flex-col bg-porcelain text-ink px-10 pt-8 pb-8">
      <header className="shrink-0 flex items-center gap-8 relative pb-7">
        <div>
          <h1 className="text-[44px] font-bold leading-tight">صباح الخير</h1>
          <p className="text-grey text-[18px]">{data.user.name} · الملكة</p>
        </div>
        <span className="absolute left-1/2 -translate-x-1/2 text-[21px] font-semibold text-grey">النهاردة · كل الفروع</span>
        <button onClick={()=>onSwitch("full")}
          className="ms-auto min-h-[56px] px-7 rounded-full bg-panel2 font-bold text-[18px] inline-flex items-center gap-2.5 hover:text-accent">
          <LayoutGrid size={22}/> شوف كل حاجة</button>
      </header>

      <div className="flex-1 min-h-0 grid grid-cols-[58%_42%] gap-6">
        {/* البطل المارون يمين */}
        <section className="bg-brand text-white flex flex-col rounded-[32px] px-12 py-10 min-h-0">
          <div className="shrink-0">
            <div className="text-[21px] text-white/85">مبيعات الفترة</div>
            <div className="text-[104px] font-bold leading-tight mt-4">{egp(data.owner.monthSalesPiasters)} <span className="text-[36px] font-semibold">ج</span></div>
            <div className="grid grid-cols-4 gap-4 mt-9">
              {[[ "قرارات مستنية", ar(decisions.length) ],[ "رسايل مفتوحة", ar(open.length) ],
                [ "الأدراج", `${egp(data.owner.drawerCashPiasters)} ج` ],
                [ "ورديات مفتوحة", ar(data.shifts.filter(s=>s.status==="OPEN").length) ]].map(([l,v])=>(
                <span key={l} className="block rounded-[20px] bg-white/13 px-6 py-5">
                  <span className="block text-[18px] text-white/80">{l}</span>
                  <span className="block text-[36px] font-bold mt-4 leading-none">{v}</span>
                </span>))}
            </div>
          </div>
          <div className="mt-auto shrink-0 pt-10">
            <p role="status" className="text-[40px] font-bold leading-snug">
              {ans || (best
                ? `${best.branchName} الأول: ${egp(best.salesPiasters)} ج، ${pct(best.targetPct)} من الهدف.`
                : "اسألني عن شغلك، وأنا أجاوبك من السيستم.")}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-6 text-[19px] text-white/80">
              <span>اسأل عن:</span>
              {["بيعنا كام؟","أحسن فرع؟","الهالك كام؟","التورت؟","الدرج؟","اللي قرب يخلص؟"].map((s,i)=>(
                <span key={s} className="inline-flex items-center gap-3">
                  {i>0 && <span aria-hidden>·</span>}
                  <button onClick={()=>{setQ(s);ask(s);}} className="min-h-[44px] font-semibold text-white/85 hover:text-white">{s}</button>
                </span>))}
            </div>
            <div className="flex gap-3 mt-6">
              <input value={q} onChange={e=>setQ(e.target.value)} onKeyDown={e=>e.key==="Enter"&&ask()}
                placeholder="اسأل عن أي حاجة…" aria-label="سؤالك للسيستم"
                className="flex-1 h-[78px] rounded-[20px] bg-white text-ink px-7 text-[21px] outline-none placeholder:text-faint"/>
              <button onClick={speak} aria-label="اسأل بصوتك" className="w-[78px] h-[78px] rounded-[20px] bg-white text-brand grid place-items-center shrink-0"><Mic size={33}/></button>
              <button onClick={()=>ask()} className="min-h-[78px] px-9 rounded-[20px] bg-white text-brand font-bold text-[21px] shrink-0">جاوبني</button>
            </div>
          </div>
        </section>

        {/* لوح القرارات والرسايل الأبيض شمال */}
        <section className="flex flex-col min-h-0 rounded-[32px] bg-panel px-9 py-9 overflow-y-auto scroll-thin">
          <h2 className="text-[32px] font-bold shrink-0">مستني قرارك</h2>
          <div className="flex flex-col gap-4 mt-6 shrink-0">
            {decisions.length ? decisions.map((d,i)=>(
              <div key={i} className="flex items-center gap-5 px-7 py-6 rounded-[22px] bg-panel2">
                <div className="flex-1 min-w-0"><b className="text-[24px] block leading-snug">{d.text}</b>
                  <span className="block mt-2.5 text-[17px] text-grey">{d.meta}</span></div>
                <button onClick={()=>{onSwitch("full");go(d.screen);}}
                  className={`min-h-[54px] px-7 rounded-[16px] font-bold text-[18px] shrink-0 ${i===0
                    ? "bg-accent text-onaccent shadow-[0_3px_0_rgb(62_18_32)] hover:bg-accentlight"
                    : "bg-panel hover:text-accent"}`}>{d.action}</button>
              </div>))
            : <p className="text-[19px] text-grey py-4">مفيش حاجة مستنية قرارك.</p>}
          </div>
          <h2 className="text-[32px] font-bold mt-10 shrink-0">رسايل مستنية</h2>
          <div className="flex flex-col gap-4 mt-6 shrink-0">
            {open.length ? open.slice(0,2).map((m,i)=>simpleMsg(m,i===0))
              : <p className="text-[19px] text-grey py-4">مفيش رسايل مفتوحة.</p>}
          </div>
          <button onClick={()=>onSwitch("full")}
            className="mt-auto pt-8 self-start min-h-[52px] px-6 inline-flex items-center gap-2.5 rounded-full bg-panel2 text-[18px] font-bold hover:text-accent shrink-0">
            <MessageSquare size={22}/> كل المراسلات والقواعد <ArrowLeft size={20}/></button>
        </section>
      </div>
    </div>);

  /* ===== ١٣ المراسلات: قنوات + فقاعات + قواعد ونموذج ===== */
  const channels: [string,string,string][] = [
    ["ALL","كل الفروع","إعلانات المالك والمدير"],
    ["BRANCH","الفروع","رسايل الفروع"],
    ["FACTORY","المصنع","الإنتاج والتحويلات"],
    ["MANAGEMENT","الإدارة","المالك والمدير"],
  ];
  const channelName = channels.find(c=>c[0]===channel)?.[1] ?? "كل الفروع";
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
        {m.status!=="DONE" && <button disabled={busy} onClick={()=>run(()=>messageDoneAction(m.id))}
          className={`min-h-[50px] px-7 rounded-full font-bold text-[17px] inline-flex items-center gap-2 ${acked
            ? "bg-white/85 text-brand hover:bg-white"
            : "bg-accent text-onaccent shadow-[0_3px_0_rgb(62_18_32)] hover:bg-accentlight"}`}><CheckCheck size={19}/> خلصت</button>}
        {done && <span className="min-h-[50px] px-6 rounded-full bg-panel font-bold text-[17px] text-success inline-flex items-center gap-2"><CheckCheck size={19}/> اتقفلت</span>}
      </div>
    </article>);};

  return (
    <div className="flex-1 min-h-0 grid grid-cols-[330px_1fr_420px] gap-6">
      {/* القنوات */}
      <aside className="bg-panel rounded-[32px] px-7 py-8 flex flex-col min-h-0">
        <h2 className="text-[30px] font-bold shrink-0">القنوات</h2>
        <div className="flex flex-col gap-4 mt-6 overflow-y-auto scroll-thin pe-1">
          {channels.map(([c,label,sub])=>{
            const active = channel===c; const n = openIn(c);
            return (
            <button key={c} onClick={()=>setChannel(c)} aria-pressed={active}
              className={`text-start px-7 py-6 rounded-[22px] shrink-0 ${active
                ? "bg-brand text-white shadow-[0_3px_0_rgb(62_18_32)]"
                : "bg-panel2 hover:text-accent"}`}>
              <span className="block text-[24px] font-bold leading-snug">{label}</span>
              <span className={`block mt-2.5 text-[17px] ${active?"text-white/75":"text-grey"}`}>
                {n ? `${ar(n)} مفتوحة · ${sub}` : `مفيش مفتوح · ${sub}`}</span>
            </button>);})}
        </div>
        <button onClick={()=>onSwitch("simple")}
          className="mt-auto pt-6 self-start min-h-[52px] px-6 rounded-full bg-panel2 font-bold text-[18px] inline-flex items-center gap-2.5 hover:text-accent shrink-0">
          <Crown size={21}/> ارجع للبسيط</button>
      </aside>

      {/* الفقاعات */}
      <section className="bg-porcelain rounded-[32px] px-9 py-8 flex flex-col min-h-0">
        <div className="flex items-baseline justify-between gap-4 shrink-0">
          <h2 className="text-[32px] font-bold">{channelName}</h2>
          <span className="text-[17px] text-grey">{ar(shown.length)} رسالة · {ar(openIn(channel))} مفتوحة</span>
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
          {([["نوع الرسالة",kind,setKind,Object.entries(KIND)],
            ["الأولوية",priority,setPriority,[["NORMAL","عادية"],["URGENT","عاجلة"]]],
            ["الفرع",branchId,setBranchId,[["","من غير فرع"],...data.branches.map(b=>[b.id,b.name])]],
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
