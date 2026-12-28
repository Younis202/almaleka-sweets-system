import {chromium} from "playwright";
const screens=[["حالة اليوم","01-today"],["الكاشير","02-pos"],["الإنتاج والوصفات","03-production"],["الفروع والتحويلات","04-branches"],["طلبات التورت","05-cakes"],["المخزون والصلاحية","06-inventory"],["الورديات والقفل","07-shifts"],["تقارير المالك","08-owner"],["المحاسبة والأجهزة","09-accounting"],["الإعدادات والمستخدمون","10-settings"]];
const b=await chromium.launch();const p=await b.newPage({viewport:{width:1920,height:1080}});
p.on("pageerror",e=>console.log("ERR",e.message));
await p.goto("http://localhost:3122/login",{waitUntil:"networkidle"});
await p.screenshot({path:"/home/hatch/workspace/almaleka/qa/v23-light-00-login.png"});
await p.locator("input").first().fill("owner");
for(const d of ["١","٢","٣","٤","٥","٦"]) await p.getByRole("button",{name:d,exact:true}).click();
await p.waitForTimeout(400);
const btn=p.getByRole("button",{name:/دخول|تسجيل/}); if(await btn.count()) await btn.first().click();
await p.waitForTimeout(4000);
async function audit(label){
 return await p.evaluate((label)=>{
  const vis=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none"};
  const leaves=[...document.querySelectorAll("body *")].filter(el=>vis(el)&&[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()));
  const bySize={}; const small=[];
  for(const el of leaves){const fs=parseFloat(getComputedStyle(el).fontSize);bySize[fs]=(bySize[fs]||0)+1;
    if(fs<16) small.push(`${fs}px ${el.textContent.trim().slice(0,40)}`);}
  const touch=[...document.querySelectorAll("button,input,select,a")].filter(vis).map(el=>{const r=el.getBoundingClientRect();return {t:(el.textContent||el.getAttribute("aria-label")||el.tagName).trim().slice(0,30),w:Math.round(r.width),h:Math.round(r.height)}}).filter(x=>x.h<44||x.w<24);
  const noLabel=[...document.querySelectorAll("button,input,select")].filter(vis).filter(el=>!(el.textContent.trim()||el.getAttribute("aria-label")||el.getAttribute("placeholder")||el.labels?.length)).length;
  const clipped=leaves.filter(el=>el.scrollWidth>el.clientWidth+2&&getComputedStyle(el).overflow!=="visible").map(el=>el.textContent.trim().slice(0,40)).slice(0,8);
  return {label,scroll:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],bySize,smallCount:small.length,small:[...new Set(small)].slice(0,15),touchCount:touch.length,touch:touch.slice(0,10),noLabel,clipped};
 },label);
}
for(const theme of ["light","dark"]){
 if(theme==="dark"){await p.getByRole("button",{name:"تبديل الثيم"}).click();await p.waitForTimeout(500);}
 for(const [label,file] of screens){
  await p.getByRole("button",{name:label}).first().click();await p.waitForTimeout(450);
  console.log(JSON.stringify(await audit(`${theme} ${label}`)));
  await p.screenshot({path:`/home/hatch/workspace/almaleka/qa/v23-${theme}-${file}.png`});
 }
 // voice panel state
 await p.getByRole("button",{name:/اتكلم/}).first().click();await p.waitForTimeout(600);
 console.log(JSON.stringify(await audit(`${theme} voice`)));
 await p.screenshot({path:`/home/hatch/workspace/almaleka/qa/v23-${theme}-11-voice.png`});
 await p.keyboard.press("Escape");
}
await b.close();
