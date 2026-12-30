import { chromium } from "playwright";
import fs from "node:fs";
const phase = process.argv[2] || "before";
const out = `qa-out/cashier-eye`;
fs.mkdirSync(out, { recursive: true });
const base = (process.env.BASE ?? "http://localhost:3123") + "";
const b = await chromium.launch();
const report = { phase, errors: [], screens: [], actions: [] };
const arD = {"0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩"};
async function login(p, locale="ar", code="matafi1", pin="4444") {
  await p.goto(`${base}/login`, { waitUntil: "networkidle" });
  await p.evaluate((l)=>{localStorage.setItem("almaleka-locale",l);sessionStorage.clear();}, locale);
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill(code);
  for (const d of pin) await p.getByRole("button",{name: locale==="ar"?arD[d]:d, exact:true}).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({hasText:/دخول|Sign in|Log in|Login/}).first().click();
  await p.waitForSelector("nav button[aria-label]",{timeout:45000}).catch(()=>{});
  await p.waitForTimeout(900);
}
// تسريب للكاشير: هامش/تكلفة/قيمة مخزون/محاسبة/اعتماد — الدرج والمبيعات فرعه مسموحين بره وضع الزبون
const LEAK = /هامش|تكلفة الوحدة|قيمة المخزون|المحاسبة|اعتمد التحويل|margin|unit cost|stock value|accounting|approve transfer/i;
async function metrics(p, name) {
  const m = await p.evaluate(() => {
    const vis=(e)=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);
      return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none";};
    let smallText=0,smallTouch=0,clipped=0,noName=0; const ex=[];
    for(const e of document.querySelectorAll("body *")){
      if(!vis(e)) continue;
      const r=e.getBoundingClientRect(), s=getComputedStyle(e);
      const own=[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim());
      if(own&&parseFloat(s.fontSize)<16){smallText++;ex.push("txt:"+e.textContent.trim().slice(0,30)+":"+s.fontSize);}
      if(e.matches("button,input,select,textarea,a[href]")&&(r.height<44||r.width<24)){smallTouch++;ex.push("touch:"+((e.innerText||e.getAttribute("aria-label")||"").trim().slice(0,30))+":"+Math.round(r.width)+"x"+Math.round(r.height));}
      if(e.matches("button,a[href]")&&!(e.innerText||"").trim()&&!e.getAttribute("aria-label")&&!e.getAttribute("title"))noName++;
      if(r.right>innerWidth+1||r.left<-1){clipped++;ex.push("clip:"+e.textContent.trim().slice(0,30)+":"+Math.round(r.left)+"-"+Math.round(r.right));}
    }
    const words=(document.body.innerText||"").split(/\s+/).filter(Boolean).length;
    return {overflowX:document.documentElement.scrollWidth-innerWidth,smallText,smallTouch,clipped,noName,words,
      demo:/بيانات تجريبية|demo data/i.test(document.body.innerText),ex:[...new Set(ex)].slice(0,10)};
  });
  const txt = await p.locator("body").innerText();
  const leak = LEAK.test(txt) ? txt.split("\n").filter(l=>LEAK.test(l)).slice(0,4) : [];
  report.screens.push({name,...m,leak});
  console.log(name,JSON.stringify({...m,leak}));
  return txt;
}
const shot=(p,n)=>p.screenshot({path:`${out}/${phase}-${n}.png`});

async function tour(locale,w,h,tag,all=true){
  const ctx=await b.newContext({viewport:{width:w,height:h}});
  const p=await ctx.newPage();
  p.on("pageerror",e=>report.errors.push(tag+": "+e.message));
  p.on("console",msg=>{if(msg.type()==="error")report.errors.push(tag+" console: "+msg.text().slice(0,160));});
  await login(p,locale);
  const landing = await metrics(p,`${tag}-landing`); await shot(p,`${tag}-landing`);
  report.actions.push(`${tag} landing :: `+landing.replace(/\n+/g," | ").slice(0,900));
  const nav=p.locator("nav button[aria-label]");
  const labels=await nav.evaluateAll(els=>els.map(e=>e.getAttribute("aria-label")));
  report.actions.push(`${tag} nav=`+labels.join(","));
  if(all) for(let i=0;i<labels.length;i++){
    if(["تبديل الثيم","خروج","English","العربية"].includes(labels[i])||/theme|sign out|log ?out/i.test(labels[i])) continue;
    await nav.nth(i).click(); await p.waitForTimeout(700);
    const t=await metrics(p,`${tag}-${labels[i]}`); await shot(p,`${tag}-${i}-${labels[i]}`);
    report.actions.push(`${tag} screen ${labels[i]} :: `+t.replace(/\n+/g," | ").slice(0,650));
  }
  return {ctx,p};
}

