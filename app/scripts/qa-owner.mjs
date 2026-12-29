import { chromium } from "playwright";
import fs from "node:fs";
const out = "/home/hatch/workspace/almaleka/qa/owner";
fs.mkdirSync(out, { recursive: true });
const base = "http://localhost:3123";
const b = await chromium.launch();
const report = { errors: [], screens: [], actions: [] };
const arDigits = {"0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩"};

async function login(p, locale="ar") {
  await p.goto(`${base}/login`, { waitUntil: "networkidle" });
  await p.evaluate((l)=>localStorage.setItem("almaleka-locale",l), locale);
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill("owner");
  for (const d of "123456") {
    const btn = p.getByRole("button",{name: locale==="ar"?arDigits[d]:d, exact:true});
    await btn.click();
  }
  await p.waitForTimeout(250);
  await p.locator("button").filter({hasText:/دخول|Sign in|Log in|Login/}).first().click();
  await p.waitForTimeout(3500);
}
async function metrics(p, name) {
  const m = await p.evaluate(() => {
    const vis = (e)=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none";};
    const smallText=[]; const smallTouch=[]; const noName=[]; const clipped=[];
    for(const e of document.querySelectorAll("body *")){
      if(!vis(e)) continue;
      const r=e.getBoundingClientRect(), s=getComputedStyle(e);
      const own=[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim());
      if(own && parseFloat(s.fontSize)<16) smallText.push(`${e.tagName}:${e.textContent.trim().slice(0,30)}:${s.fontSize}`);
      if(e.matches("button,input,select,textarea,a[href]") && (r.height<44||r.width<24)) smallTouch.push(`${e.tagName}:${(e.innerText||e.getAttribute("aria-label")||"").trim().slice(0,30)}:${Math.round(r.width)}x${Math.round(r.height)}`);
      if(e.matches("button,a[href]") && !(e.innerText||"").trim() && !e.getAttribute("aria-label") && !e.getAttribute("title")) noName.push(e.tagName);
      if(r.right>innerWidth+1||r.left<-1) clipped.push(`${e.tagName}:${e.textContent.trim().slice(0,30)}:${Math.round(r.left)}-${Math.round(r.right)}`);
    }
    const arabic=(document.body.innerText.match(/[\u0600-\u06FF]/g)||[]).length;
    return {dir:document.documentElement.dir,lang:document.documentElement.lang,
      overflowX:document.documentElement.scrollWidth-innerWidth,
      smallText:[...new Set(smallText)].slice(0,12),smallTouch:[...new Set(smallTouch)].slice(0,12),
      noName:noName.length,clipped:[...new Set(clipped)].slice(0,12),arabicChars:arabic,
      headings:[...document.querySelectorAll("h1,h2")].filter(vis).map(e=>e.innerText.trim()).slice(0,8)};
  });
  report.screens.push({name,...m});
  console.log(name, JSON.stringify(m));
  return m;
}
async function shot(p,name){ await p.screenshot({path:`${out}/${name}.png`}); }

