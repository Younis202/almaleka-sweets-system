import { chromium } from "playwright";
import fs from "node:fs";
const out="qa-out/layers"; fs.mkdirSync(out,{recursive:true});
const base=(process.env.BASE ?? "http://localhost:3123") + ""; const b=await chromium.launch();
const arD={"0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩"};
async function login(p,locale,code,pin){
  await p.goto(`${base}/login`,{waitUntil:"networkidle"});
  await p.evaluate(l=>{localStorage.setItem("almaleka-locale",l);sessionStorage.clear();},locale);
  await p.reload({waitUntil:"networkidle"});
  await p.locator("input").first().fill(code);
  for(const d of pin) await p.getByRole("button",{name:locale==="ar"?arD[d]:d,exact:true}).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({hasText:/دخول|Sign in|Log in|Login/}).first().click();
  await p.waitForTimeout(5000);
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
const errs=[];
for (const [locale,label,file] of [["ar","الإعدادات والمستخدمون","ar-01-settings-deadletter.png"],["en","Settings and users","en-01-settings-deadletter.png"]]) {
  const ctx=await b.newContext({viewport:{width:1920,height:1080}});
  const p=await ctx.newPage(); p.on("pageerror",e=>errs.push(e.message));
  await login(p,locale,"owner","123456");
  await nav(p,label);
  const dl=p.locator("text=/مستنية مراجعة|awaiting review/i").first();
  console.log(locale,"deadletter visible",await dl.count());
  if(await dl.count()) await dl.scrollIntoViewIfNeeded();
  await p.waitForTimeout(500);
  await p.screenshot({path:`${out}/${file}`}); await metrics(p,locale+"-settings");
  // snapshot section API through the logged-in browser
  const api=await p.evaluate(async()=>{const r=await fetch("/api/snapshot?section=sales&limit=3");const j=await r.json();
    return{ok:j.ok,items:j.items?.length,next:!!j.nextCursor};});
  console.log(locale,"snapshot api",JSON.stringify(api));
  await ctx.close();
}
console.log("pageerrors",JSON.stringify(errs));
await b.close();
