import { chromium } from "playwright";
import fs from "node:fs";
const out="qa-out/owner10"; fs.mkdirSync(out,{recursive:true});
const b=await chromium.launch(); const arD={"0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦"};
async function login(p,w,h){ const ctx=await b.newContext({viewport:{width:w,height:h}}); const pg=await ctx.newPage();
  pg.on("pageerror",e=>console.log("ERR",e.message));
  await pg.goto((process.env.BASE ?? "http://localhost:3123") + "/login",{waitUntil:"networkidle"});
  await pg.evaluate(()=>{localStorage.setItem("almaleka-locale","ar");sessionStorage.clear();});
  await pg.reload({waitUntil:"networkidle"});
  await pg.locator("input").first().fill("owner");
  for(const d of "123456") await pg.getByRole("button",{name:arD[d],exact:true}).click();
  await pg.waitForTimeout(250);
  await pg.locator("button").filter({hasText:/دخول/}).first().click();
  await pg.waitForFunction(()=>/البسيط/.test(document.body.innerText),null,{timeout:30000});
  await pg.waitForTimeout(700); return [ctx,pg]; }
// gate phone + gate voice
{ const [ctx,p]=await login(null,390,844);
  await p.screenshot({path:`${out}/after2-ar-gate-390.png`});
  await p.getByRole("button",{name:"اتكلم",exact:true}).click(); await p.waitForTimeout(800);
  await p.screenshot({path:`${out}/after2-ar-gate-voice-390.png`});
  const vin=p.locator("input[aria-label='اكتب الأمر']");
  await vin.fill("كلمني عن النهاردة"); await vin.press("Enter"); await p.waitForTimeout(600);
  console.log("gate-voice-briefing:",(await p.locator("[role='dialog']").first().innerText()).includes("قرارك"));
  await ctx.close(); }
// simple approve expand + wrong PIN (no mutation) + branch question
{ const [ctx,p]=await login(null,1920,1080);
  await p.locator("button").filter({hasText:/البسيط/}).first().click(); await p.waitForTimeout(900);
  const inp=p.locator("input[aria-label='سؤالك للسيستم']");
  await inp.fill("ميدان المطافي باع كام النهاردة؟"); await inp.press("Enter"); await p.waitForTimeout(400);
  console.log("branch-ask:",await p.locator('[role="status"]').first().innerText());
  await p.getByRole("button",{name:"اعتمد",exact:true}).click(); await p.waitForTimeout(500);
  await p.screenshot({path:`${out}/after2-ar-simple-approve.png`});
  const pin=p.locator("input[aria-label='الرقم السري لاعتماد التحويل']");
  console.log("pin-visible:",await pin.isVisible());
  await pin.fill("9999");
  await p.getByRole("button",{name:"أكّد الاعتماد"}).click(); await p.waitForTimeout(1500);
  console.log("wrong-pin-body-has-error:",/غلط|غير صحيح|مش صح/.test(await p.locator("body").innerText()));
  await p.screenshot({path:`${out}/after2-ar-simple-approve-wrongpin.png`});
  await ctx.close(); }
// all full screens phone metrics
{ const [ctx,p]=await login(null,390,844);
  await p.locator("button").filter({hasText:/كل حاجة/}).first().click(); await p.waitForTimeout(900);
  const nav=p.locator("nav button[aria-label]");
  const labels=await nav.evaluateAll(els=>els.map(e=>e.getAttribute("aria-label")));
  for(let i=0;i<labels.length;i++){ if(["تبديل الثيم","خروج","English"].includes(labels[i]))continue;
    await nav.nth(i).click(); await p.waitForTimeout(550);
    const m=await p.evaluate(()=>{let st=0,tt=0;const vis=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);
      return r.width>0&&r.height>0&&s.display!=="none"&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth;};
      for(const e of document.querySelectorAll("body *")){if(!vis(e))continue;const s=getComputedStyle(e);
        if([...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())&&parseFloat(s.fontSize)<16)st++;
        if(e.matches("button,input,select,textarea")){const r=e.getBoundingClientRect();if(r.height<44)tt++;}}
      return{overflowX:document.documentElement.scrollWidth-innerWidth,smallText:st,smallTouch:tt};});
    console.log("phone-full",labels[i],JSON.stringify(m));
    await p.screenshot({path:`${out}/after2-ar-phone-${i}-${labels[i]}.png`});
  }
  await ctx.close(); }
await b.close();
