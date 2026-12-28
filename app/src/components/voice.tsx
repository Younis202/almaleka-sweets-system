"use client";
/** صوت الملكة — فوق شمال، اضغط واتكلم مصري. قراءة راجعة، تأكيد شاشة،
 *  ورقم سري لأي فلوس/اعتماد. وضع زبون واقف يمنع الهامش والتكلفة صوتًا. */
import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, X, Check } from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, pct, qtyLabel } from "@/lib/format";
import { parseVoice, VOICE_EXAMPLES, customerSafe, type VoiceIntent } from "@/lib/domain/voice";
import { verifyPinAction, productionAction, transferApproveAction, cakeAdvanceAction } from "@/app/actions";

type SR = { lang:string; interimResults:boolean; continuous:boolean; onresult:((e:{results:ArrayLike<ArrayLike<{transcript:string}>>})=>void)|null; onerror:(()=>void)|null; onend:(()=>void)|null; start():void; stop():void };
const speak=(text:string)=>{ try{ const u=new SpeechSynthesisUtterance(text); u.lang="ar-EG"; u.rate=1.02; speechSynthesis.cancel(); speechSynthesis.speak(u);}catch{} };

export default function VoiceControl({data,dark,go,posAdd,notify,refresh}:{
 data:Snapshot; dark:boolean; go:(s:string)=>void;
 posAdd:(productId:string,qtyMilli:number)=>void; notify:(m:string,e?:boolean)=>void; refresh:()=>void;
}){
 const [open,setOpen]=useState(false); const [listening,setListening]=useState(false);
 const [text,setText]=useState(""); const [intent,setIntent]=useState<VoiceIntent|null>(null);
 const [answer,setAnswer]=useState(""); const [pin,setPin]=useState(""); const [customer,setCustomer]=useState(true);
 const [supported,setSupported]=useState(false); const recRef=useRef<SR|null>(null);
 useEffect(()=>{ const w=window as unknown as {SpeechRecognition?:new()=>SR;webkitSpeechRecognition?:new()=>SR};
   setSupported(Boolean(w.SpeechRecognition||w.webkitSpeechRecognition)); },[]);
 const findProduct=(q:string)=>data.products.find(p=>p.name.includes(q)||q.split(" ").some(w=>w.length>2&&p.name.includes(w)));
 const answerQuery=(topic:string,q?:string)=>{
   const sales=data.branchDay.reduce((a,b)=>a+b.salesPiasters,0);
   const inv=data.branchDay.reduce((a,b)=>a+b.invoices,0);
   switch(topic){
    case "sales": return `بيعنا النهاردة ${egp(sales)} جنيه في ${ar(inv)} فاتورة.`;
    case "margin": return customer&&!customerSafe(topic)?"الهامش مش بيتقال والزبون واقف. اقفل وضع زبون واقف الأول.":
      `هامش الشهر ${pct(data.owner.monthSalesPiasters?((data.owner.monthSalesPiasters-data.owner.monthCostPiasters)/data.owner.monthSalesPiasters)*100:0,1)}، مبيعات ${egp(data.owner.monthSalesPiasters)} جنيه.`;
    case "waste": return customer?"الهالك مش بيتقال والزبون واقف.":`الهالك ${pct(data.owner.wastePct,1)} وحدّه ${pct(data.wasteLimitBps/100)}.`;
    case "expiry": { const soon=data.inventory.filter(i=>i.expiresAt&&new Date(i.expiresAt).getTime()<Date.now()+86400_000&&!i.isIngredient);
      return soon.length?`قرب يخلص: ${soon.slice(0,3).map(i=>`${i.itemName} في ${i.branchName}`).join("، ")}.`:"مفيش حاجة قربت صلاحيتها تخلص النهاردة."; }
    case "stock": { const p=q?findProduct(q):undefined;
      if(p){const total=Object.values(p.stockByBranch).reduce((a,b)=>a+b,0);return `باقي ${p.name} ${qtyLabel(total,p.sellBy)} في كل الفروع.`;}
      const low=data.products.filter(p=>Object.values(p.stockByBranch).reduce((a,b)=>a+b,0)<p.minStockQtyMilli);
      return low.length?`قرب يخلص: ${low.slice(0,3).map(p=>p.name).join("، ")}.`:"المخزون فوق الحد الأدنى."; }
    case "cakes": { const openC=data.cakes.filter(c=>c.status!=="DELIVERED"&&c.status!=="CANCELLED");
      return `${ar(openC.length)} طلب تورتة مفتوح، عربونات ${egp(data.owner.depositLiabilityPiasters)} جنيه التزام، وباقي ${egp(data.owner.balanceDuePiasters)} عند الاستلام.`; }
    case "shift": { const openS=data.shifts.filter(s=>s.status==="OPEN");
      return `${ar(openS.length)} وردية مفتوحة، نقدية أدراج النهاردة ${egp(data.branchDay.reduce((a,b)=>a+b.cashPiasters,0))} جنيه. العدّ الأعمى في شاشة الورديات.`; }
    default: return "";
   }
 };
 const handle=(raw:string)=>{
   const v=parseVoice(raw); setIntent(v); setAnswer(""); setPin("");
   if(v.kind==="query"){ const a=answerQuery(v.topic,v.productQuery); setAnswer(a); if(!(customer&&!customerSafe(v.topic))) speak(a); }
   else if(v.kind==="unknown"){ setAnswer(v.readback); }
   else speak(v.readback);
 };
 const listen=()=>{
   const w=window as unknown as {SpeechRecognition?:new()=>SR;webkitSpeechRecognition?:new()=>SR};
   const Ctor=w.SpeechRecognition||w.webkitSpeechRecognition; if(!Ctor) return;
   const rec=new Ctor(); rec.lang="ar-EG"; rec.interimResults=true; rec.continuous=false;
   rec.onresult=(e)=>{ const t=e.results[e.results.length-1][0].transcript; setText(t); handle(t); };
   rec.onerror=()=>setListening(false); rec.onend=()=>setListening(false);
   recRef.current=rec; setListening(true); rec.start();
 };
 const confirm=async()=>{
   if(!intent) return;
   let stepUpToken:string|undefined;
   if("needsPin" in intent&&intent.needsPin){
     const action=intent.kind==="production"?"production":intent.kind==="transfer-approve"?"transfer-approve":"cake-advance";
     const ok=await verifyPinAction(pin,action); if(!ok.ok){notify(ok.error,true);return;}
     stepUpToken=ok.token;
   }
   try{
    if(intent.kind==="navigate"){go(intent.screen);notify(intent.readback);}
    else if(intent.kind==="pos-add"){const p=findProduct(intent.productQuery);
      if(!p){notify(`مش لاقي صنف اسمه ${intent.productQuery}`,true);return;}
      go("pos"); posAdd(p.id,intent.qtyMilli); notify(`اتضافت ${p.name} للفاتورة — البيع بيتم من الشاشة`);}
    else if(intent.kind==="production"){const r=data.recipes.find(x=>x.productName.includes(intent.productQuery)||intent.productQuery.split(" ").some(w=>w.length>2&&x.productName.includes(w)));
      if(!r){notify("مش لاقي الوصفة دي",true);return;}
      const factory=data.branches.find(b=>b.kind==="FACTORY")??data.branches[0];
      const res=await productionAction({recipeId:r.id,branchId:factory.id,batchCount:intent.batches,actualQtyMilli:r.yieldQtyMilli*intent.batches,stepUpToken});
      if(!res.ok){notify(res.error,true);return;} notify(res.message??"اتسجل الإنتاج"); refresh();}
    else if(intent.kind==="transfer-approve"){const t=data.transfers.find(x=>x.status==="PENDING");
      if(!t){notify("مفيش تحويل مستني اعتماد",true);return;}
      const res=await transferApproveAction(t.id,stepUpToken); if(!res.ok){notify(res.error,true);return;} notify("اتعتمد التحويل"); refresh();}
    else if(intent.kind==="cake-advance"){const c=data.cakes.find(x=>x.status==="NEW"||x.status==="PREP");
      if(!c){notify("مفيش طلب تورتة يتقدم",true);return;}
      const res=await cakeAdvanceAction(c.id,stepUpToken); if(!res.ok){notify(res.error,true);return;} notify(`طلب ${c.customerName} اتقدم`); refresh();}
    setIntent(null); setText("");
   }catch(e){notify(e instanceof Error?e.message:"حصل خطأ",true);}
 };
 const toggle=()=>{ const next=!open; setOpen(next); if(next&&supported&&!listening) setTimeout(listen,60); };
 const status=listening?"الصوت بيسمعك…":intent&&intent.kind!=="query"&&intent.kind!=="unknown"?"أكد ولا إلغاء؟":answer?"":"دوس واتكلم";
 const actionable = intent && intent.kind!=="query" && intent.kind!=="unknown";
 const categories: [string,string][] = [
   ["كاشير", VOICE_EXAMPLES[0]],
   ["إنتاج", VOICE_EXAMPLES[4]],
   ["تحويلات وتورت", VOICE_EXAMPLES[5]],
   ["أسئلة", VOICE_EXAMPLES[2]],
   ["تنقل ومخزون", VOICE_EXAMPLES[3]],
 ];
 /* ١٦ الصوت: لوح كبير من فوق الشمال — اسمع / أكد برقم سري / بيعمل إيه */
 return <div className="relative">
  <button onClick={toggle} aria-label="اتكلم" title="اتكلم" aria-expanded={open}
    className="flex items-center gap-3 h-[58px] px-7 rounded-[16px] text-[19px] font-bold shadow-[0_3px_0_rgb(62_18_32)] bg-accent text-onaccent hover:bg-accentlight">
    <Mic size={21}/> اتكلم
  </button>
  {open&&<div role="dialog" aria-label="الصوت"
    className="absolute left-0 top-[72px] z-30 w-[1500px] max-w-[calc(100vw-130px)] max-h-[calc(100vh-120px)] overflow-y-auto scroll-thin bg-porcelain text-ink rounded-[32px] shadow-[0_24px_64px_rgb(60_30_40/.28)] p-6">
   <div className="flex items-center px-3 pb-5">
    <span className="text-[24px] font-bold">الصوت — في كل صفحة، فوق على الشمال</span>
    <button aria-label="اقفل" onClick={()=>{setOpen(false);recRef.current?.stop();}}
      className="ms-auto w-12 h-12 grid place-items-center rounded-[14px] bg-panel2 text-grey hover:text-ink"><X size={24}/></button>
   </div>
   <div className="grid grid-cols-[1fr_1.05fr_0.95fr] gap-6 items-stretch">
    {/* اسمع */}
    <section className="bg-panel rounded-[28px] px-9 py-9 flex flex-col items-center text-center">
     <p className="text-[19px] font-semibold text-grey min-h-[28px]">
       {supported?status:"المتصفح ده ما فيهوش تعرف صوت — اكتب الأمر"}</p>
     <button onClick={listening?()=>recRef.current?.stop():listen} disabled={!supported} aria-label="اضغط واتكلم"
       className={`mt-7 w-[150px] h-[150px] rounded-full shadow-[0_4px_0_rgb(62_18_32)] grid place-items-center text-onaccent disabled:opacity-40 bg-accent ${listening?"ring-8 ring-pinksoft animate-pulse":""}`}>
       {listening?<MicOff size={56}/>:<Mic size={56}/>}</button>
     {(text||answer||(intent&&intent.kind!=="query"))&&
       <p className="mt-8 text-[32px] leading-snug font-bold">{answer||intent?.readback||`«${text}»`}</p>}
     <div className="mt-auto pt-9 w-full">
       <div className="flex items-center gap-3">
         <input value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>e.key==="Enter"&&handle(text)}
           placeholder="أو اكتب الأمر…" aria-label="اكتب الأمر"
           className="flex-1 min-w-0 h-[64px] px-6 rounded-[18px] bg-panel2 outline-none text-[19px] font-medium placeholder:text-faint"/>
         <button onClick={()=>handle(text)} className="min-h-[64px] px-7 rounded-[18px] bg-accent text-onaccent text-[18px] font-bold shrink-0 shadow-[0_3px_0_rgb(62_18_32)]">نفذ</button>
       </div>
       <p className="text-grey text-[17px]">الصوت فوق على الشمال في كل صفحة، وبيتنفذ من مكانك.</p>
     </div>
    </section>

    {/* تأكيد قبل التنفيذ — غامق برقم سري */}
    <section className="bg-[#24181d] text-[#fff7f3] rounded-[28px] px-9 py-9 flex flex-col">
     <span className="self-start px-5 py-2 rounded-full bg-white/12 text-[17px] font-semibold">تأكيد قبل التنفيذ</span>
     {actionable ? <>
       <p className="mt-8 text-[38px] font-bold leading-snug">{intent.readback}</p>
       {"needsPin" in intent&&intent.needsPin
         ? <p className="text-[20px] text-[#c9afa6]">أكد برقمك السري؟ الرقم لمرة واحدة وللعملية دي بس.</p>
         : <p className="text-[20px] text-[#c9afa6]">أكد على الشاشة قبل ما يتنفذ.</p>}
       {"needsPin" in intent&&intent.needsPin&&
         <input value={pin} onChange={e=>setPin(e.target.value)} inputMode="numeric" type="password" autoFocus
           placeholder="••••" aria-label="الرقم السري"
           className="mt-7 h-[76px] w-full px-6 rounded-[18px] bg-[#f3eae4] text-ink outline-none text-[26px] font-bold text-center tracking-[.4em] placeholder:text-faint"/>}
       <div className="flex gap-3 mt-6">
         <button onClick={confirm}
           className="flex-1 min-h-[68px] rounded-[18px] bg-white text-brand font-bold text-[21px] inline-flex items-center justify-center gap-2.5"><Check size={24}/> أكّد</button>
         <button onClick={()=>setIntent(null)}
           className="flex-1 min-h-[68px] rounded-[18px] bg-[#f3eae4] text-ink font-bold text-[21px]">إلغاء</button>
       </div>
     </> : <>
       <p className="mt-8 text-[30px] font-bold leading-[1.5]">
         {answer ? "جاوبتك من السيستم." : "قول أمرك، وهقراه عليك قبل أي تنفيذ."}</p>
       <p className="text-[20px] text-[#c9afa6]">أي فلوس أو اعتماد بيحتاج رقمك السري لمرة واحدة.</p>
     </>}
     <p className="mt-auto pt-9 text-[18px] text-[#c9afa6]">مفيش بيع ولا تنفيذ بصوت لوحده — تأكيد على الشاشة دايمًا.</p>
    </section>

    {/* بيعمل إيه بالصوت + زبون واقف */}
    <section className="bg-panel rounded-[28px] px-8 py-9 flex flex-col">
     <h2 className="text-[28px] font-bold">بيعمل إيه بالصوت؟</h2>
     <div className="flex flex-col gap-3.5 mt-6">
       {categories.map(([label,ex])=>(
         <button key={label} onClick={()=>{setText(ex);handle(ex);}}
           className="text-start rounded-[20px] bg-panel2 px-6 py-5 hover:text-accent">
           <span className="block text-[21px] font-bold leading-snug">{label}</span>
           <span className="block mt-2 text-[17px] text-grey">«{ex}»</span>
         </button>))}
       {VOICE_EXAMPLES.filter(ex=>!categories.some(c=>c[1]===ex)).map(ex=>(
         <button key={ex} onClick={()=>{setText(ex);handle(ex);}}
           className="text-start rounded-[20px] bg-panel2 px-6 py-5 text-[19px] font-semibold hover:text-accent">«{ex}»</button>))}
     </div>
     <div className="mt-auto pt-6">
       <div className="rounded-[20px] bg-brand text-white px-6 py-6 flex items-center gap-5">
         <div className="flex-1 min-w-0">
           <b className="text-[22px] block leading-snug">وضع زبون واقف</b>
           <span className="block mt-2 text-[17px] text-white/80">الهامش والتكلفة ما يتقالوش بصوت.</span>
         </div>
         <button role="switch" aria-checked={customer} onClick={()=>setCustomer(v=>!v)}
           className="min-h-[54px] px-6 rounded-[14px] bg-white text-brand font-bold text-[18px] shrink-0">
           {customer?"شغّال":"مقفول"}</button>
       </div>
     </div>
    </section>
   </div>
  </div>}
 </div>;
}
