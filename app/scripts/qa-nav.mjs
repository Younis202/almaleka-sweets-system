import { chromium } from "playwright";
import fs from "node:fs";
const out="/home/hatch/workspace/almaleka/qa/nav-fix"; fs.mkdirSync(out,{recursive:true});
const b=await chromium.launch();
for(const lang of ["ar","en"]){
 const p=await b.newPage({viewport:{width:1920,height:1080}});
 await p.goto("http://localhost:3123/login",{waitUntil:"networkidle"});
 await p.evaluate(l=>{localStorage.setItem("almaleka-locale",l);sessionStorage.clear();},lang);
 await p.reload({waitUntil:"networkidle"});
 await p.locator("button").filter({hasText:/المالك|Owner/}).first().click(); await p.waitForTimeout(300);
 await p.locator("button").filter({hasText:/^(دخول|Login|Sign in)$/}).first().click(); await p.waitForTimeout(3000);
 await p.locator("button").filter({hasText:/كل حاجة|Everything/}).last().click(); await p.waitForTimeout(1200);
 await p.screenshot({path:`${out}/today-${lang}.png`});
 const nav=await p.evaluate(()=>{const n=document.querySelector("nav.rail");const btns=[...n.querySelectorAll("button")].map(x=>{const r=x.getBoundingClientRect();return{w:Math.round(r.width),h:Math.round(r.height),shadow:getComputedStyle(x).boxShadow,cur:x.getAttribute("aria-current")}});
  return {railW:Math.round(n.getBoundingClientRect().width),btns};});
 console.log(lang,JSON.stringify(nav));
 await p.close();
}
await b.close();
