import { chromium } from "playwright";
import fs from "node:fs";
const phase = process.argv[2] || "before";
const out = `qa-out/manager10`;
fs.mkdirSync(out, { recursive: true });
const base = (process.env.BASE ?? "http://localhost:3123") + "";
const b = await chromium.launch();
const report = { phase, errors: [], screens: [], actions: [] };
const arD = {"0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩"};
async function login(p, locale="ar") {
  await p.goto(`${base}/login`, { waitUntil: "networkidle" });
  await p.evaluate((l)=>{localStorage.setItem("almaleka-locale",l);sessionStorage.clear();}, locale);
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill("admin");
  for (const d of "222222") await p.getByRole("button",{name: locale==="ar"?arD[d]:d, exact:true}).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({hasText:/دخول|Sign in|Log in|Login/}).first().click();
  await p.waitForFunction(()=>/البسيط|Simple/.test(document.body.innerText),null,{timeout:30000}).catch(()=>{});
  await p.waitForTimeout(700);
}
async function metrics(p, name) {
  const m = await p.evaluate(() => {
    const vis=(e)=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);
      return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none";};
    let smallText=0,smallTouch=0,clipped=0,noName=0; const ex=[];
    for(const e of document.querySelectorAll("body *")){
      if(!vis(e)) continue;
      const r=e.getBoundingClientRect(), s=getComputedStyle(e);
      const own=[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim());
      if(own&&parseFloat(s.fontSize)<16){smallText++;ex.push("txt:"+e.textContent.trim().slice(0,24)+":"+s.fontSize);}
      if(e.matches("button,input,select,textarea,a[href]")&&(r.height<44||r.width<24)){smallTouch++;ex.push("touch:"+((e.innerText||e.getAttribute("aria-label")||"").trim().slice(0,24))+":"+Math.round(r.width)+"x"+Math.round(r.height));}
      if(e.matches("button,a[href]")&&!(e.innerText||"").trim()&&!e.getAttribute("aria-label")&&!e.getAttribute("title"))noName++;
      if(r.right>innerWidth+1||r.left<-1){clipped++;ex.push("clip:"+e.textContent.trim().slice(0,24)+":"+Math.round(r.left)+"-"+Math.round(r.right));}
    }
    const words=(document.body.innerText||"").split(/\s+/).filter(Boolean).length;
    return {overflowX:document.documentElement.scrollWidth-innerWidth,smallText,smallTouch,clipped,noName,words,
      demo:/بيانات تجريبية|demo data/i.test(document.body.innerText),ex:[...new Set(ex)].slice(0,8)};
  });
  report.screens.push({name,...m}); console.log(name,JSON.stringify(m)); return m;
}
const shot=(p,n)=>p.screenshot({path:`${out}/${phase}-${n}.png`});

