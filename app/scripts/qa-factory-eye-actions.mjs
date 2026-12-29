import { chromium } from "playwright";
import fs from "node:fs";
const out = `/home/hatch/workspace/almaleka/qa/factory-eye`;
fs.mkdirSync(out, { recursive: true });
const base = "http://localhost:3123";
const b = await chromium.launch();
const log = []; const push=(x)=>{log.push(x);console.log(x);};
const arD = {"0":"٠","1":"١","2":"٢","3":"٣","3":"٣","4":"٤","5":"٥"};
async function login(p, locale="ar") {
  await p.goto(`${base}/login`, { waitUntil: "networkidle" });
  await p.evaluate((l)=>{localStorage.setItem("almaleka-locale",l);sessionStorage.clear();}, locale);
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill("factory");
  for (const d of "3333") await p.getByRole("button",{name: locale==="ar"?arD[d]:d, exact:true}).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({hasText:/دخول|Sign in/}).first().click();
  await p.waitForSelector("nav button[aria-label]",{timeout:30000});
  await p.waitForTimeout(900);
}
const body = async (p,n=700)=>(await p.locator("body").innerText()).replace(/\n+/g," | ").slice(0,n);
const ctx=await b.newContext({viewport:{width:1440,height:900}});
const p=await ctx.newPage();
p.on("pageerror",e=>push("PAGEERROR "+e.message));
await login(p);
// search: product name, رسالة, هامش, درج
for(const q of ["بسبوسة","رسالة","هامش","درج","تورتة"]){
  const s=p.locator("input[placeholder*='دوّر']");
  await s.fill(q); await p.waitForTimeout(500);
  push(`search ${q} -> ${(await p.locator("body").innerText()).replace(/\n+/g," | ").slice(-420)}`);
  await s.fill(""); await p.keyboard.press("Escape"); await p.waitForTimeout(250);
}
// voice: ambiguity, actual+reason, wrong pin, correct pin (real production)
await p.keyboard.press("Escape"); await p.mouse.click(700,450); await p.waitForTimeout(400);
push("pre-voice -> "+await body(p,300));
await p.getByRole("button",{name:"اتكلم",exact:true}).first().click(); await p.waitForTimeout(900);
push("dialog="+await p.locator("[role='dialog']").count());
const vin=p.locator("input[aria-label='اكتب الأمر']");
async function voice(q,wait=700){
  if(!(await p.locator("input[aria-label='اكتب الأمر']").count())){
    await p.getByRole("button",{name:"اتكلم",exact:true}).first().click(); await p.waitForTimeout(500);
  }
  await vin.fill(q); await vin.press("Enter"); await p.waitForTimeout(wait);
  const d=await p.locator("[role='dialog']").first().innerText().catch(()=>"(closed)");
  push(`voice ${q} -> ${d.replace(/\n+/g," | ").slice(0,460)}`);
  return d;
}
await voice("انتج تشغيلة جاتوه"); // ambiguous?
await p.screenshot({path:`${out}/before-voice-ambiguous.png`});
await voice("التاني");
await voice("إلغاء");
await voice("انتج تشغيلتين كنافة");
await voice("الفعلي ٧ والسبب فرن سخن");
await p.screenshot({path:`${out}/before-voice-produce-confirm.png`});
// wrong PIN
const pin=p.locator("[role='dialog'] input[type='password'], [role='dialog'] input[inputmode='numeric']").last();
push("pin inputs="+await p.locator("[role='dialog'] input").count());
await pin.fill("9999");
await p.getByRole("button",{name:/أكّد|تأكيد/}).last().click(); await p.waitForTimeout(900);
push("wrong-pin -> "+await body(p,500));
await pin.fill("3333");
await p.getByRole("button",{name:/أكّد|تأكيد/}).last().click(); await p.waitForTimeout(1400);
push("right-pin produce -> "+await body(p,600));
await p.screenshot({path:`${out}/before-voice-produce-done.png`});
await p.keyboard.press("Escape"); await p.waitForTimeout(300);
// voice cake advance + message to branch + transfer-ish + undo/cancel/confirm
await voice("جهز تورتة أم يوسف");
await p.screenshot({path:`${out}/before-voice-cake.png`});
const pin2=p.locator("[role='dialog'] input[type='password'], [role='dialog'] input[inputmode='numeric']").last();
if(await pin2.count()){ await pin2.fill("3333"); await p.getByRole("button",{name:/أكّد|تأكيد/}).last().click(); await p.waitForTimeout(1300); }
push("cake-advance -> "+await body(p,500));
await voice("ابعت رسالة لفرع ميدان المطافي إن الكنافة هتوصل بعد ساعة");
await p.getByRole("button",{name:/أكّد|تأكيد/}).last().click().catch(()=>{}); await p.waitForTimeout(1200);
push("message-send -> "+await body(p,500));
await voice("حوّل خمسة كيلو بسبوسة لفرع ميدان المطافي");
await p.getByRole("button",{name:/أكّد/}).last().click(); await p.waitForTimeout(1400);
push("voice transfer-create -> "+await body(p,500));
await voice("الفروع ناقصها إيه؟");
await voice("تراجع");
await voice("أيوه");
await voice("افتح التورت");
push("after nav cakes title -> "+await body(p,300));
await p.screenshot({path:`${out}/before-after-nav-cakes.png`});
await p.keyboard.press("Escape"); await p.waitForTimeout(400);
// touch: cake advance NEW->PREP (first ابدأ/علّم button)
const cakeBtn=p.getByRole("button",{name:/ابدأ التحضير|علّم جاهز/}).first();
push("cake touch btn="+(await cakeBtn.innerText().catch(()=>"?")));
await cakeBtn.click(); await p.waitForTimeout(900);
push("cake touch after click -> "+await body(p,400));
const gate=p.locator("[role='dialog'] input").last();
if(await gate.count()){ await gate.fill("3333"); await p.getByRole("button",{name:/أكّد ونفّذ/}).click(); await p.waitForTimeout(1300); }
push("cake touch pin done -> "+await body(p,400));
await p.screenshot({path:`${out}/before-cake-touch.png`});
// touch transfer create
await p.locator("nav button[aria-label='الفروع والتحويلات']").click(); await p.waitForTimeout(800);
await p.getByRole("button",{name:"تحويل جديد"}).click(); await p.waitForTimeout(500);
const selects=p.locator("select");
push("transfer selects="+await selects.count());
await p.locator("input[placeholder='٠']").first().fill("٥");
await p.screenshot({path:`${out}/before-transfer-form.png`});
await p.getByRole("button",{name:"إنشاء التحويل"}).click(); await p.waitForTimeout(1300);
push("transfer create -> "+await body(p,700));
// touch inventory: purchase + waste + expense
await p.locator("nav button[aria-label='المخزون والصلاحية']").click(); await p.waitForTimeout(800);
const nums=p.locator("input[inputmode='decimal']");
await nums.nth(0).fill("١٠"); await nums.nth(1).fill("٤٠");
await p.getByRole("button",{name:"سجّل الشراء"}).click(); await p.waitForTimeout(1300);
push("purchase -> "+await body(p,500));
await p.getByRole("button",{name:"تسجيل هالك"}).first().click(); await p.waitForTimeout(500);
push("waste form -> "+await body(p,700));
await p.screenshot({path:`${out}/before-waste-form.png`});
// touch production register (PIN gate?)
await p.locator("nav button[aria-label='الإنتاج والوصفات']").click(); await p.waitForTimeout(900);
await p.getByRole("button",{name:/تسجيل التشغيلة/}).first().click(); await p.waitForTimeout(900);
push("production touch -> "+await body(p,700));
await p.screenshot({path:`${out}/before-production-touch.png`});
console.log(log.join("\n"));
fs.writeFileSync(`${out}/actions-before.json`,JSON.stringify(log,null,2));
await b.close();
