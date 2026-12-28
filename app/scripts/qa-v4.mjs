import { chromium } from "playwright";
const BASE = process.env.BASE ?? "http://localhost:3111";
const screens = [
  ["حالة اليوم", "v4-01-today"], ["الكاشير", "v4-02-pos"],
  ["الإنتاج والوصفات", "v4-03-production"], ["الفروع والتحويلات", "v4-04-branches"],
  ["طلبات التورت", "v4-05-cakes"], ["المخزون والصلاحية", "v4-06-inventory"],
  ["الورديات والقفل", "v4-07-shifts"], ["تقارير المالك", "v4-08-owner"],
  ["الإعدادات والمستخدمون", "v4-09-settings"],
];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(800);
await page.screenshot({ path: "/home/hatch/workspace/almaleka/qa/v4-00-login.png" });
console.log("login url:", page.url());
// دخول المالك بالرقم التجريبي ١٢٣٤
for (const d of ["١", "٢", "٣", "٤"]) await page.getByRole("button", { name: d, exact: true }).click();
await page.waitForTimeout(1800);
console.log("after login url:", page.url());
for (const [label, file] of screens) {
  await page.getByRole("button", { name: label, exact: true }).first().click();
  await page.waitForTimeout(550);
  const m = await page.evaluate(() => ({
    doc: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
    smallText: [...document.querySelectorAll("body *")]
      .filter((el) => el.children.length === 0 && el.textContent.trim() && parseFloat(getComputedStyle(el).fontSize) < 13).length,
  }));
  await page.screenshot({ path: `/home/hatch/workspace/almaleka/qa/${file}.png` });
  console.log(file, JSON.stringify(m));
}
// دخان تفاعلي: بيع حقيقي من الكاشير
await page.getByRole("button", { name: "الكاشير", exact: true }).click();
await page.waitForTimeout(400);
await page.getByRole("button", { name: /بسبوسة سمن بلدي/ }).first().click();
await page.getByRole("button", { name: "٥٠٠ ج" }).click();
await page.getByRole("button", { name: "إتمام البيع" }).click();
await page.waitForTimeout(1500);
console.log("pos done visible:", await page.locator("text=اتسجلت الفاتورة").count());
await page.screenshot({ path: "/home/hatch/workspace/almaleka/qa/v4-10-pos-done.png" });
// أوفلاين: قطع الشبكة وبيع تاني
await page.getByRole("button", { name: "فاتورة جديدة" }).click();
const ctx = page.context();
await ctx.setOffline(true);
await page.getByRole("button", { name: /جاتوه شوكولاتة/ }).first().click();
await page.getByRole("button", { name: "إتمام البيع" }).click();
await page.waitForTimeout(1200);
console.log("offline saved visible:", await page.locator("text=اتحفظت أوفلاين").count());
await page.screenshot({ path: "/home/hatch/workspace/almaleka/qa/v4-11-pos-offline.png" });
await ctx.setOffline(false);
await page.waitForTimeout(2500);
console.log("queue after reconnect:", await page.locator("text=مستنية مزامنة").count());
await browser.close();