async function voiceAsk(p, locale, cmds, tag){
  const speakName = locale==="ar" ? "اتكلم" : "Speak";
  const inputLabel = locale==="ar" ? "اكتب الأمر" : "Type the command";
  if(!(await p.locator(`input[aria-label='${inputLabel}']`).count())){
    await p.getByRole("button",{name:speakName,exact:true}).first().click(); await p.waitForTimeout(600);
  }
  const vin=p.locator(`input[aria-label='${inputLabel}']`);
  for(const q of cmds){
    if(!(await p.locator(`input[aria-label='${inputLabel}']`).count())){
      await p.getByRole("button",{name:speakName,exact:true}).first().click(); await p.waitForTimeout(500);
    }
    await vin.fill(q); await vin.press("Enter"); await p.waitForTimeout(650);
    const dlg=await p.locator("[role='dialog']").first().innerText().catch(async()=>"(closed) "+(await p.locator("body").innerText()).slice(0,200));
    // الإجابة بس: آخر سطور اللوح من غير الأمثلة
    const lines=dlg.split("\n").filter(Boolean);
    report.actions.push(`${tag} voice ${q} -> ${lines.slice(3,12).join(" | ").slice(0,640)}`);
    console.log(`${tag} voice ${q} -> ${lines.slice(3,11).join(" | ").slice(0,520)}`);
    const cancel=p.getByRole("button",{name:/^إلغاء$|^Cancel$/}).first();
    if(await cancel.count() && await cancel.isVisible().catch(()=>false)){ await cancel.click({timeout:3000}).catch(async()=>{await cancel.evaluate(e=>e.click());}); await p.waitForTimeout(300); }
  }
}

