import { chromium } from "playwright";
import fs from "node:fs";
const out="qa-out/responsive"; fs.mkdirSync(out,{recursive:true});
const b=await chromium.launch();
async function login(p,lang){
 await p.goto((process.env.BASE ?? "http://localhost:3123") + "/login",{waitUntil:"networkidle"});
 await p.evaluate(l=>localStorage.setItem("almaleka-locale",l),lang);
 await p.reload({waitUntil:"networkidle"});
 await p.locator("input").first().fill("owner");
 const digs=lang==="ar"?["١","٢","٣","٤","٥","٦"]:["1","2","3","4","5","6"]; for(const d of digs) await p.getByRole("button",{name:d,exact:true}).click();
 await p.waitForTimeout(300);
 await p.locator("button").filter({hasText:/Login|Sign in|دخول/}).first().click();
 await p.waitForTimeout(2500);
 // gate -> full (second big button)
 await p.locator("button").filter({hasText:/كل حاجة|everything/i}).last().click().catch(()=>{}); await p.waitForTimeout(800);
}
const audit=async(p,label)=>{const r=await p.evaluate(()=>{
 const vw=innerWidth;
 const bad=[...document.querySelectorAll("body *")].filter(el=>{const x=el.getBoundingClientRect();return x.width>0&&(x.right>vw+2||x.left<-2)}).slice(0,6).map(el=>el.tagName+"."+String(el.className).slice(0,60)+" "+Math.round(el.getBoundingClientRect().right)+">"+vw);
 return {vw,sw:document.documentElement.scrollWidth,bad,
  small:[...document.querySelectorAll("button,input,select")].filter(el=>{const x=el.getBoundingClientRect();return x.height>0&&x.height<44}).length};
}); console.log(label,JSON.stringify(r)); return r;};
for(const lang of ["en","ar"]){
 for(const w of [1920,1440,1280,1024,768]){
  const p=await b.newPage({viewport:{width:w,height:w>1200?1080:900}});
  p.on("pageerror",e=>console.log("ERR",e.message));
  await login(p,lang);
  const titles=await p.evaluate(()=>[...document.querySelectorAll("nav button")].map(x=>x.getAttribute("aria-label")));
  const idx=titles.findIndex(t=>t&&/Cashier|الكاشير/.test(t));
  if(idx>=0){await p.locator("nav button").nth(idx).click(); await p.waitForTimeout(700);
   const tiles=p.locator("main button").filter({hasText:/Remaining|باقي/});
   for(let i=0;i<Math.min(3,await tiles.count());i++){await tiles.nth(i).click(); await p.waitForTimeout(200);}}
  await audit(p,`pos-${lang}-${w}`);
  await p.screenshot({path:`${out}/pos-${lang}-${w}.png`});
  if(w===1440){ // all screens audit
   const nav=p.locator("nav button"); const n=Math.min(await nav.count(),11);
   for(let i=0;i<n;i++){await nav.nth(i).click(); await p.waitForTimeout(500); await audit(p,`screen${i}-${lang}-1440`); await p.screenshot({path:`${out}/screen${i}-${lang}-1440.png`});}
  }
  await p.close();
 }
}
await b.close();
