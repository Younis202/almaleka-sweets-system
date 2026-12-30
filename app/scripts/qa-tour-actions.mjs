import { chromium } from "playwright";
import fs from "node:fs";
const out="qa-out/tour"; fs.mkdirSync(out,{recursive:true});
const b=await chromium.launch();
const log=(...a)=>console.log(...a);
async function step(name,fn){try{const r=await fn();log("OK  ",name,r??"");return r}catch(e){log("FAIL",name,String(e.message).split("\n")[0].slice(0,180))}}
async function login(code,pin){
 const ctx=await b.newContext({viewport:{width:1920,height:1080}});
 const p=await ctx.newPage(); p.setDefaultTimeout(9000);
 p.on("pageerror",e=>log("PAGEERR",e.message.slice(0,160)));
 await p.goto((process.env.BASE ?? "http://localhost:3123") + "/login",{waitUntil:"networkidle"});
 await p.evaluate(()=>localStorage.setItem("almaleka-locale","ar"));
 await p.reload({waitUntil:"networkidle"});
 await p.locator("input").first().fill(code);
 const ar={"0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩"};
 for(const d of pin) await p.getByRole("button",{name:ar[d],exact:true}).click();
 await p.waitForTimeout(300);
 await p.locator("button").filter({hasText:/^دخول/}).first().click();
 await p.waitForURL((process.env.BASE ?? "http://localhost:3123") + "/",{timeout:20000}).catch(()=>{});
 await p.waitForTimeout(1200);
 return [ctx,p];
}
const nav=async(p,label)=>{await p.locator(`nav button[aria-label="${label}"]`).click();await p.waitForTimeout(800)};
const btn=(p,t)=>p.locator("main button:visible").filter({hasText:t}).first();
const toast=async p=>{await p.waitForTimeout(900);return (await p.locator("body").innerText()).match(/[^\n]*(اتسجل|تم|غلط|مش|لازم|مرفوض|نجح|اتحفظ|اتفتح|اتقفل|هيترد)[^\n]*/g)?.slice(-3).join(" / ")??""};

