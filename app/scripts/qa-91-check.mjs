// تحقق مستهدف ٩١: قلب التقويم لفوق + قص موبايل + بقايا إنجليزي.
import { chromium } from "playwright";
const BASE = "http://127.0.0.1:3123";
const out = "/home/hatch/workspace/almaleka/qa-91";
const b = await chromium.launch();
async function login(w, h) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login", { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(1500);
  await p.locator("input").first().fill("owner");
  const digs = "١٢٣٤٥٦";
  for (const d of "123456") await p.getByRole("button", { name: digs[Number(d) - 1], exact: true }).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /دخول/ }).first().click();
  await p.waitForTimeout(2200);
  await p.locator("button").filter({ hasText: /كل حاجة/ }).last().click().catch(() => {});
  await p.waitForTimeout(700);
  return [ctx, p];
}
const [ctx, p] = await login(1920, 1080);
await p.goto(BASE + "/cakes", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(1000);
const dt = p.getByRole("button", { name: "ميعاد الاستلام" }).first();
await dt.scrollIntoViewIfNeeded(); await dt.click(); await p.waitForTimeout(600);
const box = await p.locator("[role=dialog]").first().boundingBox();
console.log("datetime dialog box", JSON.stringify(box), "viewport 1920x1080");
await p.screenshot({ path: `${out}/state-datetime-picker.png` });
await p.keyboard.press("Escape");
// إنجليزي: صفحات البقايا
await p.goto(BASE + "/today", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(800);
await p.getByRole("button", { name: "English" }).first().click().catch(() => {});
await p.waitForTimeout(1600);
for (const [name, path] of [["today", "/today"], ["people", "/people"], ["catalog", "/catalog"], ["accounting", "/accounting"]]) {
  await p.goto(BASE + path, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(1900);
  const left = await p.evaluate(() => {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode, par = n.parentElement;
      if (!par || par.closest("[data-no-i18n]")) continue;
      const st = getComputedStyle(par);
      if (st.display === "none" || st.visibility === "hidden") continue;
      const t = n.textContent.trim();
      if (t && /[\u0600-\u06FF]/.test(t)) out.push(t.slice(0, 80));
    }
    return [...new Set(out)];
  });
  console.log("en-arabic", name, left.length, left.join(" | "));
}
await ctx.close();
const [ctx2, p2] = await login(390, 844);
await p2.goto(BASE + "/today", { waitUntil: "domcontentloaded" }); await p2.waitForTimeout(1000);
const trunc = await p2.evaluate(() => [...document.querySelectorAll("main *")]
  .filter((el) => {
    const s = getComputedStyle(el);
    return el.scrollWidth > el.clientWidth + 2 && s.overflowX === "hidden"
      && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  }).map((el) => el.textContent.trim().slice(0, 60)));
console.log("mobile-today trunc", JSON.stringify(trunc));
await p2.screenshot({ path: `${out}/mobile-today.png` });
await ctx2.close(); await b.close();
