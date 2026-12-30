import {chromium} from "playwright"; import fs from "node:fs";
const out="qa-out/growth"; fs.mkdirSync(out,{recursive:true});
const b=await chromium.launch(); const ctx=await b.newContext({viewport:{width:1920,height:1080}}); const p=await ctx.newPage();
const errs=[]; p.on("pageerror",e=>errs.push(e.message));
await p.goto((process.env.BASE ?? "http://localhost:3123") + "/login",{waitUntil:"networkidle"});
await p.evaluate(()=>{localStorage.setItem("almaleka-locale","ar");sessionStorage.clear()}); await p.reload({waitUntil:"networkidle"});
await p.locator("input").first().fill("owner");
for(const d of "123456") await p.getByRole("button",{name:"٠١٢٣٤٥٦٧٨٩"[+d],exact:true}).click();
await p.locator("button").filter({hasText:/دخول/}).first().click(); await p.waitForFunction(()=>!document.body.innerText.includes("تسجيل الدخول"),null,{timeout:30000}).catch(()=>{}); await p.waitForTimeout(1200);
console.log((await p.locator("body").innerText()).slice(0,1200)); const gate=p.locator("button").filter({hasText:/كل حاجة/}).first(); if(await gate.count()){await gate.click(); await p.waitForTimeout(900);}
await p.locator('nav button[aria-label="الناس والتوصيل"]').click(); await p.waitForTimeout(900);
console.log("AFTERNAV",(await p.locator("body").innerText()).slice(0,800)); await p.screenshot({path:`${out}/debug.png`}); for(const [tab,name] of [["الناس والمرتبات","01-مرتبات"],["التوصيل","02-توصيل"],["الزباين والولاء","03-ولاء"],["الفاتورة الإلكترونية","04-فاتورة-إلكترونية"]]){
 await p.locator("button").filter({hasText:tab}).first().click(); await p.waitForTimeout(700);
 const m=await p.evaluate(()=>({overflow:document.documentElement.scrollWidth-innerWidth,small:[...document.querySelectorAll("*")].filter(e=>e.children.length===0&&e.textContent.trim()&&parseFloat(getComputedStyle(e).fontSize)<16).length}));
 console.log(name,JSON.stringify(m),(await p.locator("body").innerText()).replace(/\n+/g," | ").slice(0,300));
 await p.screenshot({path:`${out}/${name}.png`});
}
console.log("errors",errs); await b.close();
