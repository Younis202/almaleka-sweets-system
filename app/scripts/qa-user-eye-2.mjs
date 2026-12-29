import { chromium } from "playwright";
import fs from "node:fs";
const out="/home/hatch/workspace/almaleka/qa/user-eye"; fs.mkdirSync(out,{recursive:true});
const base="http://localhost:3123"; const b=await chromium.launch();
const arD={"0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩"};
const errs=[];
async function login(p,locale,code,pin){
  await p.goto(`${base}/login`,{waitUntil:"networkidle"});
  await p.evaluate(l=>{localStorage.setItem("almaleka-locale",l);sessionStorage.clear();},locale);
  await p.reload({waitUntil:"networkidle"});
  await p.locator("input").first().fill(code);
  for(const d of pin) await p.getByRole("button",{name:locale==="ar"?arD[d]:d,exact:true}).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({hasText:/دخول|Sign in|Log in|Login/}).first().click();
  await p.waitForTimeout(5000);
}
async function eye(p,name){
  const m=await p.evaluate(()=>{const vis=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);
    return r.width>0&&r.height>0&&s.display!=="none"&&r.bottom>0&&r.top<innerHeight;};
    let small=0,touch=0;
    for(const e of document.querySelectorAll("body *")){if(!vis(e))continue;const s=getComputedStyle(e);
      const own=[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim());
      if(own&&parseFloat(s.fontSize)<16)small++;
      if(e.matches("button,input,select,textarea,summary")){const r=e.getBoundingClientRect();if(r.height<44||r.width<24)touch++;}}
    const visibleWords=[...document.querySelectorAll("body *")].filter(e=>vis(e)&&[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()))
      .map(e=>e.innerText).join(" ").split(/\s+/).filter(Boolean).length;
    return{visibleWords,small,touch,overflowX:document.documentElement.scrollWidth-innerWidth};});
  console.log(name,JSON.stringify(m)); return m;
}
// factory AR: landing should be his job first
{const ctx=await b.newContext({viewport:{width:1920,height:1080}});const p=await ctx.newPage();
 p.on("pageerror",e=>errs.push(e.message));
 await login(p,"ar","factory","3333");
 await p.screenshot({path:`${out}/ar-factory-after.png`}); await eye(p,"ar-factory-after");
 const firstH2=await p.locator("h2").first().innerText(); console.log("factory first h2:",firstH2);
 // voice typed production then actual by voice-text
 await p.getByRole("button",{name:"اتكلم",exact:true}).first().click(); await p.waitForTimeout(700);
 const inp=p.locator("input[aria-label='اكتب الأمر']");
 await inp.fill("انتج تشغيلة بسبوسة"); await inp.press("Enter"); await p.waitForTimeout(900);
 await inp.fill("الفعلي ٤٨ والسبب فرن سخن"); await inp.press("Enter"); await p.waitForTimeout(700);
 await p.screenshot({path:`${out}/ar-factory-voice-after.png`}); await eye(p,"ar-factory-voice-after");
 console.log("actual field:",await p.locator("input[aria-label='الناتج الفعلي']").inputValue().catch(()=>"none"),
   "reason:",await p.locator("input[aria-label='سبب الهالك']").inputValue().catch(()=>"none"));
 await ctx.close();}
// owner AR compound question via voice panel typed
{const ctx=await b.newContext({viewport:{width:1920,height:1080}});const p=await ctx.newPage();
 p.on("pageerror",e=>errs.push(e.message));
 await login(p,"ar","owner","123456");
 const gate=p.getByRole("button",{name:/كل حاجة/}).first();
 if(await gate.count()){await gate.click();await p.waitForTimeout(1500);}
 await p.getByRole("button",{name:"اتكلم",exact:true}).first().click(); await p.waitForTimeout(700);
 const inp=p.locator("input[aria-label='اكتب الأمر']");
 await inp.fill("بيعنا كام النهاردة والهامش كام؟"); await inp.press("Enter"); await p.waitForTimeout(900);
 const body=await p.locator("body").innerText();
 console.log("compound has sales+margin:",/بيعنا النهاردة/.test(body)&&/هامش الشهر/.test(body));
 await p.screenshot({path:`${out}/ar-owner-voice-compound.png`}); await eye(p,"ar-owner-voice");
 await ctx.close();}
// owner phone simple: ask visible first screen?
{const ctx=await b.newContext({viewport:{width:390,height:844}});const p=await ctx.newPage();
 await login(p,"ar","owner","123456");
 const simple=p.getByRole("button",{name:/البسيط/}).first();
 if(await simple.count()){await simple.click();await p.waitForTimeout(1200);}
 await p.screenshot({path:`${out}/ar-owner-phone-after.png`}); await eye(p,"ar-owner-phone-after");
 const ask=p.locator("input[aria-label='سؤالك للسيستم']");
 const box=await ask.boundingBox(); console.log("ask box y:",box?Math.round(box.y):null,"viewport 844");
 await ctx.close();}
// factory EN + cashier EN voice examples
for(const [role,code,pin] of [["factory","factory","3333"],["cashier","matafi1","4444"]]){
 const ctx=await b.newContext({viewport:{width:1920,height:1080}});const p=await ctx.newPage();
 p.on("pageerror",e=>errs.push(e.message));
 await login(p,"en",code,pin);
 await p.screenshot({path:`${out}/en-${role}-after.png`}); await eye(p,`en-${role}-after`);
 const speak=p.getByRole("button",{name:"Speak",exact:true}).first();
 if(await speak.count()){await speak.click();await p.waitForTimeout(700);
   await p.screenshot({path:`${out}/en-${role}-voice-after.png`}); await eye(p,`en-${role}-voice-after`);}
 await ctx.close();}
console.log("pageerrors",JSON.stringify(errs));
await b.close();
