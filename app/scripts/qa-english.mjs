import { chromium } from "playwright";
import fs from "node:fs";
fs.mkdirSync("/home/hatch/workspace/almaleka/qa/english", { recursive: true });
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
p.on("pageerror", (e) => console.log("ERR", e.message));
const audit = async (label) => console.log(label, JSON.stringify(await p.evaluate(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const leaves = [...document.querySelectorAll("body *")].filter((el) => vis(el) && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
  const arabic = leaves.map((el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(" "))
    .filter((t) => /[\u0600-\u06FF]/.test(t));
  return {
    dir: document.documentElement.dir, lang: document.documentElement.lang,
    scroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
    small: leaves.filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16).length,
    touch: [...document.querySelectorAll("button,input,select")].filter(vis).filter((el) => el.getBoundingClientRect().height < 44).length,
    arabicLeft: [...new Set(arabic)].slice(0, 12),
  };
})));
const shot = async (n) => { await audit(n); await p.screenshot({ path: `/home/hatch/workspace/almaleka/qa/english/${n}.png` }); };

await p.goto("http://localhost:3123/login", { waitUntil: "networkidle" });
await p.evaluate(() => localStorage.removeItem("almaleka-locale"));
await p.reload({ waitUntil: "networkidle" });
await p.getByRole("button", { name: "English" }).click();
await p.waitForTimeout(250);
await shot("00-loader");
await p.waitForTimeout(1200);
await shot("01-login-en");
await p.locator("input").first().fill("owner");
for (const d of ["1", "2", "3", "4", "5", "6"]) await p.getByRole("button", { name: d, exact: true }).click();
await p.waitForTimeout(400);
await p.getByRole("button", { name: /Sign in|Login|Enter/ }).first().click();
await p.waitForTimeout(3000);
await shot("02-gate-en");
await p.locator("button").filter({ hasText: "Simple" }).first().click();
await p.waitForTimeout(800);
await shot("03-simple-en");
await p.locator("button").filter({ hasText: /everything|full/i }).first().click().catch(async () => {
  await p.evaluate(() => localStorage.setItem("almaleka-locale", "en"));
});
await p.waitForTimeout(800);
const screens = [["Today", "04-today-en"], ["Cashier", "05-pos-en"], ["Production", "06-production-en"],
  ["Branches", "07-branches-en"], ["Cake", "08-cakes-en"], ["Stock", "09-inventory-en"],
  ["Shifts", "10-shifts-en"], ["Messages", "11-messages-en"], ["Owner", "12-owner-en"],
  ["Accounting", "13-accounting-en"], ["Settings", "14-settings-en"]];
for (const [label, name] of screens) {
  const btn = p.locator("nav button").filter({ has: p.locator("svg") });
  const titles = await p.evaluate(() => [...document.querySelectorAll("nav button")].map((x) => x.getAttribute("aria-label")));
  const idx = titles.findIndex((t) => t && t.toLowerCase().includes(label.toLowerCase()));
  if (idx < 0) { console.log("NAV MISSING", label, titles); continue; }
  await btn.nth(idx).click();
  await p.waitForTimeout(700);
  if (name === "05-pos-en") {
    const tiles = p.locator("main button").filter({ hasText: /Balance|Remaining/i });
    for (let i = 0; i < Math.min(3, await tiles.count()); i++) { await tiles.nth(i).click(); await p.waitForTimeout(250); }
  }
  await shot(name);
}
await p.locator("button").filter({ hasText: /Talk|Speak/ }).first().click();
await p.waitForTimeout(800);
await shot("15-voice-en");
await b.close();
