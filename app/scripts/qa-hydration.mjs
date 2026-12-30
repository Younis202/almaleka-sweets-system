/* بوابة هيدريشن ٧١: أي اختلاف بين HTML السيرفر وأول رسم عند العميل
 * (لغة/ثيم محفوظين، أدوار، صفحات) = فشل. وكمان ترويسة كاش ملفات
 * التطوير: immutable في dev بيحبس التاب على JS قديم (يونس 2026-12-31). */
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://127.0.0.1:3123";
const PINS = { owner: "123456", admin: "222222", factory: "3333", matafi1: "4444" };
let fails = 0;
const fail = (m) => { fails++; console.log("FAIL", m); };

// ١) كاش التطوير: ملف JS ما يكونش immutable
{
  const html = await (await fetch(BASE + "/login")).text();
  const chunk = html.match(/\/_next\/static\/[^"]+\.js/)?.[0];
  if (!chunk) fail("no static chunk in login HTML");
  else {
    const r = await fetch(BASE + chunk);
    const cc = r.headers.get("cache-control") ?? "";
    console.log("static cache-control:", cc);
    if (/immutable|max-age=[1-9]\d{5,}/.test(cc)) fail(`dev static cached long: ${cc}`);
  }
}

const b = await chromium.launch();
async function scenario(user, { locale, theme }) {
  const ctx = await b.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
  await ctx.addCookies([{ name: "almaleka-locale", value: locale, url: BASE }]);
  await ctx.addInitScript(([l, t]) => {
    try {
      localStorage.setItem("almaleka-locale", l);
      localStorage.setItem("almaleka-theme", t);
    } catch {}
  }, [locale, theme]);
  const p = await ctx.newPage();
  const errs = [];
  p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + "/login", { waitUntil: "networkidle" });
  await p.waitForTimeout(900);
  await p.locator("input").first().fill(user);
  const digs = locale === "ar" ? "١٢٣٤٥٦" : "123456";
  for (const d of PINS[user]) await p.getByRole("button", { name: digs[Number(d) - 1], exact: true }).click();
  await p.waitForTimeout(200);
  await p.locator("button").filter({ hasText: /دخول|Login|Sign in/ }).first().click();
  await p.waitForTimeout(2400);
  // بوابة/بسيط/كل حاجة + صفحات + ريلود كامل (هيدريشن من الصفر)
  await p.locator("button").filter({ hasText: /كل حاجة|Everything/i }).last().click().catch(() => {});
  await p.waitForTimeout(700);
  for (const sc of ["today", "pos", "catalog", "settings"]) {
    await p.evaluate((s) => { location.hash = s; }, sc).catch(() => {});
    await p.waitForTimeout(500);
  }
  await p.reload({ waitUntil: "networkidle" });
  await p.waitForTimeout(1400);
  const hyd = errs.filter((e) => /hydrat|didn't match|did not match|server rendered/i.test(e));
  const label = `${user} locale=${locale} theme=${theme}`;
  if (hyd.length) fail(`${label} HYDRATION: ${hyd[0].slice(0, 220)}`);
  const other = errs.filter((e) => !hyd.includes(e) && !/favicon|404/.test(e));
  if (other.length) fail(`${label} console: ${other[0].slice(0, 220)}`);
  console.log(label, "console-errors:", errs.length);
  await ctx.close();
}

for (const user of Object.keys(PINS))
  for (const locale of ["ar", "en"])
    for (const theme of ["light", "dark"])
      await scenario(user, { locale, theme });

await b.close();
console.log(fails ? `HYDRATION GATE FAILED (${fails})` : "HYDRATION GATE OK");
process.exit(fails ? 1 : 0);