// ---------- CASHIER ----------
{
 const [ctx,p]=await login("matafi1","4444");
 log("\n=== CASHIER matafi1");
 await step("sale: add 3 tiles",async()=>{const t=p.locator("main button").filter({hasText:/باقي/});for(let i=0;i<3;i++){await t.nth(i).click();await p.waitForTimeout(250)}return await p.locator("main").innerText().then(x=>x.match(/الإجمالي[\s\S]{0,30}/)?.[0].replace(/\n/g," "))});
 await step("sale: discount 5%",async()=>{await btn(p,/^٥٪$/).click();await p.waitForTimeout(300)});
 await step("sale: cash exact + complete",async()=>{await btn(p,/بالظبط/).click().catch(()=>{});await btn(p,/إتمام البيع/).click();return await toast(p)});
 await p.screenshot({path:`${out}/cashier-sale-done.png`});
 await step("hold invoice",async()=>{const t=p.locator("main button").filter({hasText:/باقي/});await t.first().click();await p.waitForTimeout(300);await btn(p,/علّق/).click();return await toast(p)});
 await step("recall held",async()=>{await btn(p,/معلقة/).click();await p.waitForTimeout(600);await btn(p,/كمّلها/).click();await p.waitForTimeout(600);return (await p.locator("main").innerText()).includes("فاتورة جديدة")?"recalled":"?"});
 await step("complete recalled",async()=>{await btn(p,/بالظبط/).click().catch(()=>{});await btn(p,/إتمام البيع/).click();return await toast(p)});
 await step("return flow open",async()=>{await btn(p,/^مرتجع$/).click();await p.waitForTimeout(800);return (await p.locator("main").innerText()).slice(0,160).replace(/\n/g," | ")});
 await p.screenshot({path:`${out}/cashier-return.png`});
 await step("cake create",async()=>{await nav(p,"طلبات التورت");
   await p.getByPlaceholder("أم يوسف").fill("زبون جولة");
   await p.getByPlaceholder("٠١٠٠…").fill("01001234567");
   await p.getByPlaceholder(/شوكولاتة وسط/).fill("تورتة جولة شوكولاتة");
   const ins=p.locator("main input:visible"); const n=await ins.count(); log("  cake inputs",n);
   for(let i=0;i<n;i++){const t=await ins.nth(i).getAttribute("type");const ph=await ins.nth(i).getAttribute("placeholder");
     if(t==="datetime-local"||t==="date") await ins.nth(i).fill("2026-12-30T18:00").catch(()=>{});
     else if(ph==="٠") await ins.nth(i).fill(i%2?"200":"800").catch(()=>{});}
   await btn(p,/سجّل الطلب/).click();return await toast(p)});
 await step("inventory waste",async()=>{await nav(p,"المخزون والصلاحية");await btn(p,/تسجيل هالك/).click();await p.waitForTimeout(500);
   await p.getByPlaceholder(/بايت/).fill("بايت — جولة").catch(()=>{});
   const bs=await p.locator("main button").evaluateAll(e=>e.map(x=>x.innerText.trim().slice(0,30)));log("  waste btns",bs.join(" · "));
   return ""});
 await p.screenshot({path:`${out}/cashier-waste.png`});
 await step("voice typed command",async()=>{await p.locator('button[aria-label="اتكلم"]').first().click();await p.waitForTimeout(700);
   await p.getByPlaceholder(/اكتب الأمر/).fill("بيع بسبوسة نص كيلو").catch(async()=>{await p.locator("input").last().fill("بيع بسبوسة نص كيلو")});
   await p.keyboard.press("Enter");await p.waitForTimeout(1200);
   return (await p.locator("body").innerText()).slice(-400).replace(/\n+/g," | ")});
 await p.screenshot({path:`${out}/cashier-voice.png`});
 await ctx.close();
}
// ---------- FACTORY ----------
{
 const [ctx,p]=await login("factory","3333");
 log("\n=== FACTORY");
 await step("production record",async()=>{await p.locator("main input:visible").nth(1).fill("16.5");await p.waitForTimeout(300);await btn(p,/تسجيل التشغيلة/).click();await p.waitForTimeout(1000);
   const t=await p.locator("body").innerText();return t.slice(-350).replace(/\n+/g," | ")});
 await p.screenshot({path:`${out}/factory-production.png`});
 await step("transfer create open",async()=>{await nav(p,"الفروع والتحويلات");await btn(p,/تحويل جديد/).click();await p.waitForTimeout(700);
   return (await p.locator("body").innerText()).slice(0,300).replace(/\n/g," | ")});
 await p.screenshot({path:`${out}/factory-transfer.png`});
 await step("purchase open",async()=>{await nav(p,"المخزون والصلاحية");await btn(p,/خامات المصنع/).click();await p.waitForTimeout(500);const ins=p.locator("main input:visible");for(let i=0;i<await ins.count();i++){const ph=await ins.nth(i).getAttribute("placeholder");if(ph==="٠")await ins.nth(i).fill(i%2?"50":"20").catch(()=>{})}
   await btn(p,/سجّل الشراء/).click();await p.waitForTimeout(700);return await toast(p)}); await step("purchase state",async()=>{
   return (await p.locator("body").innerText()).slice(0,300).replace(/\n/g," | ")});
 await p.screenshot({path:`${out}/factory-purchase.png`});
 await ctx.close();
}
// ---------- ADMIN ----------
{
 const [ctx,p]=await login("admin","222222");
 log("\n=== ADMIN");
 await p.locator('button[aria-label="ادخل بكل حاجة"]').click().catch(()=>{});await p.waitForTimeout(900);
 await step("transfer approve",async()=>{await nav(p,"الفروع والتحويلات");const a=btn(p,/^اعتمد$/);if(await a.count()){await a.click();return await toast(p)}return "none pending"});
 await step("transfer receive",async()=>{const a=btn(p,/تأكيد الاستلام/);if(await a.count()){await a.click();return await toast(p)}return "none"});
 await step("cake advance/deliver",async()=>{await nav(p,"طلبات التورت");const a=btn(p,/سلّم واقبض|علّم جاهز|ابدأ التحضير/);await a.click();return await toast(p)});
 await step("message create",async()=>{await nav(p,"المراسلات");await btn(p,/اكتب رسالة/).click();await p.waitForTimeout(600);
   await p.locator('[aria-label="عنوان الرسالة"]').fill("جولة: راجعوا الهالك");
   await p.locator('[aria-label="نص الرسالة"]').fill("رسالة اختبار من جولة الأدوار");
   await btn(p,/ابعت جوه السيستم/).click();return await toast(p)});
 await step("message ack/done",async()=>{const a=btn(p,/^شفتها$/);if(await a.count())await a.click();await p.waitForTimeout(700);const d=btn(p,/^خلصت$/);if(await d.count())await d.click();return await toast(p)});
 await step("settings save prices",async()=>{await nav(p,"الإعدادات والمستخدمون");await btn(p,/احفظ الأسعار/).click();return await toast(p)});
 await step("accounting ETA save",async()=>{await nav(p,"المحاسبة والأجهزة");await btn(p,/^احفظ$/).click();return await toast(p)});
 await step("device tests",async()=>{for(const t of [/اختبر الطباعة/,/اختبر الدرج/,/وصّل الميزان/]){await btn(p,t).click().catch(()=>{});await p.waitForTimeout(700)}return await toast(p)});
 await step("expense record",async()=>{await nav(p,"الورديات والقفل");
   const ins=p.locator("main input:visible");let filled=0;
   for(let i=0;i<await ins.count();i++){const ph=await ins.nth(i).getAttribute("placeholder");if(ph==="٠"&&filled===0){await ins.nth(i).fill("150");filled++}}
   await btn(p,/سجّل المصروف/).click();return await toast(p)});
 await step("user create open",async()=>{await nav(p,"الإعدادات والمستخدمون");await btn(p,/مستخدم جديد/).click();await p.waitForTimeout(700);
   return (await p.locator("main").innerText()).slice(0,250).replace(/\n/g," | ")});
 await step("search",async()=>{await p.getByPlaceholder(/دوّر في النظام/).fill("بسبوسة");await p.waitForTimeout(800);
   return (await p.locator("body").innerText()).slice(0,250).replace(/\n/g," | ")});
 await p.keyboard.press("Escape");
 await step("owner export",async()=>{await nav(p,"تقارير المالك");const dl=p.waitForEvent("download",{timeout:5000}).catch(()=>null);await btn(p,/تصدير التقرير/).click();const d=await dl;return d?await d.suggestedFilename():"no download"});
 await ctx.close();
}
// ---------- OWNER ----------
{
 const [ctx,p]=await login("owner","123456");
 log("\n=== OWNER url",p.url());
 await p.screenshot({path:`${out}/owner-gate.png`});
 await step("simple ask sales",async()=>{await p.locator('button[aria-label="ادخل بالبسيط"]').click();await p.waitForTimeout(1000);
   const q=p.locator('[aria-label="سؤالك للسيستم"]');await q.fill("مبيعات النهاردة كام؟");await p.keyboard.press("Enter");await p.waitForTimeout(1300);
   return (await p.locator("body").innerText()).slice(0,400).replace(/\n/g," | ")});
 await p.screenshot({path:`${out}/owner-simple-ask.png`});
 await step("simple ask waste",async()=>{const q=p.locator('[aria-label="سؤالك للسيستم"]');await q.fill("الهالك كام؟");await p.keyboard.press("Enter");await p.waitForTimeout(1300);
   return (await p.locator("body").innerText()).slice(0,300).replace(/\n/g," | ")});
 await step("dark theme",async()=>{await p.locator('button[aria-label="تبديل الثيم"]').click().catch(async()=>{await btn(p,/كل حاجة/).last().click()});await p.waitForTimeout(700)});
 await p.screenshot({path:`${out}/owner-dark.png`});
 await ctx.close();
}
await b.close();
log("DONE");
