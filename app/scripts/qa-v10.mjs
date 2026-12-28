import {chromium} from "playwright";
const screens=[["حالة اليوم","v10-light-01-today"],["الكاشير","v10-light-02-pos"],["الإنتاج والوصفات","v10-light-03-production"],["الفروع والتحويلات","v10-light-04-branches"],["طلبات التورت","v10-light-05-cakes"],["المخزون والصلاحية","v10-light-06-inventory"],["الورديات والقفل","v10-light-07-shifts"],["تقارير المالك","v10-light-08-owner"],["المحاسبة والأجهزة","v10-light-09-accounting"],["الإعدادات والمستخدمون","v10-light-10-settings"]];
const b=await chromium.launch();const p=await b.newPage({viewport:{width:1920,height:1080}});
p.on("pageerror",e=>console.log("ERR",e.message));
await p.goto("http://localhost:3117/login",{waitUntil:"networkidle"});
console.log(await p.locator("body").innerText());
await p.locator("input").first().fill("owner");
for(const d of ["١","٢","٣","٤","٥","٦"]) await p.getByRole("button",{name:d,exact:true}).click();
await p.waitForTimeout(500);
const btn=p.getByRole("button",{name:/دخول|تسجيل/}); if(await btn.count()) await btn.first().click();
await p.waitForTimeout(2000); console.log("url",p.url(), await p.locator("body").innerText());
for(const [label,file] of screens){await p.getByRole("button",{name:label}).first().click();await p.waitForTimeout(500);
const m=await p.evaluate(()=>({sw:document.documentElement.scrollWidth,sh:document.documentElement.scrollHeight,small:[...document.querySelectorAll("body *")].filter(el=>el.children.length===0&&el.textContent.trim()&&parseFloat(getComputedStyle(el).fontSize)<13).length}));
await p.screenshot({path:`/home/hatch/workspace/almaleka/qa/${file}.png`});console.log(file,JSON.stringify(m));}
await p.getByRole("button",{name:"تبديل الثيم"}).click(); await p.waitForTimeout(600);
for(const [label,file] of screens){await p.getByRole("button",{name:label}).first().click();await p.waitForTimeout(400);
await p.screenshot({path:`/home/hatch/workspace/almaleka/qa/${file.replace("v10-light-","v10-dark-")}.png`});console.log(file.replace("v10-light-","v10-dark-"));}
await b.close();
