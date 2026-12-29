import { chromium } from "playwright";
import fs from "node:fs";
const out="/home/hatch/workspace/almaleka/qa/tour"; fs.mkdirSync(out,{recursive:true});
const b=await chromium.launch();
const roles=[
 ["owner","owner","123456"],["admin","admin","222222"],["factory","factory","3333"],["cashier","matafi1","4444"],
];
async function login(p,code,pin){
 await p.goto("http://localhost:3123/login",{waitUntil:"networkidle"});
 await p.evaluate(()=>localStorage.setItem("almaleka-locale","ar"));
 await p.reload({waitUntil:"networkidle"});
 await p.locator("input").first().fill(code);
 const ar={"0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩"};
 for(const d of pin) await p.getByRole("button",{name:ar[d],exact:true}).click();
 await p.waitForTimeout(300);
 await p.locator("button").filter({hasText:/دخول/}).first().click();
 await p.waitForTimeout(2000);
}
for(const [role,code,pin] of roles){
 const ctx=await b.newContext({viewport:{width:1920,height:1080}});
 const p=await ctx.newPage();
 const errs=[]; p.on("pageerror",e=>errs.push(e.message)); p.on("console",m=>{if(m.type()==="error")errs.push(m.text())});
 await login(p,code,pin);
 console.log("\n===",role,"url",p.url());
 console.log("gate text:",(await p.locator("body").innerText()).slice(0,300).replace(/\n+/g," | "));
 await p.screenshot({path:`${out}/${role}-00-entry.png`});
 const full=p.locator("button").filter({hasText:/كل حاجة/}).last();
 if(await full.count()){await full.click().catch(()=>{}); await p.waitForTimeout(900);}
 const nav=p.locator("nav button[aria-label]");
 const labels=await nav.evaluateAll(els=>els.map(e=>e.getAttribute("aria-label")));
 console.log("nav:",labels.join(", "));
 for(let i=0;i<labels.length;i++){
   const label=labels[i];
   if(["تبديل الثيم","خروج"].includes(label)) continue;
   await nav.nth(i).click(); await p.waitForTimeout(700);
   const btns=await p.locator("main button").evaluateAll(els=>[...new Set(els.map(e=>(e.innerText||e.getAttribute("aria-label")||"").trim().replace(/\s+/g," ").slice(0,40)).filter(Boolean))]);
   const inputs=await p.locator("main input, main select, main textarea").count();
   const h=await p.locator("main").innerText().then(t=>t.slice(0,120).replace(/\n+/g," | ")).catch(()=>"?");
   console.log(`-- ${label} inputs=${inputs} buttons=[${btns.slice(0,25).join(" · ")}]`);
   console.log("   ",h);
   await p.screenshot({path:`${out}/${role}-${label}.png`});
 }
 console.log("errors:",errs.slice(0,10));
 await ctx.close();
}
await b.close();
