import { chromium } from "playwright";
import fs from "node:fs";
const out = "qa-out/realistic-seed";
fs.mkdirSync(out, { recursive: true });
const base = (process.env.BASE ?? "http://localhost:3123") + "";
const arD = {0:"٠",1:"١",2:"٢",3:"٣",4:"٤",5:"٥",6:"٦",7:"٧",8:"٨",9:"٩"};
const b = await chromium.launch();
const report = { errors: [], screens: [] };
async function login(p, code, pin) {
  await p.goto(`${base}/login`, { waitUntil: "networkidle" });
  await p.evaluate(() => { localStorage.setItem("almaleka-locale", "ar"); sessionStorage.clear(); });
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill(code);
  for (const d of pin) await p.getByRole("button", { name: arD[d], exact: true }).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /دخول/ }).first().click();
  await p.waitForFunction(()=>!document.body.innerText.includes("بيتحقق")&&!document.body.innerText.includes("تسجيل الدخول"),null,{timeout:60000}).catch(()=>{});
  await p.waitForTimeout(900);
}
async function shot(p, name) {
  const m = await p.evaluate(() => ({
    overflowX: document.documentElement.scrollWidth - innerWidth,
    words: (document.body.innerText || "").split(/\s+/).filter(Boolean).length,
    demo: /بيانات تجريبية/.test(document.body.innerText),
  }));
  const text = (await p.locator("body").innerText()).replace(/\n+/g, " | ").slice(0, 700);
  report.screens.push({ name, ...m, text });
  console.log(name, JSON.stringify(m), "::", text.slice(0, 320));
  await p.screenshot({ path: `${out}/${name}.png` });
}
for (const [role, code, pin, gate] of [
  ["owner", "owner", "123456", true],
  ["manager", "admin", "222222", true],
  ["factory", "factory", "3333", false],
  ["cashier", "matafi1", "4444", false],
]) {
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push(`${role}: ${e.message}`));
  p.on("console", (msg) => { if (msg.type() === "error") report.errors.push(`${role} console: ${msg.text().slice(0, 160)}`); });
  await login(p, code, pin);
  await shot(p, `${role}-landing`);
  if (gate) {
    const simple = p.locator("button").filter({ hasText: /البسيط/ }).first();
    if (await simple.count()) { await simple.click(); await p.waitForTimeout(900); await shot(p, `${role}-simple`); }
    const full = p.getByRole("button", { name: /شوف كل حاجة/ }).first();
    if (await full.count()) { await full.click(); await p.waitForTimeout(900); }
  }
  const nav = p.locator("nav button[aria-label]");
  const labels = await nav.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  console.log(role, "nav=", labels.join(","));
  for (let i = 0; i < labels.length; i++) {
    if (["تبديل الثيم", "خروج", "English", "العربية"].includes(labels[i])) continue;
    await nav.nth(i).click(); await p.waitForTimeout(650);
    await shot(p, `${role}-${i}-${labels[i]}`);
  }
  await ctx.close();
}
fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
console.log("errors:", report.errors.length, report.errors.slice(0, 8));
await b.close();
