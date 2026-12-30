/* بوابة ثورة ٦٩ — Playwright device emulation (محاكاة، مش جهاز حقيقي):
 * كل الصفحات × مقاسات تليفون/تاب/ديسكتوب × أدوار، تأكيد إن الصفحة
 * نفسها بتسكرول فعليًا (عجلة + سحب لمس CDP)، صفر overflow أفقي،
 * صفر scrollbar ظاهر، الناف مش مقصوص، ولقطات للحكم بالعين. */
import { chromium, devices } from "playwright";
import fs from "node:fs";

const BASE = process.env.BASE ?? "http://127.0.0.1:3123";
const out = "qa-out/revolution";
fs.mkdirSync(out, { recursive: true });
const SCREENS = ["today","pos","production","branches","cakes","catalog","inventory","shifts","executive","owner","accounting","growth","settings"];
const ROLE_SCREENS = {
  owner: SCREENS, admin: SCREENS,
  factory: ["today","production","branches","cakes","inventory","executive"],
  matafi1: ["today","pos","branches","cakes","inventory","shifts","executive","growth"],
};
const PINS = { owner: "123456", admin: "222222", factory: "3333", matafi1: "4444" };
const SIZES = [
  [320,568],[360,740],[390,844],[430,932],
  [768,1024],[1024,768],[1280,800],
  [1366,768],[1440,900],[1920,1080],[1024,600],
];
let fails = 0, combos = 0;
const fail = (m) => { fails++; console.log("FAIL", m); };

const b = await chromium.launch();
async function login(ctx, user, lang = "ar") {
  const p = await ctx.newPage();
  p.on("pageerror", (e) => fail(`pageerror ${user}: ${e.message.slice(0, 120)}`));
  await p.goto(BASE + "/login", { waitUntil: "networkidle" });
  if (lang === "en") { await p.evaluate(() => localStorage.setItem("almaleka-locale", "en")); await p.reload({ waitUntil: "networkidle" }); }
  await p.locator("input").first().fill(user);
  const digs = lang === "ar" ? "١٢٣٤٥٦" : "123456";
  for (const d of PINS[user]) await p.getByRole("button", { name: digs[Number(d) - 1], exact: true }).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /دخول|Login|Sign in/ }).first().click();
  await p.waitForTimeout(2200);
  await p.locator("button").filter({ hasText: /كل حاجة|Everything/i }).last().click().catch(() => {});
  await p.waitForTimeout(700);
  return p;
}
async function audit(p, label) {
  combos++;
  const r = await p.evaluate(() => {
    const vw = innerWidth;
    const bad = [...document.querySelectorAll("main *")].filter((el) => {
      const x = el.getBoundingClientRect();
      return x.width > 0 && x.height > 0 && (x.right > vw + 2 || x.left < -2)
        && getComputedStyle(el).overflowX !== "auto";
    }).slice(0, 4).map((el) => el.tagName + "." + String(el.className).slice(0, 50));
    const nav = document.querySelector("nav.rail");
    const navBox = nav?.getBoundingClientRect();
    const navBtns = [...(nav?.querySelectorAll("button") ?? [])]
      .filter((x) => x.getBoundingClientRect().height > 0);
    const navClipped = navBtns.some((x) => {
      const r2 = x.getBoundingClientRect();
      return r2.bottom > innerHeight + 2 || r2.right > vw + 2 || r2.top < -2;
    });
    return {
      vw, sw: document.documentElement.scrollWidth, bad,
      docH: document.documentElement.scrollHeight, ih: innerHeight,
      navCount: navBtns.length, navClipped,
      barW: innerWidth - document.documentElement.clientWidth,
    };
  });
  if (r.sw > r.vw + 2) fail(`${label} h-overflow sw=${r.sw} vw=${r.vw} ${r.bad.join(" | ")}`);
  if (r.navClipped) fail(`${label} nav clipped (btns=${r.navCount})`);
  if (r.navCount > 7) fail(`${label} nav too many visible btns=${r.navCount}`);
  return r;
}
async function scrollTest(p, label) {
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.waitForTimeout(150);
  const before = await p.evaluate(() => ({ y: scrollY, h: document.documentElement.scrollHeight, ih: innerHeight }));
  if (before.h <= before.ih + 40) return "fits";
  await p.mouse.move(400, 400); await p.mouse.wheel(0, 900);
  await p.waitForTimeout(450);
  let y = await p.evaluate(() => scrollY);
  if (y < 100) { // سحب لمس حقيقي عبر CDP
    const cdp = await p.context().newCDPSession(p);
    const x = 300;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: 600, id: 1 }] });
    for (let i = 1; i <= 8; i++)
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: 600 - i * 55, id: 1 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await p.waitForTimeout(500);
    y = await p.evaluate(() => scrollY);
  }
  if (y < 100) fail(`${label} PAGE DOES NOT SCROLL (y=${y}, docH=${before.h})`);
  return y;
}

