import { chromium } from "playwright";
import fs from "node:fs";
const out="/home/hatch/workspace/almaleka/qa/or-voice"; fs.mkdirSync(out,{recursive:true});
const base="http://localhost:3123"; const b=await chromium.launch();
const arD={"0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩"};
async function login(p,locale,code,pin){
  await p.goto(`${base}/login`,{waitUntil:"networkidle"});
  await p.evaluate(l=>{localStorage.setItem("almaleka-locale",l);sessionStorage.clear();},locale);
  await p.reload({waitUntil:"networkidle"});
  await p.locator("input").first().fill(code);
  for(const d of pin) await p.getByRole("button",{name:locale==="ar"?arD[d]:d,exact:true}).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({hasText:/دخول|Sign in|Log in|Login/}).first().click();
  await p.waitForTimeout(6000);
  const gate=p.getByRole("button",{name:/ادخل بكل حاجة|everything/i});
  if(await gate.count()){await gate.first().evaluate(e=>e.click());await p.waitForTimeout(1000);}
}
async function metrics(p,name){
  const m=await p.evaluate(()=>{let small=0,touch=0;
    for(const e of document.querySelectorAll("body *")){const r=e.getBoundingClientRect(),s=getComputedStyle(e);
      if(r.width<=0||r.height<=0||s.display==="none")continue;
      const own=[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim());
      if(own&&parseFloat(s.fontSize)<16)small++;
      if(e.matches("button,input,select,textarea")&&(r.height<44||r.width<24))touch++;}
    return{dir:document.documentElement.dir,overflowX:document.documentElement.scrollWidth-innerWidth,small,touch};});
  console.log(name,JSON.stringify(m)); return m;
}
async function nav(p,label){const btns=p.locator("nav button[aria-label]");
  const labels=await btns.evaluateAll(e=>e.map(x=>x.getAttribute("aria-label")));
  const i=labels.indexOf(label); if(i<0)throw new Error("nav "+label+" in "+labels);
  await btns.nth(i).evaluate(e=>e.click()); await p.waitForTimeout(900);}
const ctx=await b.newContext({viewport:{width:1920,height:1080}});
const p=await ctx.newPage(); const errs=[]; p.on("pageerror",e=>errs.push(e.message));
await login(p,"ar","owner","123456");
await p.screenshot({path:`${out}/ar-01-ops-today.png`}); await metrics(p,"ar-ops");
await nav(p,"الإنتاج والوصفات");
await p.screenshot({path:`${out}/ar-02-production-ops.png`}); await metrics(p,"ar-prod");
const submit=p.locator("button").filter({hasText:"تسجيل التشغيلة"}).first();
await submit.scrollIntoViewIfNeeded(); await submit.click(); await p.waitForTimeout(600);
await p.screenshot({path:`${out}/ar-03-pin-gate.png`}); await metrics(p,"ar-pin");
await p.keyboard.press("Escape"); await p.waitForTimeout(300);
// voice typed heavy command
await p.getByRole("button",{name:"اتكلم",exact:true}).first().click(); await p.waitForTimeout(700);
const inp=p.locator("input[aria-label='اكتب الأمر']");
await inp.fill("ننتج إيه بكرة؟"); await inp.press("Enter"); await p.waitForTimeout(900);
await p.screenshot({path:`${out}/ar-04-voice-ops.png`}); await metrics(p,"ar-voice");
console.log("voice text:",(await p.locator("body").innerText()).includes("خطة")||(await p.locator("body").innerText()).includes("تشغيلة"));
await ctx.close();
const ctx2=await b.newContext({viewport:{width:1920,height:1080}});
const p2=await ctx2.newPage(); p2.on("pageerror",e=>errs.push(e.message));
await login(p2,"en","factory","3333");
await p2.screenshot({path:`${out}/en-01-factory-ops.png`}); await metrics(p2,"en-factory");
await p2.getByRole("button",{name:"Speak",exact:true}).first().click(); await p2.waitForTimeout(700);
await p2.screenshot({path:`${out}/en-02-voice-factory.png`}); await metrics(p2,"en-voice");
const inp2=p2.locator("input[aria-label='Type the command']");
if(await inp2.count()){await inp2.fill("produce three batches of basbousa");await inp2.press("Enter");await p2.waitForTimeout(900);
  await p2.screenshot({path:`${out}/en-03-voice-production.png`}); await metrics(p2,"en-voice-prod");}
console.log("pageerrors",JSON.stringify(errs));
await b.close();
