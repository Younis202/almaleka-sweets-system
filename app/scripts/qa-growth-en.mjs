import {chromium} from "playwright";
const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1920,height:1080}})).newPage();
await p.goto((process.env.BASE ?? "http://localhost:3123") + "/login",{waitUntil:"networkidle"});
await p.evaluate(()=>{localStorage.setItem("almaleka-locale","en");sessionStorage.clear()}); await p.reload({waitUntil:"networkidle"});
await p.locator("input").first().fill("owner");
for(const d of "123456") await p.getByRole("button",{name:d,exact:true}).click().catch(async()=>{await p.getByRole("button",{name:"٠١٢٣٤٥٦٧٨٩"[+d],exact:true}).click()});
console.log((await p.locator("body").innerText()).slice(0,500)); await p.locator("button").filter({hasText:/Login|دخول/}).first().click(); await p.waitForTimeout(2000);
console.log("GATE",(await p.locator("body").innerText()).replace(/\n+/g," | ").slice(0,400));
const gate=p.locator("button").filter({hasText:/Everything|Full|كل حاجة/}).first(); if(await gate.count()){await gate.click(); await p.waitForTimeout(900);}
console.log("NAV",await p.locator("nav button").evaluateAll(es=>es.map(e=>e.getAttribute("aria-label"))));
await p.locator("nav button").nth(10).click(); await p.waitForTimeout(900);
console.log((await p.locator("body").innerText()).replace(/\n+/g," | ").slice(0,700));
await p.screenshot({path:"qa-out/growth/05-people-en.png"});
await b.close();