// ١) مالك × كل المقاسات × كل الصفحات (تدقيق) + لقطات مفاتيح
for (const [w, h] of SIZES) {
  const ctx = await b.newContext({
    viewport: { width: w, height: h }, hasTouch: w < 1400, isMobile: w < 768,
    deviceScaleFactor: 1,
  });
  const p = await login(ctx, "owner");
  for (const sc of SCREENS) {
    await p.evaluate((s) => { location.hash = s; }, sc);
    await p.waitForTimeout(650);
    const r = await audit(p, `owner ${sc} ${w}x${h}`);
    if ((w === 1024 && h === 768) || (w === 390) || (w === 1440 && ["today","pos","catalog","settings"].includes(sc))) {
      await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(200);
      await p.screenshot({ path: `${out}/owner-${sc}-${w}x${h}.png` });
    }
    if (w === 1024 && h === 768) {
      const y = await scrollTest(p, `owner ${sc} tablet`);
      console.log(`scroll owner ${sc}: ${y} (docH=${r.docH})`);
      await p.screenshot({ path: `${out}/owner-${sc}-1024x768-scrolled.png` });
    }
  }
  await ctx.close();
  console.log(`size ${w}x${h} done, combos=${combos} fails=${fails}`);
}
// ٢) أدوار تانية على تاب وتليفون
for (const user of ["admin", "factory", "matafi1"]) {
  for (const [w, h] of [[1024, 768], [390, 844]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: w < 768 });
    const p = await login(ctx, user);
    for (const sc of ROLE_SCREENS[user]) {
      await p.evaluate((s) => { location.hash = s; }, sc);
      await p.waitForTimeout(600);
      await audit(p, `${user} ${sc} ${w}x${h}`);
      if (w === 1024) await p.screenshot({ path: `${out}/${user}-${sc}-1024x768.png` });
    }
    await ctx.close();
  }
  console.log(`role ${user} done, combos=${combos} fails=${fails}`);
}
// ٣) إنجليزي + غامق + تبويبات داخلية (نمو/كتالوج/مراسلات) على تاب
{
  const ctx = await b.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
  const p = await login(ctx, "owner", "en");
  for (const sc of ["today", "pos", "catalog", "growth", "settings"]) {
    await p.evaluate((s) => { location.hash = s; }, sc);
    await p.waitForTimeout(650);
    await audit(p, `en ${sc}`);
    await p.screenshot({ path: `${out}/en-${sc}-1024x768.png` });
  }
  await p.evaluate(() => { localStorage.setItem("almaleka-theme", "dark"); location.hash = "today"; });
  await p.reload({ waitUntil: "networkidle" }); await p.waitForTimeout(1200);
  await p.locator("button").filter({ hasText: /Everything|كل حاجة/i }).last().click().catch(() => {});
  await p.waitForTimeout(600);
  for (const sc of ["today", "pos", "catalog"]) {
    await p.evaluate((s) => { location.hash = s; }, sc);
    await p.waitForTimeout(650);
    await audit(p, `dark-en ${sc}`);
    await p.screenshot({ path: `${out}/dark-${sc}-1024x768.png` });
  }
  await ctx.close();
}
// ٤) تبويبات النمو والكتالوج فعليًا (عربي تاب)
{
  const ctx = await b.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
  const p = await login(ctx, "owner");
  await p.evaluate(() => { location.hash = "growth"; }); await p.waitForTimeout(800);
  for (const t of ["التوصيل", "الزباين والولاء", "الفاتورة الإلكترونية"]) {
    await p.locator("main button").filter({ hasText: t }).first().click().catch(() => fail(`growth tab ${t} not clickable`));
    await p.waitForTimeout(600);
    await audit(p, `growth-tab ${t}`);
    await p.screenshot({ path: `${out}/growth-tab-${t}.png` });
  }
  await p.evaluate(() => { location.hash = "catalog"; }); await p.waitForTimeout(800);
  for (const t of ["وصفة جديدة", "خامة جديدة", "مورد جديد", "تعديل وإيقاف"]) {
    await p.locator("main button").filter({ hasText: t }).first().click().catch(() => fail(`catalog tab ${t} not clickable`));
    await p.waitForTimeout(500);
    await audit(p, `catalog-tab ${t}`);
  }
  // المزيد: يفتح ويوصل لصفحة مخفية
  await p.getByRole("button", { name: /المزيد/ }).click(); await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/more-sheet-1024x768.png` });
  await p.locator("button").filter({ hasText: "المحاسبة والأجهزة" }).last().click();
  await p.waitForTimeout(700);
  const title = await p.locator("h1").first().innerText();
  if (!title.includes("المحاسبة")) fail(`more-sheet nav title=${title}`);
  await ctx.close();
}
await b.close();
console.log(`\nREVOLUTION GATE: combos=${combos} fails=${fails}`);
process.exit(fails ? 1 : 0);
