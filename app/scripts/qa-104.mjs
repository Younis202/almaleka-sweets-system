// QA ١٠٣ — layout: كل الصفحات إنجليزي + عربي مقارنة + أدوار.
// الاستخدام: node scripts/qa-104.mjs [outDir] [en|ar|all]
import { chromium } from "playwright";
import fs from "node:fs";
const BASE = "http://127.0.0.1:3123";
const out = process.argv[2] || "/home/hatch/workspace/almaleka/qa-104";
const mode = process.argv[3] || "all";
fs.mkdirSync(out, { recursive: true });
const PAGES = [["today","/today"],["simple","/simple"],["pos","/pos"],["cakes","/cakes"],
 ["shifts","/shifts"],["messages","/messages"],["production","/production"],["branches","/branches"],
 ["inventory","/inventory"],["catalog","/catalog"],["owner","/owner"],["accounting","/accounting"],
 ["people","/people"],["settings","/settings"]];
const report = [];
const b = await chromium.launch();
async function go(p, url) {
  for (let i = 0; i < 3; i++) {
    try { await p.goto(url, { waitUntil: "domcontentloaded" }); return; }
    catch (e) { if (!/interrupted/.test(e.message) || i === 2) throw e; await p.waitForTimeout(700); }
  }
}
async function login(user, pin, locale, w = 1920, h = 1080) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  await ctx.addCookies([{ name: "almaleka-locale", value: locale, url: BASE }]);
  await ctx.addInitScript((l) => localStorage.setItem("almaleka-locale", l), locale);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.push({ label: "pageerror", error: e.message.slice(0, 200) }));
  await go(p, BASE + "/login"); await p.waitForTimeout(2600);
  await p.locator("input").first().fill(user); await p.waitForTimeout(400);
  if ((await p.locator("input").first().inputValue()) !== user) {
    await p.waitForTimeout(600); await p.locator("input").first().fill(user);
    await p.waitForTimeout(400);
  }
  const digs = "١٢٣٤٥٦٧٨٩٠";
  const btn = p.locator("button").filter({ hasText: /دخول|Sign in|Log in|Login/ }).first();
  for (let attempt = 0; attempt < 3 && !(await btn.isEnabled().catch(() => false)); attempt++) {
    for (const d of pin) {
      const name = locale === "en" ? d : digs[Number(d) - 1] || "٠";
      await p.getByRole("button", { name, exact: true }).click().catch(async () => {
        await p.getByRole("button", { name: digs[Number(d) - 1] || "٠", exact: true }).click();
      });
      await p.waitForTimeout(60);
    }
    await p.waitForTimeout(350);
  }
  await btn.click({ timeout: 10000 });
  await p.waitForTimeout(1400);
  await p.locator("button").filter({ hasText: /كل حاجة|Everything/ }).last().click().catch(() => {});
  await p.waitForTimeout(600);
  return [ctx, p];
}
async function metrics(p, label) {
  const r = await p.evaluate(() => {
    const fam = (sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).fontFamily : null;
    };
    const fonts = {
      body: fam("body"), h1: fam("h1"), h2: fam("h2"), button: fam("button"),
      input: fam("input"), table: fam("table"), stat: fam(".stat b"),
      code: fam("code,[data-code]"), display: fam(".display"),
    };
    const loaded = [...document.fonts].map((f) => `${f.family}:${f.status}`);
    const h1 = document.querySelector("h1")?.getBoundingClientRect();
    const main = document.querySelector("main")?.getBoundingClientRect();
    const firstCard = document.querySelector("main .card, main section")?.getBoundingClientRect();
    return { sw: document.documentElement.scrollWidth, vw: innerWidth,
      h1Top: h1 ? Math.round(h1.top + scrollY) : null,
      mainTop: main ? Math.round(main.top + scrollY) : null,
      mainW: main ? Math.round(main.width) : null,
      firstCardW: firstCard ? Math.round(firstCard.width) : null,
      simpleRatio: main && firstCard ? +(firstCard.width / main.width).toFixed(2) : null,
      lang: document.documentElement.lang, dir: document.documentElement.dir,
      fonts, loaded: [...new Set(loaded)] };
  });
  const overflow = r.sw > r.vw + 2;
  report.push({ label, ...r, overflow });
  fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
  console.log(label, r.lang, r.dir, overflow ? "OVERFLOW" : "ok", "| h1:", r.fonts.h1, "| body:", r.fonts.body);
  return r;
}
if (mode === "en" || mode === "all") {
  const [ctx, p] = await login("owner", "123456", "en");
  for (const [name, path] of PAGES) {
    await go(p, BASE + path); await p.waitForTimeout(1900);
    await metrics(p, `en/${name}`);
    await p.screenshot({ path: `${out}/en-${name}.png` });
  }
  // صوت إنجليزي
  await go(p, BASE + "/today"); await p.waitForTimeout(800);
  await p.evaluate(() => document.querySelectorAll("nextjs-portal").forEach((e) => e.remove()));
  const voiceBtn = p.locator("button").filter({ hasText: /Speak|Voice|Ask/ }).first();
  if (await voiceBtn.count()) {
    await voiceBtn.click().catch(() => {}); await p.waitForTimeout(700);
    await metrics(p, "en/state-voice");
    await p.screenshot({ path: `${out}/en-state-voice.png` });
    await p.keyboard.press("Escape");
  }
  await ctx.close();
  // أدوار: مدير/مصنع/كاشير إنجليزي
  for (const [role, user, pin, path] of [
    ["manager", "admin", "222222", "/today"],
    ["factory", "factory", "3333", "/production"],
    ["cashier", "matafi1", "4444", "/pos"],
  ]) {
    const [c, rp] = await login(user, pin, "en");
    await go(rp, BASE + path); await rp.waitForTimeout(850);
    await metrics(rp, `en/role-${role}`);
    await rp.screenshot({ path: `${out}/en-role-${role}.png` });
    await c.close();
  }
  // موبايل إنجليزي
  const [mctx, mp] = await login("owner", "123456", "en", 390, 844);
  for (const [name, path] of [["today", "/today"], ["pos", "/pos"], ["inventory", "/inventory"]]) {
    await go(mp, BASE + path); await mp.waitForTimeout(800);
    await metrics(mp, `en/390-${name}`);
    await mp.screenshot({ path: `${out}/en-390-${name}.png` });
  }
  await mctx.close();
}
if (mode === "ar" || mode === "all") {
  const [ctx, p] = await login("owner", "123456", "ar");
  await go(p, BASE + "/gate"); await p.waitForTimeout(1200);
  await metrics(p, "ar/gate"); await p.screenshot({ path: `${out}/ar-gate.png` });
  for (const [name, path] of PAGES) {
    await go(p, BASE + path); await p.waitForTimeout(1900);
    await metrics(p, `ar/${name}`);
    await p.screenshot({ path: `${out}/ar-${name}.png` });
  }
  await ctx.close();
  const [mctx, mp] = await login("owner", "123456", "ar", 390, 844);
  for (const [name, path] of [["gate","/gate"],["simple","/simple"],["today","/today"],["pos","/pos"]]) {
    await go(mp, BASE + path); await mp.waitForTimeout(1100);
    await metrics(mp, `ar/390-${name}`);
    await mp.screenshot({ path: `${out}/ar-390-${name}.png` });
  }
  await mctx.close();
}
fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
const bad = report.filter((r) => r.overflow || r.error);
console.log("QA104 measures", report.length, "overflow/pageerror", bad.length);
await b.close();
process.exit(bad.length ? 1 : 0);
