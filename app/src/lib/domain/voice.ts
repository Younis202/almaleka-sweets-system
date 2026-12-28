/** محرك صوت الملكة — قواعد مقيدة بمفردات الحلويات والمصنع، أرقام مصري،
 *  قراءة راجعة قبل أي تنفيذ، وفلوس لا تتم بالصوت وحده أبدًا. */
export type VoiceIntent =
  | { kind:"navigate"; screen:string; readback:string }
  | { kind:"pos-add"; productQuery:string; qtyMilli:number; readback:string }
  | { kind:"query"; topic:"sales"|"waste"|"stock"|"cakes"|"shift"|"margin"|"expiry"; productQuery?:string; readback:string }
  | { kind:"production"; productQuery:string; batches:number; readback:string; needsPin:true }
  | { kind:"transfer-approve"; readback:string; needsPin:true }
  | { kind:"cake-advance"; readback:string; needsPin:true }
  | { kind:"unknown"; readback:string };

const norm=(s:string)=>s.toLowerCase().replace(/[٠-٩]/g,d=>String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
 .replace(/[ً-ٰٟ]/g,"").replace(/[إأآ]/g,"ا").replace(/ة/g,"ه").replace(/ى/g,"ي").replace(/\s+/g," ").trim();
const NUM:Record<string,number>={واحد:1,واحده:1,اتنين:2,اثنين:2,تلاته:3,ثلاثه:3,اربعه:4,خمسه:5,سته:6,سبعه:7,تمانيه:8,ثمانيه:8,تسعه:9,عشره:10,حداشر:11,اتناشر:12,تلاتاشر:13,اربعتاشر:14,خمستاشر:15,ستاشر:16,سبعتاشر:17,تمنتاشر:18,تسعتاشر:19,عشرين:20,تلاتين:30,اربعين:40,خمسين:50,ستين:60,سبعين:70,تمانين:80,تسعين:90,ميه:100,مائه:100,ميتين:200,الف:1000};
export function parseMasriNumber(text:string):number|null{
 const t=norm(text); const digit=t.match(/\d+(?:[.,]\d+)?/); if(digit) return Number(digit[0].replace(",","."));
 let total=0,found=false;
 for(const raw of t.split(" ")){ const w=raw.startsWith("و")&&NUM[raw.slice(1)]!=null?raw.slice(1):raw; if(NUM[w]!=null){total+=NUM[w];found=true;} if(w==="ونص"||w==="نص"){total+=.5;found=true;} if(w==="وربع"||w==="ربع"){total+=.25;found=true;} }
 return found?total:null;
}
const SCREENS:[string,string[]][]=[["pos",["كاشير","بيع","فاتوره"]],["production",["انتاج","وصفات","مصنع"]],["branches",["فروع","تحويلات"]],["cakes",["تورت","طلبات"]],["inventory",["مخزون","صلاحيه"]],["shifts",["ورديات","قفل","تقغيل","تقفيل"]],["owner",["تقارير","مالك"]],["accounting",["محاسبه","اجهزه"]],["settings",["اعدادات","مستخدمين"]],["today",["حاله اليوم","الرئيسيه"]]];
export function parseVoice(raw:string):VoiceIntent{
 const t=norm(raw);
 if(/اعتمد.*تحويل|وافق.*تحويل/.test(t)) return {kind:"transfer-approve",needsPin:true,readback:"اعتماد أحدث تحويل مستني؟ أكد بالرقم السري."};
 if(/(جهز|خلص|سلم).*تورته|تقدم.*طلب/.test(t)) return {kind:"cake-advance",needsPin:true,readback:"تقديم أحدث طلب تورتة للخطوة اللي بعدها؟ أكد بالرقم السري."};
 if(/انتج|شغل|اعمل تشغيله|تشغيله/.test(t)){
   const batches=parseMasriNumber(t)??1;
   const product=t.replace(/.*?(?:انتج|شغل|تشغيله)\s*/,"").replace(/\d+.*$/,"").trim()||"الوصفة المختارة";
   return {kind:"production",productQuery:product,batches:Math.max(1,Math.round(batches)),needsPin:true,readback:`تسجيل ${batches} تشغيلة ${product}؟ أكد بالرقم السري.`};
 }
 if(/بيعنا|بعنا|مبيعات|كسبنا|هامش|مبيعاتنا/.test(t)) return {kind:"query",topic:/هامش|كسبنا/.test(t)?"margin":"sales",readback:"مبيعات وهامش النهاردة"};
 if(/هالك|هدر/.test(t)) return {kind:"query",topic:"waste",readback:"الهالك النهاردة"};
 if(/صلاحي|هيخلص|قرب يخلص|منتهي/.test(t)) return {kind:"query",topic:"expiry",readback:"اللي قربت صلاحيته تخلص"};
 if(/باقي|مخزون|عندنا كام/.test(t)){const q=t.replace(/باقي|مخزون|عندنا كام|كام|في|الفرع/g,"").trim();return{kind:"query",topic:"stock",productQuery:q||undefined,readback:q?`باقي ${q}`:"حالة المخزون"};}
 if(/تورت.*النهارده|طلبات.*النهارده|تسليم/.test(t)) return {kind:"query",topic:"cakes",readback:"طلبات التورت والتسليمات"};
 if(/ورديه|درج|قفلنا|النقديه/.test(t)) return {kind:"query",topic:"shift",readback:"حالة الوردية والدرج"};
 if(/ضيف|حط|زود|بيع/.test(t)){
   const n=parseMasriNumber(t)??1;
   const qty=/نص كيلو/.test(t)?500:/ربع كيلو/.test(t)?250:/جرام/.test(t)?Math.round(n):Math.round(n*1000);
   const product=t.replace(/ضيف|حط|زود|بيع|كيلو|كجم|جرام|نص|ربع|علبه|قطعه|قطع|علب/g,"").replace(/\d+(?:[.,]\d+)?/g,"").replace(/\s+/g," ").trim();
   if(product) return {kind:"pos-add",productQuery:product,qtyMilli:qty,readback:`إضافة ${String(qty/1000).replace(/[0-9]/g,d=>"٠١٢٣٤٥٦٧٨٩"[Number(d)]).replace(".", "٫")} ${/كيلو/.test(t)?"كيلو":""} ${product} للفاتورة؟`};
 }
 for(const [screen,words] of SCREENS) if(words.some(w=>t.includes(norm(w)))&&/افتح|روح|وديني|شاشه/.test(t))
   return {kind:"navigate",screen,readback:`فتح ${words[0]}`};
 return {kind:"unknown",readback:"مش فاهم الأمر. جرّب: ضيف نص كيلو كنافة، أو باقي البسبوسة كام، أو بيعنا كام النهاردة."};
}
export const VOICE_EXAMPLES=[
 "ضيف نص كيلو كنافة بالفسدق وعلبه بسبوسة",
 "باقي الكنافة كام في الفرع؟",
 "بيعنا كام النهاردة والهامش كام؟",
 "إيه اللي قربت صلاحيته تخلص؟",
 "انتج تلات تشغيلات بسبوسة",
 "اعتمد التحويل اللي مستني",
 "طلبات التورت اللي تسليمها النهاردة إيه؟",
 "الدرج والوردية واقفين فين؟",
];
/** وضع زبون واقف: لا هامش ولا تكلفة تتقال بصوت. */
export const customerSafe=(topic:string)=>topic!=="margin"&&topic!=="waste";
