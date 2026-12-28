import {chromium} from "playwright";
const b=await chromium.launch();const p=await b.newPage({viewport:{width:1920,height:1080}});
p.on("pageerror",e=>console.log("ERR",e.message));
await p.goto("http://localhost:3123/login",{waitUntil:"networkidle"});
await p.locator("input").first().fill("owner");
for(const d of ["١","٢","٣","٤","٥","٦"]) await p.getByRole("button",{name:d,exact:true}).click();
await p.waitForTimeout(400);
const btn=p.getByRole("button",{name:/دخول|تسجيل/}); if(await btn.count()) await btn.first().click();
await p.waitForTimeout(3500);
const audit=async label=>console.log(label,JSON.stringify(await p.evaluate(()=>{
 const vis=el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0};
 const leaves=[...document.querySelectorAll("body *")].filter(el=>vis(el)&&[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()));
 return {scroll:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],
  small:leaves.filter(el=>parseFloat(getComputedStyle(el).fontSize)<16).length,
  touch:[...document.querySelectorAll("button,input,select")].filter(vis).filter(el=>el.getBoundingClientRect().height<44).length};
})));
await audit("gate"); await p.screenshot({path:"/home/hatch/workspace/almaleka/qa/v25-gate.png"});
await p.getByRole("button",{name:"ادخل بالبسيط"}).click(); await p.waitForTimeout(600);
await p.getByRole("button",{name:"أحسن فرع؟"}).click(); await p.waitForTimeout(400);
await audit("simple"); await p.screenshot({path:"/home/hatch/workspace/almaleka/qa/v25-simple.png"});
await p.getByRole("button",{name:/شوف كل حاجة/}).click(); await p.waitForTimeout(600);
await p.getByRole("button",{name:"المراسلات"}).first().click(); await p.waitForTimeout(600);
await audit("full-messages"); await p.screenshot({path:"/home/hatch/workspace/almaleka/qa/v25-full-messages.png"});
await b.close();
