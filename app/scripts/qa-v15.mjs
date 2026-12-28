import {chromium} from "playwright";
const screens=[["حالة اليوم","v15-light-01-today"],["الكاشير","v15-light-02-pos"],["الإنتاج والوصفات","v15-light-03-production"],["الفروع والتحويلات","v15-light-04-branches"],["طلبات التورت","v15-light-05-cakes"],["المخزون والصلاحية","v15-light-06-inventory"],["الورديات والقفل","v15-light-07-shifts"],["تقارير المالك","v15-light-08-owner"],["المحاسبة والأجهزة","v15-light-09-accounting"],["الإعدادات والمستخدمون","v15-light-10-settings"]];
const b=await chromium.launch();const p=await b.newPage({viewport:{width:1920,height:1080}});
p.on("pageerror",e=>console.log("ERR",e.message));
await p.goto("http://localhost:3119/login",{waitUntil:"networkidle"});
console.log(await p.locator("body").innerText());
await p.locator("input").first().fill("owner");
for(const d of ["١","٢","٣","٤","٥","٦"]) await p.getByRole("button",{name:d,exact:true}).click();
await p.waitForTimeout(500);
const btn=p.getByRole("button",{name:/دخول|تسجيل/}); if(await btn.count()) await btn.first().click();
await p.waitForTimeout(4500); console.log("url",p.url(), await p.locator("body").innerText());
for(const [label,file] of screens){await p.getByRole("button",{name:label}).first().click();await p.waitForTimeout(500);
const m=await p.evaluate(()=>({sw:document.documentElement.scrollWidth,sh:document.documentElement.scrollHeight,small:[...document.querySelectorAll("body *")].filter(el=>el.children.length===0&&el.textContent.trim()&&parseFloat(getComputedStyle(el).fontSize)<15).length}));
await p.screenshot({path:`/home/hatch/workspace/almaleka/qa/${file}.png`});console.log(file,JSON.stringify(m));}
await p.getByRole("button",{name:"تبديل الثيم"}).click(); await p.waitForTimeout(600);
for(const [label,file] of screens){await p.getByRole("button",{name:label}).first().click();await p.waitForTimeout(400);
await p.screenshot({path:`/home/hatch/workspace/almaleka/qa/${file.replace("v15-light-","v15-dark-")}.png`});console.log(file.replace("v15-light-","v15-dark-"));}
await b.close();
