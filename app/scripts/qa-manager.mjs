import { chromium } from "playwright";
import fs from "node:fs";
const out="qa-out/manager"; fs.mkdirSync(out,{recursive:true});
const base=(process.env.BASE ?? "http://localhost:3123") + ""; const b=await chromium.launch();
const report={errors:[],screens:[],actions:[]};
const arD={"0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩"};
async function login(p,locale="ar"){await p.goto(`${base}/login`,{waitUntil:"networkidle"});await p.evaluate(l=>localStorage.setItem("almaleka-locale",l),locale);await p.reload({waitUntil:"networkidle"});await p.locator("input").first().fill("admin");for(const d of "222222")await p.getByRole("button",{name:locale==="ar"?arD[d]:d,exact:true}).click();await p.waitForTimeout(250);await p.locator("button").filter({hasText:/دخول|Sign in|Log in|Login/}).first().click();await p.waitForTimeout(3000);}
async function metrics(p,name){const m=await p.evaluate(()=>{const vis=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none";};const st=[],tt=[],nn=[],cl=[];for(const e of document.querySelectorAll("body *")){if(!vis(e))continue;const r=e.getBoundingClientRect(),s=getComputedStyle(e);const own=[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim());if(own&&parseFloat(s.fontSize)<16)st.push(`${e.textContent.trim().slice(0,30)}:${s.fontSize}`);if(e.matches("button,input,select,textarea,a[href]")&&(r.height<44||r.width<24))tt.push(`${(e.innerText||e.getAttribute("aria-label")||"").trim().slice(0,30)}:${Math.round(r.width)}x${Math.round(r.height)}`);if(e.matches("button,a[href]")&&!(e.innerText||"").trim()&&!e.getAttribute("aria-label")&&!e.getAttribute("title"))nn.push(e.tagName);if(r.right>innerWidth+1||r.left<-1)cl.push(`${e.textContent.trim().slice(0,30)}:${Math.round(r.left)}-${Math.round(r.right)}`);}return{dir:document.documentElement.dir,overflowX:document.documentElement.scrollWidth-innerWidth,smallText:[...new Set(st)].slice(0,8),smallTouch:[...new Set(tt)].slice(0,8),noName:nn.length,clipped:[...new Set(cl)].slice(0,8),arabic:(document.body.innerText.match(/[\u0600-\u06FF]/g)||[]).length};});report.screens.push({name,...m});console.log(name,JSON.stringify(m));return m;}
const shot=(p,n)=>p.screenshot({path:`${out}/${n}.png`});
async function act(p,label,fn){try{await fn();await p.waitForTimeout(700);const toast=await p.locator('[role="status"],[role="alert"]').allInnerTexts().catch(()=>[]);report.actions.push(`${label} OK toast=${toast.join("|").slice(0,160)}`);}catch(e){report.actions.push(`${label} FAIL ${e.message.split("\n")[0].slice(0,180)}`);}console.log(report.actions.at(-1));}

// AR full manager journey
{
 const ctx=await b.newContext({viewport:{width:1920,height:1080},acceptDownloads:true});const p=await ctx.newPage();
 p.on("pageerror",e=>report.errors.push(e.message));p.on("console",m=>{if(m.type()==="error")report.errors.push(m.text())});
 await login(p,"ar");await metrics(p,"ar-gate");await shot(p,"ar-01-gate");
 await p.locator("button").filter({hasText:/البسيط/}).first().click();await p.waitForTimeout(800);
 await metrics(p,"ar-simple");await shot(p,"ar-02-simple");
 for(const q of ["بيعنا كام؟","الهالك كام؟","التورت؟"]){await act(p,`ask ${q}`,async()=>{await p.getByRole("button",{name:q}).click();await p.waitForTimeout(300);report.actions.push(" ans="+await p.locator('[role="status"]').first().innerText());});}
 // decision click: first راجع button
 await act(p,"decision-review",async()=>{await p.getByRole("button",{name:/^راجع/}).first().click();await p.waitForTimeout(800);report.actions.push(" h1="+await p.locator("h1").innerText());});
 await shot(p,"ar-03-decision");
 const nav=p.locator("nav button[aria-label]");const labels=await nav.evaluateAll(e=>e.map(x=>x.getAttribute("aria-label")));
 const go=async l=>{await nav.nth(labels.indexOf(l)).click();await p.waitForTimeout(650);};
 // today filters
 await go("حالة اليوم");await metrics(p,"ar-today");
 await act(p,"today-branch-filter",async()=>{const s=p.locator('select[aria-label="الفرع"]');const opts=await s.locator("option").allInnerTexts();await s.selectOption({index:1});await p.waitForTimeout(500);report.actions.push(" opts="+opts.join(","));});
 await shot(p,"ar-04-today");
 // POS sale with 15% manager discount
 await go("الكاشير");await metrics(p,"ar-pos");
 await act(p,"pos-sale-15pct",async()=>{await p.locator("main button").filter({hasText:/بسبوسة سمن بلدي/}).first().click();await p.waitForTimeout(400);await p.getByRole("button",{name:"١٥٪",exact:true}).click();await p.waitForTimeout(300);await p.getByRole("button",{name:/إتمام البيع/}).click();await p.waitForTimeout(1200);});
 await shot(p,"ar-05-pos-sale");
 // production
 await go("الإنتاج والوصفات");await metrics(p,"ar-production");
 await act(p,"production-register",async()=>{const r=p.locator('input[placeholder*="حواف"]');if(await r.count())await r.fill("حواف صاج");await p.getByRole("button",{name:/تسجيل التشغيلة/}).click();await p.waitForTimeout(1000);});
 // branches: create transfer
 await go("الفروع والتحويلات");await metrics(p,"ar-branches");await shot(p,"ar-06-branches");
 await act(p,"transfer-resolve-diff",async()=>{await p.getByRole("button",{name:/اقبل الفرق واقفل/}).click();await p.waitForTimeout(1000);});
 await act(p,"transfer-create-open",async()=>{await p.getByRole("button",{name:/تحويل جديد/}).click();await p.waitForTimeout(600);report.actions.push(" form="+(await p.locator("main").innerText()).slice(-600).replace(/\n+/g,"|"));});
 await shot(p,"ar-07-transfer-form");
 // cakes advance
 await go("طلبات التورت");await metrics(p,"ar-cakes");
 await act(p,"cake-advance",async()=>{await p.getByRole("button",{name:/ابدأ التحضير/}).first().click();await p.waitForTimeout(900);});
 // inventory waste
 await go("المخزون والصلاحية");await metrics(p,"ar-inventory");await shot(p,"ar-08-inventory");
 // shifts expense
 await go("الورديات والقفل");await metrics(p,"ar-shifts");
 await act(p,"shift-expense",async()=>{const amt=p.locator('input[aria-label*="مبلغ"], main input[type="number"]').last();report.actions.push(" inputs="+await p.locator("main input").evaluateAll(e=>e.map(x=>x.getAttribute("aria-label")||x.placeholder).join(",")));});
 await shot(p,"ar-09-shifts");
 // messages announce
 await go("المراسلات");await metrics(p,"ar-messages");await shot(p,"ar-10-messages");
 await act(p,"message-send",async()=>{await p.locator('input[aria-label="عنوان الرسالة"]').fill("جولة المدير");await p.locator('textarea[aria-label="نص الرسالة"], input[aria-label="نص الرسالة"]').first().fill("راجعوا تحويلات النهاردة");await p.getByRole("button",{name:/ابعت جوه السيستم/}).click();await p.waitForTimeout(1000);});
 await shot(p,"ar-11-message-sent");
 // owner report export
 await go("تقارير المالك");await metrics(p,"ar-owner");
 // accounting ETA save empty/invalid
 await go("المحاسبة والأجهزة");await metrics(p,"ar-accounting");await shot(p,"ar-12-accounting");
 await act(p,"eta-save-empty",async()=>{await p.getByRole("button",{name:/^احفظ$/}).click();await p.waitForTimeout(800);});
 // settings: price save + user create cashier + reset owner pin attempt visibility
 await go("الإعدادات والمستخدمون");await metrics(p,"ar-settings");await shot(p,"ar-13-settings");
 await act(p,"user-create-cashier",async()=>{await p.getByRole("button",{name:/مستخدم جديد/}).click();await p.waitForTimeout(400);await p.locator('input[placeholder="اسم الموظف"]').fill("كاشير الجولة");await p.locator("main select").nth(1).selectOption({index:1});await p.locator('input[placeholder*="٤-٨"]').fill("7391");await p.getByRole("button",{name:/إنشاء المستخدم/}).click();await p.waitForTimeout(1000);});
 await shot(p,"ar-14-user-create");
 await act(p,"price-save",async()=>{const inp=p.locator('input[aria-label*="سعر بسبوسة"]').first();await inp.fill("225");await p.getByRole("button",{name:/احفظ الأسعار/}).click();await p.waitForTimeout(1000);});
 // voice typed
 await act(p,"voice-open",async()=>{await p.getByRole("button",{name:/اتكلم/}).first().click();await p.waitForTimeout(700);});
 await metrics(p,"ar-voice");await shot(p,"ar-15-voice");
 await act(p,"voice-typed",async()=>{const inp=p.locator('input[placeholder*="اكتب"], textarea').last();await inp.fill("الهالك كام؟");await inp.press("Enter");await p.waitForTimeout(800);report.actions.push(" voice="+(await p.locator("body").innerText()).slice(-400).replace(/\n+/g,"|"));});
 await ctx.close();
}
// EN
{
 const ctx=await b.newContext({viewport:{width:1920,height:1080}});const p=await ctx.newPage();
 p.on("pageerror",e=>report.errors.push("EN:"+e.message));
 await login(p,"en");await metrics(p,"en-gate");await shot(p,"en-01-gate");
 await p.locator("button").filter({hasText:/Simple/}).first().click();await p.waitForTimeout(800);
 await metrics(p,"en-simple");await shot(p,"en-02-simple");
 await p.getByRole("button",{name:/See everything/}).click();await p.waitForTimeout(900);
 const nav=p.locator("nav button[aria-label]");const labels=await nav.evaluateAll(e=>e.map(x=>x.getAttribute("aria-label")));
 report.actions.push("en-nav="+labels.join(","));
 for(let i=0;i<labels.length;i++){const l=labels[i];if(/theme|Log out|العربية/i.test(l))continue;await nav.nth(i).click();await p.waitForTimeout(550);await metrics(p,`en-${l}`);await shot(p,`en-screen-${i}`);}
 await ctx.close();
}
// widths gate/simple/settings/messages
for(const [w,h] of [[1440,900],[1024,768],[768,1024],[390,844]]){for(const locale of ["ar","en"]){
 const ctx=await b.newContext({viewport:{width:w,height:h}});const p=await ctx.newPage();
 await login(p,locale);await metrics(p,`${locale}-gate-${w}`);
 const btn=p.locator("button").filter({hasText:/البسيط|Simple/}).first();if(await btn.count()){await btn.click();await p.waitForTimeout(700);}
 await metrics(p,`${locale}-simple-${w}`);await shot(p,`${locale}-simple-${w}`);
 await ctx.close();
}}
fs.writeFileSync(`${out}/report.json`,JSON.stringify(report,null,2));
console.log("\nACTIONS\n"+report.actions.join("\n"));console.log("\nERRORS",report.errors.slice(0,10));
await b.close();
