import { chromium } from "playwright";
const BASE="http://localhost:3112";
const screens=[["حالة اليوم","v5-01-today"],["الكاشير","v5-02-pos"],["الإنتاج والوصفات","v5-03-production"],["الفروع والتحويلات","v5-04-branches"],["طلبات التورت","v5-05-cakes"],["المخزون والصلاحية","v5-06-inventory"],["الورديات والقفل","v5-07-shifts"],["تقارير المالك","v5-08-owner"],["المحاسبة والأجهزة","v5-09-accounting"],["الإعدادات والمستخدمون","v5-10-settings"]];
const browser=await chromium.launch(); const page=await browser.newPage({viewport:{width:1920,height:1080}});
page.on("pageerror",e=>console.log("PAGEERROR",e.message));
await page.goto(BASE,{waitUntil:"networkidle"}); await page.waitForTimeout(700);
for(const d of ["١","٢","٣","٤"]) await page.getByRole("button",{name:d,exact:true}).click();
await page.waitForTimeout(1600);
for(const [label,file] of screens){
 await page.getByRole("button",{name:label,exact:true}).first().click(); await page.waitForTimeout(500);
 const m=await page.evaluate(()=>({doc:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],
  small:[...document.querySelectorAll("body *")].filter(el=>el.children.length===0&&el.textContent.trim()&&parseFloat(getComputedStyle(el).fontSize)<13).length}));
 await page.screenshot({path:`/home/hatch/workspace/almaleka/qa/${file}.png`}); console.log(file,JSON.stringify(m));
}
// voice panel top-left + command
await page.getByRole("button",{name:"اتكلم",exact:true}).click(); await page.waitForTimeout(400);
await page.getByPlaceholder(/اكتب الأمر|أو اكتب/).fill("ضيف نص كيلو كنافة بالفسدق");
await page.keyboard.press("Enter"); await page.waitForTimeout(400);
await page.screenshot({path:"/home/hatch/workspace/almaleka/qa/v5-11-voice.png"});
console.log("voice readback",await page.locator("text=إضافة").count());
await page.getByRole("button",{name:"تأكيد",exact:true}).click(); await page.waitForTimeout(700);
await page.screenshot({path:"/home/hatch/workspace/almaleka/qa/v5-12-voice-pos.png"});
console.log("pos after voice",await page.locator("text=كنافة").count());
await browser.close();
