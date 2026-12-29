import { chromium } from "playwright";
import fs from "node:fs";
const tag = process.argv[2] || "after";
const out = `/home/hatch/workspace/almaleka/qa/sweep-${tag}`;
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch();
async function login(p, lang, role = "المالك") {
  await p.goto("http://localhost:3123/login", { waitUntil: "networkidle" });
  await p.evaluate((l) => { localStorage.setItem("almaleka-locale", l); sessionStorage.clear(); }, lang);
  await p.reload({ waitUntil: "networkidle" });
  await p.screenshot({ path: `${out}/login-${lang}.png` });
  const names = { "المالك": /المالك|Owner/, "الكاشير": /الكاشير|Cashier/, "المصنع": /المصنع|Factory/, "المدير": /المدير|Manager/ };
  await p.locator("button").filter({ hasText: names[role] }).first().click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /^(دخول|Login|Sign in)$/ }).first().click();
  await p.waitForTimeout(3200);
}
const audit = async (p, label) => {
  const r = await p.evaluate(() => {
    const vw = innerWidth;
    const bad = [...document.querySelectorAll("body *")].filter((el) => { const x = el.getBoundingClientRect(); return x.width > 0 && x.height > 0 && (x.right > vw + 2 || x.left < -2); }).slice(0, 4).map((el) => el.tagName + " " + (el.textContent || "").trim().slice(0, 30));
    const smallTouch = [...document.querySelectorAll("button,input,select")].filter((el) => { const x = el.getBoundingClientRect(); return x.height > 0 && x.width > 0 && x.height < 43; }).length;
    const smallText = [...document.querySelectorAll("body *")].filter((el) => el.children.length === 0 && (el.textContent || "").trim() && parseFloat(getComputedStyle(el).fontSize) < 15.5 && el.getBoundingClientRect().width > 0).length;
    return { vw, bad, smallTouch, smallText };
  });
  console.log(label, JSON.stringify(r));
};
for (const lang of ["ar", "en"]) {
  const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  p.on("pageerror", (e) => console.log("ERR", lang, e.message));
  await login(p, lang);
  await audit(p, `gate-${lang}`); await p.screenshot({ path: `${out}/gate-${lang}.png` });
  await p.locator("button").filter({ hasText: /البسيط|Simple/ }).first().click().catch(() => {});
  await p.waitForTimeout(900); await p.screenshot({ path: `${out}/simple-${lang}.png` });
  await p.locator("button").filter({ hasText: /اتكلم|Speak/ }).first().click().catch(() => {});
  await p.waitForTimeout(800); await p.screenshot({ path: `${out}/voice-${lang}.png` });
  await p.keyboard.press("Escape"); await p.waitForTimeout(400);
  await p.locator("button").filter({ hasText: /كل حاجة|Everything|See everything/ }).last().click().catch(() => {});
  await p.waitForTimeout(900);
  const nav = p.locator("nav button[aria-label]");
  const n = Math.min(12, await nav.count()); console.log(lang, "nav", n);
  for (let i = 0; i < n; i++) {
    const label = await nav.nth(i).getAttribute("aria-label");
    await nav.nth(i).click(); await p.waitForTimeout(700);
    await audit(p, `screen${i}-${lang} ${label}`);
    await p.screenshot({ path: `${out}/screen${String(i).padStart(2, "0")}-${lang}.png` });
    if (i === 1) { // POS states
      const tile = p.locator("button.pos-tile:not([disabled])").first();
      if (await tile.count()) { await tile.click(); await p.waitForTimeout(500); }
      const tile2 = p.locator("button.pos-tile:not([disabled])").nth(2);
      if (await tile2.count()) { await tile2.click(); await p.waitForTimeout(500); }
      await audit(p, `pos-cart-${lang}`); await p.screenshot({ path: `${out}/pos-cart-${lang}.png` });
      await p.locator("button").filter({ hasText: /شرقي|Oriental/ }).first().click().catch(() => {});
      await p.waitForTimeout(500); await p.screenshot({ path: `${out}/pos-cat-${lang}.png` });
      await p.locator("button.seg-btn").filter({ hasText: /معلقة|Held/ }).first().click().catch(() => {});
      await p.waitForTimeout(500); await p.screenshot({ path: `${out}/pos-held-${lang}.png` });
      await p.locator("button.seg-btn").filter({ hasText: /مرتجع|Return/ }).first().click().catch(() => {});
      await p.waitForTimeout(500); await p.screenshot({ path: `${out}/pos-return-${lang}.png` });
    }
    if (i === 10) { // growth tabs
      for (const [name, re] of [["delivery", /التوصيل|Delivery/], ["loyalty", /الولاء|Loyalty/], ["eta", /الفاتورة الإلكترونية|E-invoice/]]) {
        await p.locator("button").filter({ hasText: re }).first().click().catch(() => {});
        await p.waitForTimeout(600); await audit(p, `growth-${name}-${lang}`);
        await p.screenshot({ path: `${out}/growth-${name}-${lang}.png` });
      }
    }
  }
  await p.close();
  for (const [w, h] of [[1440, 900], [1024, 768], [390, 844]]) {
    const q = await b.newPage({ viewport: { width: w, height: h } });
    q.on("pageerror", (e) => console.log("ERR", lang, w, e.message));
    await login(q, lang, "الكاشير");
    await q.waitForTimeout(600); await audit(q, `cashier-pos-${lang}-${w}`);
    await q.screenshot({ path: `${out}/cashier-pos-${lang}-${w}.png` });
    const t = q.locator("button.pos-tile:not([disabled])").first();
    if (await t.count()) { await t.click(); await q.waitForTimeout(500); }
    await audit(q, `cashier-cart-${lang}-${w}`);
    await q.screenshot({ path: `${out}/cashier-cart-${lang}-${w}.png` });
    await q.close();
  }
}
await b.close();
console.log("done", out);
