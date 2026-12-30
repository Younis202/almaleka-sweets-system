import {chromium} from 'playwright';import fs from 'node:fs';fs.mkdirSync('qa-out/ui64-final',{recursive:true});
const b=await chromium.launch();
async function login(p,user,pin){await p.goto('http://127.0.0.1:3123/login',{waitUntil:'networkidle'});await p.evaluate(()=>{localStorage.setItem('almaleka-locale','ar');document.cookie='almaleka-locale=ar;path=/';localStorage.setItem('almaleka-theme','light');sessionStorage.clear()});await p.reload({waitUntil:'networkidle'});
 await p.locator('button').filter({hasText:user}).first().click();await p.waitForTimeout(200);await p.locator('button').filter({hasText:/^دخول$/}).first().click();await p.waitForTimeout(6000);
 const full=p.locator('button').filter({hasText:/كل حاجة/}).last();if(await full.count()){await full.click().catch(()=>{});await p.waitForTimeout(6000)}}
let p=await b.newPage({viewport:{width:1440,height:900}});await login(p,'المدير');
await p.screenshot({path:'qa-out/ui64-final/debug.png'});console.log(await p.locator('body').innerText().then(x=>x.slice(0,500)));let nav=p.locator('nav.rail button[aria-label]');console.log('nav',await nav.count());await nav.nth(7).click();await p.waitForTimeout(800);await p.screenshot({path:'qa-out/ui64-final/messages-1440.png'});
await nav.nth(9).click();await p.waitForTimeout(800);await p.screenshot({path:'qa-out/ui64-final/accounting-1440.png'});
await nav.nth(10).click();await p.waitForTimeout(800);await p.screenshot({path:'qa-out/ui64-final/growth-1440.png'});
await nav.nth(11).click();await p.waitForTimeout(800);await p.screenshot({path:'qa-out/ui64-final/settings-1440.png'});await p.close();
p=await b.newPage({viewport:{width:360,height:740}});await login(p,'الكاشير');let t=p.locator('button.pos-tile:not([disabled])').first();if(await t.count())await t.click();await p.waitForTimeout(600);await p.screenshot({path:'qa-out/ui64-final/pos-360.png',fullPage:true});
await b.close();console.log('done')
