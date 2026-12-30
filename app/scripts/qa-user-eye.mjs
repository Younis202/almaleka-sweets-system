import { chromium } from "playwright";
import fs from "node:fs";
const out = "qa-out/user-eye";
fs.mkdirSync(out, { recursive: true });
const base = (process.env.BASE ?? "http://localhost:3123") + "";
const b = await chromium.launch();
const arD = {0:"٠",1:"١",2:"٢",3:"٣",4:"٤",5:"٥",6:"٦",7:"٧",8:"٨",9:"٩"};
const errs = [];

async function login(p, locale, code, pin) {
  await p.goto(`${base}/login`, { waitUntil: "networkidle" });
  await p.evaluate(l => { localStorage.setItem("almaleka-locale", l); sessionStorage.clear(); }, locale);
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill(code);
  for (const d of pin) await p.getByRole("button", { name: locale === "ar" ? arD[d] : d, exact: true }).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /دخول|Sign in|Log in|Login/ }).first().click();
  await p.waitForTimeout(5000);
}

// What the user's eye actually meets: reading load, choices, primary action, a11y basics
async function eye(p, name) {
  const m = await p.evaluate(() => {
    const vis = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden" && r.bottom > 0 && r.top < innerHeight; };
    const text = document.body.innerText || "";
    const words = text.split(/\s+/).filter(Boolean).length;
    const btns = [...document.querySelectorAll("button")].filter(vis);
    const iconOnly = btns.filter(x => !(x.innerText || "").trim());
    const iconNoLabel = iconOnly.filter(x => !x.getAttribute("aria-label") && !x.title).length;
    const inputs = [...document.querySelectorAll("input,select,textarea")].filter(vis);
    const inputNoLabel = inputs.filter(x => !x.getAttribute("aria-label") && !x.placeholder && !x.id).length;
    const headings = [...document.querySelectorAll("h1,h2,h3")].filter(vis).map(h => h.tagName + ":" + h.innerText.trim().slice(0, 40));
    let small = 0, touch = 0;
    for (const e of document.querySelectorAll("body *")) { if (!vis(e)) continue;
      const s = getComputedStyle(e);
      const own = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
      if (own && parseFloat(s.fontSize) < 16) small++;
      if (e.matches("button,input,select,textarea")) { const r = e.getBoundingClientRect(); if (r.height < 44 || r.width < 24) touch++; } }
    const navLabels = [...document.querySelectorAll("nav button[aria-label]")].map(x => x.getAttribute("aria-label"));
    const navVisibleWords = [...document.querySelectorAll("nav button")].filter(vis).map(x => (x.innerText || "").trim()).filter(Boolean);
    return { words, buttons: btns.length, iconOnly: iconOnly.length, iconNoLabel, inputs: inputs.length, inputNoLabel,
      headings, small, touch, overflowX: document.documentElement.scrollWidth - innerWidth, navLabels, navVisibleWords,
      title: document.title, lang: document.documentElement.lang, dir: document.documentElement.dir };
  });
  console.log(name, JSON.stringify(m));
  return m;
}

async function shot(p, name) { await p.screenshot({ path: `${out}/${name}.png` }); }

const roles = [
  ["owner", "owner", "123456"],
  ["manager", "admin", "222222"],
  ["factory", "factory", "3333"],
  ["cashier", "matafi1", "4444"],
];

for (const [role, code, pin] of roles) {
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
  const p = await ctx.newPage(); p.on("pageerror", e => errs.push(role + ":" + e.message));
  await login(p, "ar", code, pin);
  await shot(p, `ar-${role}-landing`); await eye(p, `ar-${role}-landing`);
  // voice panel as the user meets it
  const speak = p.getByRole("button", { name: "اتكلم", exact: true }).first();
  if (await speak.count()) {
    await speak.click(); await p.waitForTimeout(800);
    await shot(p, `ar-${role}-voice`); await eye(p, `ar-${role}-voice`);
    console.log(role, "voice panel text:", (await p.locator("body").innerText()).slice(0, 600).replace(/\n+/g, " | "));
    await p.keyboard.press("Escape"); await p.waitForTimeout(400);
  } else console.log(role, "NO SPEAK BUTTON on landing");
  await ctx.close();
}

// Cashier: count taps for the core sale, as a queue presses him
{
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
  const p = await ctx.newPage(); p.on("pageerror", e => errs.push("cashier-task:" + e.message));
  await login(p, "ar", "matafi1", "4444");
  let taps = 0;
  const plus = p.locator("button[aria-label*='ضيف'], button[aria-label*='أضف'], button[aria-label*='زود']").first();
  console.log("cashier plus buttons labelled:", await p.locator("button[aria-label]").evaluateAll(e => e.map(x => x.getAttribute("aria-label")).slice(0, 25)));
  await shot(p, "ar-cashier-pos-before");
  await ctx.close();
}

// Owner on a phone: he checks from outside, one hand
{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage(); p.on("pageerror", e => errs.push("owner-phone:" + e.message));
  await login(p, "ar", "owner", "123456");
  await shot(p, "ar-owner-phone-gate"); await eye(p, "ar-owner-phone-gate");
  const simple = p.getByRole("button", { name: /البسيط/ }).first();
  if (await simple.count()) { await simple.click(); await p.waitForTimeout(1200); }
  await shot(p, "ar-owner-phone-simple"); await eye(p, "ar-owner-phone-simple");
  await ctx.close();
}

// Factory on tablet-ish width, big hands
{
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  await login(p, "ar", "factory", "3333");
  await shot(p, "ar-factory-1280"); await eye(p, "ar-factory-1280");
  await ctx.close();
}

console.log("pageerrors", JSON.stringify(errs));
await b.close();
