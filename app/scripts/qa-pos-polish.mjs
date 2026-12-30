import { chromium } from "playwright";
const out="qa-out/pos-polish", base=(process.env.BASE ?? "http://localhost:3123") + "";
const b=await chromium.launch();
const arD={"0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩"};
async function login(p,locale){
  await p.goto(`${base}/login`,{waitUntil:"networkidle"});
  await p.evaluate(l=>{localStorage.setItem("almaleka-locale",l);sessionStorage.clear();},locale);
  await p.reload({waitUntil:"networkidle"});
  await p.locator("input").first().fill("matafi1");
  for(const d of "4444") await p.getByRole("button",{name:locale==="ar"?arD[d]:d,exact:true}).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({hasText:/دخول|Sign in|Log in|Login/}).first().click();
  await p.waitForTimeout(1500);
  const gate=p.getByRole("button",{name:/ادخل بكل حاجة|Everything/});
  if(await gate.count()){await gate.first().evaluate(e=>e.click());await p.waitForTimeout(800);}
  await p.waitForSelector("nav button[aria-label]",{timeout:45000});
  await p.waitForTimeout(900);
}
async function metrics(p,name){
  const m=await p.evaluate(()=>{
    const vis=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none";};
    const st=[],tt=[],cl=[];
    for(const e of document.querySelectorAll("body *")){
      if(!vis(e))continue;const r=e.getBoundingClientRect(),s=getComputedStyle(e);
      const own=[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim());
      if(own&&parseFloat(s.fontSize)<16)st.push(`${e.textContent.trim().slice(0,30)}:${s.fontSize}`);
      if(e.matches("button,input,select,textarea,a[href]")&&(r.height<44||r.width<24))tt.push(`${(e.innerText||e.getAttribute("aria-label")||"").trim().slice(0,30)}:${Math.round(r.width)}x${Math.round(r.height)}`);
      if(r.right>innerWidth+1||r.left<-1)cl.push(`${e.textContent.trim().slice(0,30)}:${Math.round(r.left)}-${Math.round(r.right)}`);
    }
    return{dir:document.documentElement.dir,overflowX:document.documentElement.scrollWidth-innerWidth,
      smallText:[...new Set(st)].slice(0,6),smallTouch:[...new Set(tt)].slice(0,6),clipped:[...new Set(cl)].slice(0,6),
      arabic:(document.body.innerText.match(/[؀-ۿ]/g)||[]).length,
      none:(document.body.innerText.match(/مفيش|None|No discount/g)||[]).length};
  });
  console.log(name,JSON.stringify(m));
}
for(const locale of ["ar","en"]){
  const ctx=await b.newContext({viewport:{width:1920,height:1080}});
  const p=await ctx.newPage(); p.on("pageerror",e=>console.log("ERR",e.message));
  await login(p,locale);
  await p.screenshot({path:`${out}/${locale}-01-empty.png`}); await metrics(p,locale+" empty");
  // boxes/cakes category (fewer items — the stretching case)
  const cat=p.getByRole("button",{name:/تورت وعلب|Cakes & boxes|Cakes and boxes/}).first();
  if(await cat.count()){await cat.click();await p.waitForTimeout(700);}
  await p.screenshot({path:`${out}/${locale}-02-boxes.png`}); await metrics(p,locale+" boxes");
  // add 3 items from cards (buttons containing + svg in grid): click first three product cards
  const cards=p.locator("main button, body button").filter({hasText:/باقي|left|remaining/i});
  const n=Math.min(3,await cards.count());
  for(let i=0;i<n;i++){await cards.nth(i).click();await p.waitForTimeout(450);}
  await p.screenshot({path:`${out}/${locale}-03-cart.png`}); await metrics(p,locale+" cart");
  await ctx.close();
}
// 1440 AR boxes too
const ctx=await b.newContext({viewport:{width:1440,height:900}});
const p=await ctx.newPage(); await login(p,"ar");
const cat=p.getByRole("button",{name:/تورت وعلب/}).first();
if(await cat.count()){await cat.click();await p.waitForTimeout(700);}
await p.screenshot({path:`${out}/ar-04-boxes-1440.png`}); await metrics(p,"ar boxes 1440");
await b.close(); console.log("DONE");
