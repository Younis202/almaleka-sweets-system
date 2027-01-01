import { chromium } from "playwright";
import fs from "node:fs";
const BASE="http://127.0.0.1:3123";
const out="/home/hatch/workspace/almaleka/qa-88";
fs.mkdirSync(out,{recursive:true});
const PAGES=[["today","/today"],["simple","/simple"],["pos","/pos"],["cakes","/cakes"],["shifts","/shifts"],["messages","/messages"],["production","/production"],["branches","/branches"],["inventory","/inventory"],["catalog","/catalog"],["owner","/owner"],["accounting","/accounting"],["people","/people"],["settings","/settings"]];
const b=await chromium.launch();
async function login(w,h){
 const ctx=await b.newContext({viewport:{width:w,height:h}});
 const p=await ctx.newPage();
 p.on("pageerror",e=>console.log("PAGEERROR",e.message.slice(0,160)));
 await p.goto(BASE+"/login",{waitUntil:"domcontentloaded"});
 await p.locator("input").first().fill("owner");
 const digs="١٢٣٤٥٦";
 for(const d of "123456") await p.getByRole("button",{name:digs[Number(d)-1],exact:true}).click();
 await p.waitForTimeout(250);
 await p.locator("button").filter({hasText:/دخول/}).first().click();
 await p.waitForTimeout(2200);
 await p.locator("button").filter({hasText:/كل حاجة/}).last().click().catch(()=>{});
 await p.waitForTimeout(700);
 return [ctx,p];
}
let fails=0;
const [ctx,p]=await login(1920,1080);
for(const [name,path] of PAGES){
 await p.goto(BASE+path,{waitUntil:"domcontentloaded"}); await p.waitForTimeout(900);
 const r=await p.evaluate(()=>({sw:document.documentElement.scrollWidth,vw:innerWidth,
  main:document.querySelector("main")?.getBoundingClientRect()}));
 const over=r.sw>r.vw+2; if(over)fails++;
 console.log(name,"scrollW",r.sw,"vw",r.vw,over?"OVERFLOW":"ok","mainL",Math.round(r.main?.left??-1),"mainR",Math.round(r.main?.right??-1));
 await p.screenshot({path:`${out}/${name}.png`});
}
await ctx.close();
const [ctx2,p2]=await login(390,844);
for(const [name,path] of PAGES.filter(([n])=>["today","pos","messages","people"].includes(n))){
 await p2.goto(BASE+path,{waitUntil:"domcontentloaded"}); await p2.waitForTimeout(900);
 const r=await p2.evaluate(()=>({sw:document.documentElement.scrollWidth,vw:innerWidth}));
 if(r.sw>r.vw+2)fails++;
 console.log("mobile",name,r.sw,r.vw);
 await p2.screenshot({path:`${out}/mobile-${name}.png`});
}
await ctx2.close(); await b.close();
console.log("fails",fails);
