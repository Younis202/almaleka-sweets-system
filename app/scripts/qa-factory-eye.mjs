import { chromium } from "playwright";
import fs from "node:fs";
const phase = process.argv[2] || "before";
const out = `qa-out/factory-eye`;
fs.mkdirSync(out, { recursive: true });
const base = (process.env.BASE ?? "http://localhost:3123") + "";
const b = await chromium.launch();
const report = { phase, errors: [], screens: [], actions: [] };
const arD = {"0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩"};
async function login(p, locale="ar") {
  await p.goto(`${base}/login`, { waitUntil: "networkidle" });
  await p.evaluate((l)=>{localStorage.setItem("almaleka-locale",l);sessionStorage.clear();}, locale);
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill("factory");
  for (const d of "3333") await p.getByRole("button",{name: locale==="ar"?arD[d]:d, exact:true}).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({hasText:/دخول|Sign in|Log in|Login/}).first().click();
  await p.waitForSelector("nav button[aria-label]",{timeout:30000}).catch(()=>{}); await p.waitForTimeout(900);
}
const LEAK = /هامش|إيراد|سعر البيع|درج|margin|revenue|selling price|drawer/i;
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
  const phone = txt.match(/01[0-9٠-٩]{9}/g) || [];
  report.screens.push({name,...m,leak,phone});
  console.log(name,JSON.stringify({...m,leak,phone}));
  return txt;
}
const shot=(p,n)=>p.screenshot({path:`${out}/${phase}-${n}.png`});

async function tour(locale,w,h,tag,all=true){
  const ctx=await b.newContext({viewport:{width:w,height:h}});
  const p=await ctx.newPage();
  p.on("pageerror",e=>report.errors.push(tag+":"+e.message));
  p.on("console",msg=>{if(msg.type()==="error")report.errors.push(tag+" console:"+msg.text().slice(0,160));});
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
    report.actions.push(`${tag} screen ${labels[i]} :: `+t.replace(/\n+/g," | ").slice(0,700));
  }
  return {ctx,p};
}

// AR desktop + voice heavy commands (typed = same engine as speech)
{
  const {ctx,p}=await tour("ar",1920,1080,"ar-1920");
  await p.getByRole("button",{name:"اتكلم",exact:true}).first().click(); await p.waitForTimeout(700);
  await metrics(p,"ar-voice-1920"); await shot(p,"ar-voice-1920");
  report.actions.push("voice-panel="+(await p.locator("[role='dialog']").first().innerText()).replace(/\n+/g," | ").slice(0,800));
  const vin=p.locator("input[aria-label='اكتب الأمر']");
  const cmds=[
    "ننتج إيه بكرة؟",
    "خطة بكرة إيه والهالك كام؟",
    "الفروع ناقصها إيه؟",
    "إيه اللي قرب يخلص؟",
    "فيه خامات قربت تنتهي؟",
    "التورت اللي مستنية التحضير إيه؟",
    "الهالك كام في كل فرع؟",
    "المخزون عندنا إيه؟",
    "انتج تشغيلة بسبوسة",
    "حوّل بسبوسة لفرع ميدان المطافي",
    "ابعت رسالة للمصنع إن الفرن محتاج صيانة",
    "بيعنا كام النهاردة؟",
    "الهامش كام؟",
    "الدرج واقف فين؟",
    "اعتمد التحويل اللي مستني",
    "كلمني عن النهاردة",
    "إيه اللي مستني قراري؟",
    "مين ما قفلش ورديته؟",
    "افتح التورت",
    "افتح الإعدادات",
    "مساعدة","حوّل خمسة كيلو بسبوسة لفرع ميدان المطافي","حوّل بسبوسة لفرع ميدان المطافي","التحويلات المستنية فين؟","الرسايل المفتوحة إيه؟",
  ];
  for(const q of cmds){
    if(!(await p.locator("input[aria-label='اكتب الأمر']").count())){
      await p.getByRole("button",{name:"اتكلم",exact:true}).first().click(); await p.waitForTimeout(500);
    }
    await vin.fill(q); await vin.press("Enter"); await p.waitForTimeout(650);
    const dlg=await p.locator("[role='dialog']").first().innerText().catch(()=>"(closed)");
    report.actions.push(`voice ${q} -> ${dlg.replace(/\n+/g," | ").slice(0,520)}`);
    const cancel=p.getByRole("button",{name:/إلغاء|Cancel/}).first();
    if(await cancel.count() && await cancel.isVisible().catch(()=>false)){ await cancel.click({timeout:3000}).catch(async()=>{await cancel.evaluate(e=>e.click());}); await p.waitForTimeout(300); }
  }
  await shot(p,"ar-voice-ask");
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
  report.actions.push("en-voice-panel="+(await p.locator("[role='dialog']").first().innerText()).replace(/\n+/g," | ").slice(0,800));
  const vin=p.locator("input[aria-label='Type the command']");
  for(const q of ["what should we produce tomorrow?","what do the branches need?","what is about to expire?","which ingredients are running low?","how many cakes to prepare?","what is the waste today?","give me today's briefing","what needs my decision?","what transfers are pending?","produce a batch of basbousa","transfer five kilos of basbousa to the Fire Station branch","what is the margin?","how much did we sell today?","open cakes","help"]){
    if(!(await p.locator("input[aria-label='Type the command']").count())){
      await p.getByRole("button",{name:"Speak",exact:true}).first().click(); await p.waitForTimeout(500);
    }
    await vin.fill(q); await vin.press("Enter"); await p.waitForTimeout(650);
    const dlg=await p.locator("[role='dialog']").first().innerText().catch(()=>"(closed)");
    report.actions.push(`en-voice ${q} -> ${dlg.replace(/\n+/g," | ").slice(0,520)}`);
    const cancel=p.getByRole("button",{name:/Cancel/}).first();
    if(await cancel.count() && await cancel.isVisible().catch(()=>false)){ await cancel.click({timeout:3000}).catch(async()=>{await cancel.evaluate(e=>e.click());}); await p.waitForTimeout(300); }
  }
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
console.log("\nACTIONS\n"+report.actions.join("\n"));
console.log("\nERRORS",JSON.stringify(report.errors.slice(0,15)));
await b.close();