// AR desktop: شاشات + صوت (زبون واقف افتراضي، بعدين مقفول)
{
  const {ctx,p}=await tour("ar",1920,1080,"ar-1920");
  await p.getByRole("button",{name:"اتكلم",exact:true}).first().click(); await p.waitForTimeout(700);
  await metrics(p,"ar-voice-1920"); await shot(p,"ar-voice-1920");
  report.actions.push("voice-panel="+(await p.locator("[role='dialog']").first().innerText()).replace(/\n+/g," | ").slice(0,900));
  // وضع زبون واقف شغال افتراضيًا — أمثلة اللوح نفسها وأسئلة الزبون
  await voiceAsk(p,"ar",[
    "ضيف نص كيلو كنافة وعلبة مشكل",
    "باقي البسبوسة كام في الفرع؟",
    "طلبات التورت اللي تسليمها النهاردة إيه؟",
    "إيه اللي قربت صلاحيته تخلص؟",
    "بكرة فرعنا ناقصه إيه؟",
    "الرسايل المفتوحة إيه؟",
    "بكام كيلو البسبوسة؟",
    "بكام علبة المشكل؟",
    "عندنا كنافة؟",
    "ضيف نص كيلو كنافة وربع كيلو بسبوسة وتلات قطع جاتوه شوكولاتة",
    "ضيف علبة كنافة",
    "ضيف كيلو جاتوه شوكولاتة",
    "ضيف اتنين بسبوسة",
    "بيعنا كام النهاردة؟",
    "الهامش كام؟",
    "الدرج فيه كام؟",
    "كلمني عن النهاردة",
    "إيه اللي مستني تصرفي؟",
    "هدف فرعنا وصلنا لفين؟",
    "بيعنا امبارح كام؟",
    "الهالك كام النهاردة؟",
    "ورديتي مفتوحة؟",
    "التحويلات المستنية فين؟",
    "الفروع ناقصها إيه؟",
    "فرعنا ناقصه إيه؟",
    "المعلقات إيه؟",
    "علّق الفاتورة",
    "حد الخصم بتاعي كام؟",
    "أقدر أخصم كام؟",
    "المرتجعات النهاردة كام؟",
    "اطلب خمسة كيلو بسبوسة من المصنع",
    "اطلب تحويل بسبوسة",
    "حوّل خمسة كيلو بسبوسة لفرع ميدان المطافي",
    "سجّل هالك نص كيلو كنافة عشان صلاحيتها خلصت",
    "سلم تورتة أم يوسف",
    "جهز تورتة أم يوسف",
    "استلمت التحويل",
    "أكد استلام التحويل",
    "مصروف درج خمسين جنيه",
    "اقفل الوردية",
    "ابعت رسالة للمصنع إن البسبوسة خلصت",
    "انتج تشغيلة بسبوسة",
    "اعتمد التحويل اللي مستني",
    "افتح المخزون",
    "افتح الإعدادات",
    "مساعدة",
    "حاجة مش مفهومة خالص يا عم",
  ],"ar-customer");
  await shot(p,"ar-voice-ask-customer");
  // اقفل وضع الزبون وكرر الداخلية
  const sw=p.getByRole("switch",{name:/زبون واقف/}).first();
  if(await sw.count()){ await sw.click(); await p.waitForTimeout(400); }
  report.actions.push("customer-off switch clicked");
  await voiceAsk(p,"ar",[
    "بيعنا كام النهاردة؟",
    "كلمني عن النهاردة",
    "إيه اللي مستني تصرفي؟",
    "إيه اللي مستني قراري؟",
    "هدف فرعنا وصلنا لفين؟",
    "بيعنا امبارح كام؟",
    "الهالك كام النهاردة؟",
    "ورديتي مفتوحة؟",
    "الدرج واقف فين؟",
    "التحويلات المستنية فين؟",
    "بكرة فرعنا ناقصه إيه؟",
    "طلبات التورت إيه؟",
    "بيعنا كام والهالك كام؟",
    "باقي الكنافة كام وباقي البسبوسة كام؟",
    "الهامش كام؟",
    "زود واحد كمان",
    "تراجع",
    "قول تاني",
  ],"ar-internal");
  await shot(p,"ar-voice-ask-internal");
  await p.keyboard.press("Escape"); await p.waitForTimeout(300);
  await ctx.close();
}
// AR tablet + phone
for(const [w,h] of [[1024,768],[768,1024],[390,844]]){
  const {ctx,p}=await tour("ar",w,h,`ar-${w}`);
  await p.getByRole("button",{name:"اتكلم",exact:true}).first().click(); await p.waitForTimeout(700);
  await metrics(p,`ar-voice-${w}`); await shot(p,`ar-voice-${w}`);
  await p.keyboard.press("Escape");
  await ctx.close();
}
// EN desktop + phone + voice
{
  const {ctx,p}=await tour("en",1920,1080,"en-1920");
  await p.getByRole("button",{name:"Speak",exact:true}).first().click(); await p.waitForTimeout(700);
  await metrics(p,"en-voice-1920"); await shot(p,"en-voice-1920");
  report.actions.push("en-voice-panel="+(await p.locator("[role='dialog']").first().innerText()).replace(/\n+/g," | ").slice(0,900));
  await voiceAsk(p,"en",[
    "add half a kilo kunafa and a mixed box",
    "how much basbousa is left?",
    "which cakes are due today?",
    "what is expiring soon?",
    "what will my branch need tomorrow?",
    "what messages are open?",
    "how much is a kilo of basbousa?",
    "add half a kilo kunafa and a quarter kilo basbousa and three pieces of gateau",
    "how much did we sell today?",
    "what is the margin?",
    "give me today's briefing",
    "what needs my decision?",
    "how close are we to target?",
    "how much did we sell yesterday?",
    "what is the waste today?",
    "is my shift open?",
    "what transfers are pending?",
    "what held invoices do I have?",
    "request five kilos of basbousa from the factory",
    "deliver the ready cake",
    "record waste half a kilo kunafa",
    "produce a batch of basbousa",
    "approve the pending transfer",
    "open inventory",
    "help",
    "something totally unclear please",
  ],"en-customer");
  const sw=p.getByRole("switch",{name:/Customer present/}).first();
  if(await sw.count()){ await sw.click(); await p.waitForTimeout(400); }
  await voiceAsk(p,"en",[
    "how much did we sell today?",
    "give me today's briefing",
    "what needs my decision?",
    "how close are we to target?",
    "how much did we sell yesterday?",
    "what is the waste today?",
    "is my shift open?",
    "what transfers are pending?",
    "which cakes are due today?",
  ],"en-internal");
  await shot(p,"en-voice-ask");
  await ctx.close();
}
{
  const {ctx,p}=await tour("en",390,844,"en-390");
  await p.getByRole("button",{name:"Speak",exact:true}).first().click(); await p.waitForTimeout(700);
  await metrics(p,"en-voice-390"); await shot(p,"en-voice-390");
  await ctx.close();
}
fs.writeFileSync(`${out}/report-${phase}.json`,JSON.stringify(report,null,2));
console.log("\nERRORS",JSON.stringify(report.errors.slice(0,15)));
await b.close();