// AR desktop gate/simple/questions/full/voice
{
  const ctx=await b.newContext({viewport:{width:1920,height:1080}});
  const p=await ctx.newPage(); p.on("pageerror",e=>report.errors.push(e.message));
  await login(p,"ar");
  await metrics(p,"ar-gate-1920"); await shot(p,"ar-gate-1920");
  report.actions.push("gate-text="+(await p.locator("body").innerText()).replace(/\n+/g," | ").slice(0,600));
  await p.locator("button").filter({hasText:/البسيط/}).first().click(); await p.waitForTimeout(900);
  await metrics(p,"ar-simple-1920"); await shot(p,"ar-simple-1920");
  report.actions.push("simple-text="+(await p.locator("body").innerText()).replace(/\n+/g," | ").slice(0,1200));
  const inp=p.locator("input[aria-label='سؤالك للسيستم']");
  for(const q of ["إيه اللي مستني قراري؟","كلمني عن النهاردة","مين ما قفلش ورديته؟","الدرج واقف فين؟","التحويلات المستنية إيه؟","فيه تورت متأخرة؟","خطة بكرة إيه؟","الهالك كام في كل فرع؟","إيه اللي قرب يخلص؟","مصروفاتنا كام؟","الموردين ليهم كام؟","مين أضعف فرع؟","الرسايل المستنية إيه؟","بيعنا كام والهامش كام؟"]){
    await inp.fill(q); await inp.press("Enter"); await p.waitForTimeout(400);
    report.actions.push(`simple-ask ${q} -> ${await p.locator('[role="status"]').first().innerText().catch(()=>"?")}`);
  }
  await shot(p,"ar-simple-ask");
  await p.getByRole("button",{name:/شوف كل حاجة/}).click(); await p.waitForTimeout(900);
  const nav=p.locator("nav button[aria-label]");
  const labels=await nav.evaluateAll(els=>els.map(e=>e.getAttribute("aria-label")));
  report.actions.push("nav="+labels.join(","));
  for(let i=0;i<labels.length;i++){
    if(["تبديل الثيم","خروج","English"].includes(labels[i])) continue;
    await nav.nth(i).click(); await p.waitForTimeout(650);
    await metrics(p,`ar-full-${labels[i]}`); await shot(p,`ar-full-${i}-${labels[i]}`);
    report.actions.push(`screen ${labels[i]} :: `+(await p.locator("body").innerText()).replace(/\n+/g," | ").slice(0,500));
  }
  await p.getByRole("button",{name:"اتكلم",exact:true}).first().click(); await p.waitForTimeout(700);
  await metrics(p,"ar-voice-1920"); await shot(p,"ar-voice-1920");
  report.actions.push("voice-panel="+(await p.locator("[role='dialog']").first().innerText()).replace(/\n+/g," | ").slice(0,700));
  const vin=p.locator("input[aria-label='اكتب الأمر']");
  for(const q of ["إيه اللي مستني قراري؟","اعتمد التحويل اللي مستني","مين ما قفلش ورديته؟","الدرج واقف فين والرسايل المستنية إيه؟","خطة بكرة إيه وننتج إيه؟","فيه تورت متأخرة؟","الهالك كام وإيه اللي قرب يخلص؟","ابعت رسالة للكل إن فيه اجتماع بكرة","افتح الورديات","افتح الإعدادات"]){
    await vin.fill(q); await vin.press("Enter"); await p.waitForTimeout(550);
    const dlg=await p.locator("[role='dialog']").first().innerText().catch(()=>"(closed)");
    report.actions.push(`voice ${q} -> ${dlg.replace(/\n+/g," | ").slice(0,420)}`);
    // cancel any pending confirm so nothing mutates
    const cancel=p.getByRole("button",{name:/إلغاء|Cancel/}).first();
    if(await cancel.count() && await cancel.isVisible().catch(()=>false)){ await cancel.click(); await p.waitForTimeout(300); }
    if(!(await p.locator("[role='dialog']").count())){
      await p.getByRole("button",{name:"اتكلم",exact:true}).first().click(); await p.waitForTimeout(500);
    }
  }
  await shot(p,"ar-voice-ask");
  await p.keyboard.press("Escape"); await p.waitForTimeout(300);
  await ctx.close();
}
// AR phone
{
  const ctx=await b.newContext({viewport:{width:390,height:844}});
  const p=await ctx.newPage(); p.on("pageerror",e=>report.errors.push("phone:"+e.message));
  await login(p,"ar");
  await metrics(p,"ar-gate-390"); await shot(p,"ar-gate-390");
  await p.locator("button").filter({hasText:/البسيط/}).first().click(); await p.waitForTimeout(900);
  await metrics(p,"ar-simple-390"); await shot(p,"ar-simple-390");
  await p.getByRole("button",{name:/شوف كل حاجة/}).click(); await p.waitForTimeout(900);
  const nav=p.locator("nav button[aria-label]");
  const labels=await nav.evaluateAll(els=>els.map(e=>e.getAttribute("aria-label")));
  for(const lab of labels){
    if(["تبديل الثيم","خروج","English"].includes(lab)) continue;
    await nav.nth(labels.indexOf(lab)).click(); await p.waitForTimeout(600);
    await metrics(p,`ar-phone-${lab}`); await shot(p,`ar-phone-${lab}`);
  }
  await p.getByRole("button",{name:"اتكلم",exact:true}).first().click(); await p.waitForTimeout(700);
  await metrics(p,"ar-voice-390"); await shot(p,"ar-voice-390");
  await p.keyboard.press("Escape");
  await ctx.close();
}
// EN desktop all + phone gate/simple/voice
for(const [w,h,all] of [[1920,1080,true],[390,844,false]]){
  const ctx=await b.newContext({viewport:{width:w,height:h}});
  const p=await ctx.newPage(); p.on("pageerror",e=>report.errors.push("en:"+e.message));
  await login(p,"en");
  await metrics(p,`en-gate-${w}`); await shot(p,`en-gate-${w}`);
  await p.locator("button").filter({hasText:/Simple/}).first().click(); await p.waitForTimeout(900);
  await metrics(p,`en-simple-${w}`); await shot(p,`en-simple-${w}`);
  const inp=p.locator("input").first();
  for(const q of ["what needs my decision?","who has not closed their shift?","what is tomorrow's plan?"]){
    await inp.fill(q); await inp.press("Enter"); await p.waitForTimeout(400);
    report.actions.push(`en-simple ${q} -> ${await p.locator('[role="status"]').first().innerText().catch(()=>"?")}`);
  }
  await p.getByRole("button",{name:/See everything|Everything/}).first().click(); await p.waitForTimeout(900);
  if(all){
    const nav=p.locator("nav button[aria-label]");
    const labels=await nav.evaluateAll(els=>els.map(e=>e.getAttribute("aria-label")));
    report.actions.push("en-nav="+labels.join(","));
    for(let i=0;i<labels.length;i++){
      if(/theme|sign out|log ?out|العربية/i.test(labels[i])) continue;
      await nav.nth(i).click(); await p.waitForTimeout(600);
      await metrics(p,`en-full-${labels[i]}`); await shot(p,`en-full-${i}-${labels[i]}`);
    }
  }
  await p.getByRole("button",{name:"Speak",exact:true}).first().click(); await p.waitForTimeout(700);
  await metrics(p,`en-voice-${w}`); await shot(p,`en-voice-${w}`);
  const vin=p.locator("input[aria-label='Type the command']");
  if(await vin.count()){ await vin.fill("what needs my decision?"); await vin.press("Enter"); await p.waitForTimeout(500);
    report.actions.push("en-voice -> "+(await p.locator("[role='dialog']").first().innerText()).replace(/\n+/g," | ").slice(0,420)); }
  await ctx.close();
}
// widths AR gate/simple
for(const [w,h] of [[1440,900],[1024,768],[768,1024]]){
  const ctx=await b.newContext({viewport:{width:w,height:h}});
  const p=await ctx.newPage(); p.on("pageerror",e=>report.errors.push(e.message));
  await login(p,"ar");
  await metrics(p,`ar-gate-${w}`); await shot(p,`ar-gate-${w}`);
  await p.locator("button").filter({hasText:/البسيط/}).first().click(); await p.waitForTimeout(800);
  await metrics(p,`ar-simple-${w}`); await shot(p,`ar-simple-${w}`);
  await ctx.close();
}
fs.writeFileSync(`${out}/report-${phase}.json`,JSON.stringify(report,null,2));
console.log("\nACTIONS\n"+report.actions.join("\n"));
console.log("\nERRORS",JSON.stringify(report.errors.slice(0,10)));
await b.close();
