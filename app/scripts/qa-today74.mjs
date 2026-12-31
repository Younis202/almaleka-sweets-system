/* بوابة حالة اليوم ٧٤ — مالك: اللوحات المعتمدة + مربط الفرس.
 * عنوان يمشي مع السكرول، بحث/صوت ثابتان، صفر كلام تفسيري،
 * صفر overflow، الناف ٧٣ سليم. محاكاة Playwright مش جهاز حقيقي. */
import { chromium } from "playwright";
import fs from "node:fs";

const BASE = process.env.BASE ?? "http://127.0.0.1:3123";
const TAG = process.env.TAG ?? "after";
const out = `qa-out/today74-${TAG}`;
fs.mkdirSync(out, { recursive: true });
let fails = 0;
const fail = (m) => { fails++; console.log("FAIL", m); };

const b = await chromium.launch();
async function login(ctx, lang = "ar", theme = "light") {
  const p = await ctx.newPage();
  p.on("pageerror", (e) => fail(`pageerror: ${e.message.slice(0, 140)}`));
  p.on("console", (m) => { if (/hydration/i.test(m.text())) fail(`hydration: ${m.text().slice(0, 140)}`); });
  await p.goto(BASE + "/login", { waitUntil: "networkidle" });
  await p.evaluate(([l, t]) => {
    localStorage.setItem("almaleka-locale", l);
    localStorage.setItem("almaleka-theme", t);
    sessionStorage.setItem("almaleka-entry", "full");
    sessionStorage.setItem("almaleka-screen", "today");
  }, [lang, theme]);
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill("owner");
  const digs = lang === "ar" ? "١٢٣٤٥٦" : "123456";
  for (const d of "123456") await p.getByRole("button", { name: digs[Number(d) - 1], exact: true }).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /دخول|Login|Sign in/ }).first().click();
  await p.waitForTimeout(2200);
  await p.locator("button").filter({ hasText: /كل حاجة|Everything/i }).last().click().catch(() => {});
  await p.waitForTimeout(900);
  return p;
}

const FILLER = ["الخلاصة قبل", "القرار أولًا", "كل سطر له فعل", "مخاطر قبل ما تحصل",
  "التفاصيل كاملة بس", "ثقة محدودة", "من ٨ ص لحد ٨ م", "مفيش خطة متلفقة",
  "ليه؟ شوف التفاصيل", "محتاج تصرف دلوقتي", "طلبات التورت حسب الحالة",
  "مخزون هيبات قبل ما يتباع", "لسه مفيش بيع النهاردة — امبارح كان"];

async function audit(p, label, w) {
  const r = await p.evaluate((filler) => {
    const de = document.documentElement;
    const text = document.querySelector("main")?.innerText ?? "";
    return {
      overflowX: de.scrollWidth - innerWidth,
      filler: filler.filter((f) => text.includes(f)),
      scrollH: de.scrollHeight, ih: innerHeight,
    };
  }, FILLER);
  console.log(`${label}: overflowX=${r.overflowX} scrollH=${r.scrollH} ih=${r.ih} filler=${JSON.stringify(r.filler)}`);
  if (r.overflowX > 1) fail(`${label} horizontal overflow ${r.overflowX}`);
  if (TAG === "after" && r.filler.length) fail(`${label} filler present ${r.filler.join(" | ")}`);
  return r;
}

async function stickyAudit(p, label) {
  const before = await p.evaluate(() => {
    const h1 = document.querySelector("h1");
    const search = document.querySelector('input[aria-label="دوّر في النظام"], input[aria-label="Search the system"]');
    const voice = [...document.querySelectorAll("button")].find((x) => /اتكلم|Talk/.test(x.textContent || ""));
    const box = (el) => el ? Math.round(el.getBoundingClientRect().top) : null;
    return { h1: box(h1), search: box(search), voice: box(voice) };
  });
  await p.evaluate(() => window.scrollTo(0, 1400));
  await p.waitForTimeout(600);
  const after = await p.evaluate(() => {
    const h1 = document.querySelector("h1");
    const search = document.querySelector('input[aria-label="دوّر في النظام"], input[aria-label="Search the system"]');
    const voice = [...document.querySelectorAll("button")].find((x) => /اتكلم|Talk/.test(x.textContent || ""));
    const box = (el) => el ? Math.round(el.getBoundingClientRect().top) : null;
    return { h1: box(h1), search: box(search), voice: box(voice), sy: Math.round(scrollY) };
  });
  console.log(`${label} sticky: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
  if (TAG === "after") {
    if (!(after.h1 < -20)) fail(`${label} title did not scroll away (top=${after.h1})`);
    if (after.search === null || after.search < -5 || after.search > 90) fail(`${label} search not stuck (top=${after.search})`);
    if (after.voice === null || after.voice < -5 || after.voice > 90) fail(`${label} voice not stuck (top=${after.voice})`);
  }
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.waitForTimeout(400);
}

const SIZES = [[1920, 1080], [1440, 900], [1280, 800], [1024, 768], [390, 844]];
for (const [w, h] of SIZES) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 1400, isMobile: w < 768 });
  const p = await login(ctx);
  await audit(p, `owner ${w}x${h}`, w);
  await p.screenshot({ path: `${out}/owner-${w}x${h}-1.png` });
  await stickyAudit(p, `owner ${w}x${h}`);
  // لقطات سكرول: خطة بكرة ثم المخاطر/الإيقاع
  for (const [name, y] of [["2-plan", 0.34], ["3-risks", 0.62], ["4-rhythm", 0.88]]) {
    await p.evaluate((f) => window.scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * f), y);
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${out}/owner-${w}x${h}-${name}.png` });
  }
  await ctx.close();
}
// ليه؟ مفتوحة + باقي الخطة على الديسكتوب
{
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
  const p = await login(ctx);
  const why = p.getByRole("button", { name: /^ليه؟$|^Why\?$/ });
  console.log(`why buttons: ${await why.count()}`);
  if (TAG === "after" && (await why.count()) < 1) fail("no why buttons");
  if (await why.count()) {
    await why.first().scrollIntoViewIfNeeded(); await p.waitForTimeout(400);
    await why.first().click(); await p.waitForTimeout(600);
    await p.screenshot({ path: `${out}/owner-1920x1080-why.png` });
    const t = await p.evaluate(() => document.querySelector("main")?.innerText ?? "");
    for (const need of ["تشغيلة مقترحة", "المدى المتوقع", "خطر النفاد", "الوصفة كانت"])
      if (TAG === "after" && !t.includes(need)) fail(`why detail missing ${need}`);
  }
  const rest = p.getByRole("button", { name: /باقي الخطة/ });
  if (await rest.count()) {
    await rest.first().scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
    await rest.first().click(); await p.waitForTimeout(600);
    await p.screenshot({ path: `${out}/owner-1920x1080-plan-rest.png` });
  } else if (TAG === "after") fail("no باقي الخطة expander");
  await ctx.close();
}
// إنجليزي + غامق
for (const [lang, theme, w, h] of [["en", "light", 1920, 1080], ["ar", "dark", 1920, 1080], ["en", "dark", 390, 844]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 1400, isMobile: w < 768 });
  const p = await login(ctx, lang, theme);
  await audit(p, `owner-${lang}-${theme} ${w}x${h}`, w);
  await p.screenshot({ path: `${out}/owner-${lang}-${theme}-${w}x${h}.png` });
  await ctx.close();
}
await b.close();
console.log(`\nTODAY74 GATE (${TAG}): fails=${fails}`);
process.exit(fails ? 1 : 0);
