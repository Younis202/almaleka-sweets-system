import { chromium } from "playwright";
const screens = [["حالة اليوم","v3-01-today"],["الكاشير","v3-02-pos"],["الإنتاج والوصفات","v3-03-production"],["الفروع والتحويلات","v3-04-branches"],["طلبات التورت","v3-05-cakes"],["تقارير المالك","v3-06-owner"]];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on("pageerror", e => console.log("PAGEERROR", e.message));
await page.goto((process.env.BASE ?? "http://localhost:3123") + "", { waitUntil: "networkidle" });
await page.waitForTimeout(1800);
for (const [label, file] of screens) {
  await page.getByRole("button", { name: label, exact: true }).first().click();
  await page.waitForTimeout(450);
  const m = await page.evaluate(() => ({
    doc: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
    smallText: [...document.querySelectorAll("body *")].filter(el => el.children.length === 0 && el.textContent.trim() && parseFloat(getComputedStyle(el).fontSize) < 13).length,
  }));
  await page.screenshot({ path: `qa-out/${file}.png` });
  console.log(file, JSON.stringify(m));
}
// interaction smoke
await page.getByRole("button", { name: "الكاشير", exact: true }).click();
await page.getByRole("button", { name: /كنافة بالقشطة/ }).first().click();
console.log("pos total after add:", await page.locator("text=الإجمالي").locator("..").innerText());
await page.getByRole("button", { name: "الإنتاج والوصفات", exact: true }).click();
await page.getByRole("button", { name: "زوّد التشغيلات" }).click();
console.log("production calc ok");
await page.getByRole("button", { name: "الفروع والتحويلات", exact: true }).click();
await page.getByRole("button", { name: "اعتماد وإرسال" }).click();
console.log("transfer approved:", await page.locator("text=اتعتمد واتحرّك").count());
await page.getByRole("button", { name: "طلبات التورت", exact: true }).click();
await page.getByRole("button", { name: "ابدأ التحضير" }).first().click();
console.log("cake advanced ok");
await browser.close();
