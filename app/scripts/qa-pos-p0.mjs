import { chromium } from "playwright";
const BASE = "http://localhost:3113";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
await page.goto(BASE + "/login", { waitUntil: "networkidle" }); await page.waitForTimeout(700);
await page.locator("input").first().fill("owner");
for (const d of ["١","٢","٣","٤","٥","٦"]) await page.getByRole("button", { name: d, exact: true }).click();
await page.waitForTimeout(500);
const lb = page.getByRole("button", { name: /دخول|تسجيل/ }); if (await lb.count()) await lb.first().click();
await page.waitForTimeout(2000); console.log("URL",page.url()); console.log((await page.locator("body").innerText()).slice(0,500));
await page.getByRole("button", { name: "الكاشير", exact: true }).first().click(); await page.waitForTimeout(600);
// add product + discount 10% (owner cap ok) + split
await page.locator("button").filter({ hasText: "بسبوسة" }).first().click(); await page.waitForTimeout(300);
await page.getByRole("button", { name: "١٠٪", exact: true }).click();
await page.getByRole("button", { name: /دفع مقسم/ }).click(); await page.waitForTimeout(300);
await page.screenshot({ path: "/home/hatch/workspace/almaleka/qa/p0-01-pos-split-discount.png" });
// hold it
await page.getByRole("button", { name: /علّق/ }).click(); await page.waitForTimeout(900);
await page.getByRole("button", { name: /معلقة/ }).click(); await page.waitForTimeout(500);
await page.screenshot({ path: "/home/hatch/workspace/almaleka/qa/p0-02-held.png" });
console.log("held count text", await page.locator("text=كمّلها").count());
// recall
if (await page.locator("text=كمّلها").count()) { await page.getByRole("button", { name: "كمّلها" }).first().click(); await page.waitForTimeout(900); }
// return mode
await page.getByRole("button", { name: "مرتجع", exact: true }).click(); await page.waitForTimeout(500);
await page.screenshot({ path: "/home/hatch/workspace/almaleka/qa/p0-03-return-list.png" });
const first = page.locator("button").filter({ hasText: "فاتورة-" }).first();
if (await first.count()) { await first.click(); await page.waitForTimeout(500);
  await page.screenshot({ path: "/home/hatch/workspace/almaleka/qa/p0-04-return-detail.png" }); }
const m = await page.evaluate(() => ({ scroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
  small: [...document.querySelectorAll("body *")].filter(el => el.children.length === 0 && el.textContent.trim() && parseFloat(getComputedStyle(el).fontSize) < 13).length }));
console.log(JSON.stringify(m));
await browser.close();
