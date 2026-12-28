import {chromium} from "playwright";
import fs from "node:fs";
fs.mkdirSync("/home/hatch/workspace/almaleka/qa/blueprint-v2",{recursive:true});
const b=await chromium.launch();const p=await b.newPage({viewport:{width:1920,height:1080}});
p.on("pageerror",e=>console.log("ERR",e.message));
const audit=async label=>console.log(label,JSON.stringify(await p.evaluate(()=>{
 const vis=el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0};
 const leaves=[...document.querySelectorAll("body *")].filter(el=>vis(el)&&[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()));
 return {scroll:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],
  small:leaves.filter(el=>parseFloat(getComputedStyle(el).fontSize)<16).length,
  touch:[...document.querySelectorAll("button,input,select")].filter(vis).filter(el=>el.getBoundingClientRect().height<44).length};
})));
const shot=async n=>{await audit(n);await p.screenshot({path:`/home/hatch/workspace/almaleka/qa/blueprint-v2/${n}.png`});};
await p.goto("http://localhost:3123/login",{waitUntil:"networkidle"});
await shot("00-login");
await p.locator("input").first().fill("owner");
for(const d of ["١","٢","٣","٤","٥","٦"]) await p.getByRole("button",{name:d,exact:true}).click();
await p.waitForTimeout(400);
const btn=p.getByRole("button",{name:/دخول/}); if(await btn.count()) await btn.first().click();
await p.waitForTimeout(3000);
await shot("01-gate");
await p.getByRole("button",{name:"ادخل بالبسيط"}).click(); await p.waitForTimeout(700);
await shot("02-simple");
await p.getByRole("button",{name:/شوف كل حاجة/}).click(); await p.waitForTimeout(700);
const screens=[["حالة اليوم","03-today"],["الكاشير","04-pos"],["الإنتاج والوصفات","07-production"],["الفروع والتحويلات","08-branches"],["طلبات التورت","09-cakes"],["المخزون والصلاحية","10-inventory"],["الورديات والقفل","11-shifts"],["المراسلات","13-messages"],["تقارير المالك","12-owner"],["المحاسبة والأجهزة","14-accounting"],["الإعدادات والمستخدمون","15-settings"]];
for(const [label,name] of screens){
  await p.getByRole("button",{name:label,exact:true}).first().click(); await p.waitForTimeout(700);
  if(name==="04-pos"){
    const tiles=p.locator("main button").filter({hasText:"باقي"});
    for(let i=0;i<Math.min(3,await tiles.count());i++){await tiles.nth(i).click();await p.waitForTimeout(250);}
  }
  await shot(name);
}
// voice
await p.getByRole("button",{name:/اتكلم/}).first().click(); await p.waitForTimeout(700);
await shot("16-voice");
await p.keyboard.press("Escape");
// dark pos
await p.getByRole("button",{name:"الكاشير",exact:true}).first().click(); await p.waitForTimeout(500);
await p.getByRole("button",{name:"تبديل الثيم"}).click(); await p.waitForTimeout(600);
await shot("18-dark-pos");
await b.close();
