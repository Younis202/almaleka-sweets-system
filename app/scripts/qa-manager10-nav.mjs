import { chromium } from "playwright";
const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1920,height:1080}})).newPage();
const arD={"2":"٢","6":"٦"};
await p.goto((process.env.BASE ?? "http://localhost:3123") + "/login",{waitUntil:"networkidle"});
await p.evaluate(()=>{localStorage.setItem("almaleka-locale","ar");sessionStorage.clear();});
await p.reload({waitUntil:"networkidle"});
await p.locator("input").first().fill("admin");
for(const d of "222222") await p.getByRole("button",{name:arD[d],exact:true}).click();
await p.waitForTimeout(250);
await p.locator("button").filter({hasText:/دخول/}).first().click();
await p.waitForFunction(()=>/البسيط/.test(document.body.innerText),null,{timeout:30000});
await p.locator("button").filter({hasText:/كل حاجة/}).first().click(); await p.waitForTimeout(900);
for(const cmd of ["افتح الورديات","افتح الإعدادات","افتح المراسلات"]){
  await p.getByRole("button",{name:"اتكلم",exact:true}).first().click(); await p.waitForTimeout(500);
  const v=p.locator("input[aria-label='اكتب الأمر']"); await v.fill(cmd); await v.press("Enter"); await p.waitForTimeout(700);
  console.log(cmd,"->",(await p.locator("body").innerText()).split("\n").filter(Boolean).slice(0,4).join(" | "));
}
await b.close();
