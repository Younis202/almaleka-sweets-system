import { chromium } from "playwright";
import fs from "node:fs";
const tag=process.argv[2]||"after";
const out=`/home/hatch/workspace/almaleka/qa/density-${tag}`; fs.mkdirSync(out,{recursive:true});
const b=await chromium.launch();
async function login(p,lang,code="owner",pin="123456"){
 await p.goto("http://localhost:3123/login",{waitUntil:"networkidle"});
 await p.evaluate(l=>{localStorage.setItem("almaleka-locale",l);sessionStorage.clear();},lang);
 await p.reload({waitUntil:"networkidle"});
 await p.screenshot({path:`${out}/login-${lang}.png`});
 const roleBtn=p.locator("button").filter({hasText:/المالك|Owner/}).first();
 if(await roleBtn.count()){ await roleBtn.click(); await p.waitForTimeout(300); }
 else { await p.locator("input").first().fill(code);
  const digs=lang==="ar"?[...pin].map(d=>"٠١٢٣٤٥٦٧٨٩"[+d]):[...pin];
  for(const d of digs) await p.getByRole("button",{name:d,exact:true}).click(); }
 await p.locator("button").filter({hasText:/^(دخول|Login|Sign in)$/}).first().click();
 await p.waitForTimeout(3500);
}
const audit=async(p,label)=>{const r=await p.evaluate(()=>{
 const vw=innerWidth,vh=innerHeight;
 const els=[...document.querySelectorAll("body *")];
 const bad=els.filter(el=>{const x=el.getBoundingClientRect();return x.width>0&&x.height>0&&(x.right>vw+2||x.left<-2)}).slice(0,5).map(el=>el.tagName+" "+Math.round(el.getBoundingClientRect().right)+">"+vw+" "+(el.textContent||"").trim().slice(0,30));
 const smallTouch=[...document.querySelectorAll("button,input,select")].filter(el=>{const x=el.getBoundingClientRect();return x.height>0&&x.width>0&&x.height<43}).length;
 const smallText=els.filter(el=>el.children.length===0&&(el.textContent||"").trim()&&parseFloat(getComputedStyle(el).fontSize)<15.5&&el.getBoundingClientRect().width>0).length;
 return {vw,vh,sw:document.documentElement.scrollWidth,bad,smallTouch,smallText};
}); console.log(label,JSON.stringify(r)); return r;};
for(const lang of ["ar","en"]){
 const p=await b.newPage({viewport:{width:1920,height:1080}});
 p.on("pageerror",e=>console.log("ERR",lang,e.message));
 await login(p,lang);
 await audit(p,`gate-${lang}-1920`); await p.screenshot({path:`${out}/gate-${lang}.png`});
 // voice from gate
 await p.locator("button").filter({hasText:/اتكلم|Speak/}).first().click().catch(()=>{});
 await p.waitForTimeout(900);
 const inp=p.locator("input[placeholder*='اكتب'],input[placeholder*='type' i]").first();
 if(await inp.count()){await inp.fill(lang==="ar"?"بيعنا كام النهاردة؟":"How much did we sell today?"); await inp.press("Enter"); await p.waitForTimeout(1200);}
 await audit(p,`voice-${lang}-1920`); await p.screenshot({path:`${out}/voice-${lang}.png`});
 await p.keyboard.press("Escape"); await p.waitForTimeout(400);
 await p.locator("button").filter({hasText:/كل حاجة|Everything/}).last().click().catch(()=>{});
 await p.waitForTimeout(900);
 const nav=p.locator("nav button[aria-label]"); const n=Math.min(12,await nav.count());
 console.log(lang,"nav",n);
 for(let i=0;i<n;i++){const label=await nav.nth(i).getAttribute("aria-label");
  await nav.nth(i).click(); await p.waitForTimeout(650);
  await audit(p,`screen${i}-${lang}-1920 ${label}`);
  await p.screenshot({path:`${out}/screen${String(i).padStart(2,"0")}-${lang}.png`});}
 await p.close();
 // smaller widths: gate+pos+today
 for(const [w,h] of [[1440,900],[1024,768],[768,1024],[390,844]]){
  const q=await b.newPage({viewport:{width:w,height:h}});
  q.on("pageerror",e=>console.log("ERR",lang,w,e.message));
  await login(q,lang); await audit(q,`gate-${lang}-${w}`); await q.screenshot({path:`${out}/gate-${lang}-${w}.png`});
  await q.locator("button").filter({hasText:/كل حاجة|Everything/}).last().click().catch(()=>{});
  await q.waitForTimeout(800); await audit(q,`today-${lang}-${w}`); await q.screenshot({path:`${out}/today-${lang}-${w}.png`});
  const nav2=q.locator("nav button[aria-label]"); if(await nav2.count()>1){await nav2.nth(1).click(); await q.waitForTimeout(650);
   await audit(q,`pos-${lang}-${w}`); await q.screenshot({path:`${out}/pos-${lang}-${w}.png`});}
  await q.close();
 }
}
await b.close();