// AR desktop full owner journey
{
  const ctx=await b.newContext({viewport:{width:1920,height:1080},acceptDownloads:true});
  const p=await ctx.newPage();
  p.on("pageerror",e=>report.errors.push(e.message));
  p.on("console",m=>{if(m.type()==="error")report.errors.push(m.text())});
  await login(p,"ar");
  await metrics(p,"ar-gate"); await shot(p,"ar-01-gate");
  // keyboard: first tab should land on a gate choice with visible focus
  await p.keyboard.press("Tab");
  report.actions.push("gate-first-tab="+(await p.evaluate(()=>document.activeElement?.getAttribute("aria-label")||document.activeElement?.textContent?.trim().slice(0,40))));
  await p.locator("button").filter({hasText:/البسيط/}).first().click(); await p.waitForTimeout(800);
  await metrics(p,"ar-simple"); await shot(p,"ar-02-simple");
  for(const q of ["بيعنا كام؟","أحسن فرع؟","الهالك كام؟","التورت؟","الدرج؟","اللي قرب يخلص؟"]){
    await p.getByRole("button",{name:q}).click(); await p.waitForTimeout(250);
    const ans=await p.locator('[role="status"]').first().innerText().catch(()=>"");
    report.actions.push(`ask ${q} -> ${ans}`);
  }
  await shot(p,"ar-03-simple-ask");
  // typed unknown + empty
  const inp=p.locator("input").first(); await inp.fill("الطقس عامل ايه"); await inp.press("Enter"); await p.waitForTimeout(250);
  report.actions.push("ask-unknown -> "+await p.locator('[role="status"]').first().innerText());
  await inp.fill(""); await p.getByRole("button",{name:/جاوبني/}).click(); await p.waitForTimeout(250);
  report.actions.push("ask-empty -> "+await p.locator('[role="status"]').first().innerText());
  // to full
  await p.getByRole("button",{name:/شوف كل حاجة/}).click(); await p.waitForTimeout(900);
  const nav=p.locator("nav button[aria-label]");
  const labels=await nav.evaluateAll(els=>els.map(e=>e.getAttribute("aria-label")));
  report.actions.push("nav="+labels.join(","));
  for(let i=0;i<labels.length;i++){
    const label=labels[i]; if(["تبديل الثيم","خروج","English"].includes(label)) continue;
    await nav.nth(i).click(); await p.waitForTimeout(650);
    await metrics(p,`ar-${label}`);
    await shot(p,`ar-screen-${i}-${label}`);
  }
  // owner report: filter + export
  await nav.filter({has:undefined}).nth(labels.indexOf("تقارير المالك")).click(); await p.waitForTimeout(600);
  const f=p.locator('input[aria-label="فلتر الفروع"]'); await f.fill("مش موجود"); await p.waitForTimeout(300);
  report.actions.push("owner-filter-empty="+(await p.locator("main").innerText()).includes("مفيش فرع"));
  await f.fill("");
  const dl=p.waitForEvent("download",{timeout:5000}).catch(()=>null);
  await p.getByRole("button",{name:/تصدير التقرير/}).click();
  const d=await dl; report.actions.push("export="+(d?await d.suggestedFilename():"NO DOWNLOAD"));
  if(d) await d.saveAs(`${out}/owner-report.txt`);
  // search owner-relevant terms (wide viewport)
  await nav.nth(labels.indexOf("حالة اليوم")).click(); await p.waitForTimeout(500);
  const search=p.locator('input[aria-label="دوّر في النظام"]');
  for(const q of ["تورت","بسبوسة","مراسلات","حاجة مش موجودة خالص"]){
    await search.fill(q); await search.press("Enter"); await p.waitForTimeout(600);
    report.actions.push(`search ${q} -> h1=${await p.locator("h1").innerText()}`);
    if(q!=="حاجة مش موجودة خالص"){ await nav.nth(labels.indexOf("حالة اليوم")).click(); await p.waitForTimeout(400); }
  }
  await shot(p,"ar-04-search-miss");
  // theme toggle + persistence
  await nav.nth(labels.indexOf("تبديل الثيم")).click(); await p.waitForTimeout(500);
  report.actions.push("theme-after-toggle="+await p.evaluate(()=>document.querySelector("[data-theme]")?.getAttribute("data-theme")));
  await shot(p,"ar-05-dark-today");
  await p.reload({waitUntil:"networkidle"}); await p.waitForTimeout(1200);
  report.actions.push("after-reload-entry="+(await p.locator("body").innerText()).slice(0,80).replace(/\n+/g,"|"));
  await ctx.close();
}
// EN desktop
{
  const ctx=await b.newContext({viewport:{width:1920,height:1080}});
  const p=await ctx.newPage();
  p.on("pageerror",e=>report.errors.push("EN:"+e.message));
  await login(p,"en");
  await metrics(p,"en-gate"); await shot(p,"en-01-gate");
  const simple=p.locator("button").filter({hasText:/Simple/}).first();
  if(await simple.count()) await simple.click(); await p.waitForTimeout(900);
  await metrics(p,"en-simple"); await shot(p,"en-02-simple");
  // ask in English typed
  const inp=p.locator("input").first();
  if(await inp.count()){ await inp.fill("How much did we sell today?"); await inp.press("Enter"); await p.waitForTimeout(400);
    report.actions.push("en-ask -> "+(await p.locator('[role="status"]').first().innerText().catch(()=>""))); }
  const full=p.getByRole("button",{name:/See everything|Everything/}).first();
  if(await full.count()) await full.click(); await p.waitForTimeout(900);
  const nav=p.locator("nav button[aria-label]");
  const labels=await nav.evaluateAll(els=>els.map(e=>e.getAttribute("aria-label")));
  report.actions.push("en-nav="+labels.join(","));
  for(let i=0;i<labels.length;i++){
    const label=labels[i]; if(/theme|Log out|العربية/i.test(label)) continue;
    await nav.nth(i).click(); await p.waitForTimeout(550);
    await metrics(p,`en-${label}`);
  }
  await shot(p,"en-03-full-last");
  await ctx.close();
}
// widths AR+EN gate/simple/owner
for(const [w,h] of [[1440,900],[1024,768],[768,1024],[390,844]]){
  for(const locale of ["ar","en"]){
    const ctx=await b.newContext({viewport:{width:w,height:h}});
    const p=await ctx.newPage();
    await login(p,locale);
    await metrics(p,`${locale}-gate-${w}`);
    await shot(p,`${locale}-gate-${w}`);
    const btn=p.locator("button").filter({hasText:/البسيط|Simple/}).first();
    if(await btn.count()){ await btn.click(); await p.waitForTimeout(700); }
    await metrics(p,`${locale}-simple-${w}`);
    await shot(p,`${locale}-simple-${w}`);
    await ctx.close();
  }
}
fs.writeFileSync(`${out}/report.json`,JSON.stringify(report,null,2));
console.log("\nACTIONS\n"+report.actions.join("\n"));
console.log("\nERRORS",report.errors.slice(0,10));
await b.close();
