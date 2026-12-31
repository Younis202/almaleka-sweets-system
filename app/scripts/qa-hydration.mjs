/* بوابة هيدريشن ٧٢: أي اختلاف بين HTML السيرفر وأول رسم عند العميل
 * = فشل، في الأماكن اللي وقع فيها يونس فعلًا:
 * - شاشة الدخول وبوابة الاختيار (gate) قبل الدخول لبسيط/كل حاجة،
 *   مع ريلود كامل وهي واقفة على البوابة (مش بعد ما تعديها).
 * - بسيط وكل حاجة بحالة محفوظة (entry/screen في sessionStorage).
 * - لغة/ثيم محفوظين، standalone (مثبّت كتطبيق)، وكل الأدوار.
 * - كاش قديم: متصفح زار نسخة أقدم لازم يتصلّح لوحده (شفاء layout)
 *   ويعيد التحميل مرة واحدة ويختم النسخة الحالية.
 * بوابة ٧١ عدّت 16/16 وما لقطتش: كانت بتعدي البوابة بسرعة،
 * والريلود في «كل حاجة»، ومن غير تأكيد إن الدخول نجح أصلًا،
 * وبروفايل نضيف عمره ما شاف كود العميل القديم المحبوس. */
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://127.0.0.1:3123";
const ONLY = process.env.ONLY ?? "";
const PINS = { owner: "123456", admin: "222222", factory: "3333", matafi1: "4444" };
let fails = 0;
const fail = (m) => { fails++; console.log("FAIL", m); };
const hydOf = (errs) => errs.filter((e) => /hydrat|didn't match|did not match|server rendered/i.test(e));

// ١) كاش التطوير: ملف JS ما يكونش immutable
if (!ONLY || ONLY === "cache") {
  const html = await (await fetch(BASE + "/login")).text();
  const chunk = html.match(/\/_next\/static\/[^"]+\.js/)?.[0];
  if (!chunk) fail("no static chunk in login HTML");
  else {
    const r = await fetch(BASE + chunk);
    const cc = r.headers.get("cache-control") ?? "";
    console.log("static cache-control:", cc);
    if (/immutable|max-age=[1-9]\d{5,}/.test(cc)) fail(`dev static cached long: ${cc}`);
  }
  if (!html.includes("almaleka-healed-")) fail("stale-build heal script missing from server HTML");
}

const b = await chromium.launch();

async function login(p, user, locale) {
  await p.goto(BASE + "/login", { waitUntil: "networkidle" });
  await p.waitForTimeout(700);
  await p.locator("input").first().fill(user);
  const digs = locale === "en" ? "123456" : "١٢٣٤٥٦";
  for (const d of PINS[user]) await p.getByRole("button", { name: digs[Number(d) - 1], exact: true }).click();
  await p.waitForTimeout(200);
  await p.locator("button").filter({ hasText: /دخول|Login|Sign in/ }).first().click();
  // تأكيد حقيقي إن الدخول نجح وطلعنا من /login — بوابة ٧١ ما كانتش بتأكد
  await p.waitForFunction(() => location.pathname === "/", null, { timeout: 20000 })
    .catch(() => fail(`login never left /login for ${user}`));
  await p.waitForTimeout(1600);
}

async function scenario(user, { locale, theme, entry, screen, standalone, label }) {
  const ctx = await b.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
  await ctx.addCookies([{ name: "almaleka-locale", value: locale, url: BASE }]);
  await ctx.addInitScript(([l, t, e, s]) => {
    try {
      localStorage.setItem("almaleka-locale", l);
      localStorage.setItem("almaleka-theme", t);
      if (e) sessionStorage.setItem("almaleka-entry", e);
      if (s) sessionStorage.setItem("almaleka-screen", s);
    } catch {}
  }, [locale, theme, entry, screen]);
  const p = await ctx.newPage();
  if (standalone) {
    const cdp = await ctx.newCDPSession(p);
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "display-mode", value: "standalone" }] });
  }
  const errs = [];
  p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  p.on("pageerror", (e) => errs.push(e.message));
  await login(p, user, locale);
  const isGateRole = user === "owner" || user === "admin";
  if (isGateRole && !entry) {
    // واقفين على البوابة نفسها: زرار ملء الشاشة واللغة موجودين،
    // وبعدين ريلود كامل وهي لسه بوابة (مكان وقعة يونس بالحرف)
    const controls = await p.evaluate(() =>
      [...document.querySelectorAll(".gate-controls button")].map((x) => x.getAttribute("aria-label") || x.title));
    if (!controls.some((c) => /ملء الشاشة|ثبّت|full ?screen|install/i.test(c ?? "")))
      fail(`${label} gate missing fullscreen button: ${controls.join(",")}`);
    if (!controls.some((c) => /English|العربية/.test(c ?? "")))
      fail(`${label} gate missing language button: ${controls.join(",")}`);
    await p.reload({ waitUntil: "networkidle" });
    await p.waitForTimeout(1800);
    const stillGate = await p.evaluate(() => Boolean(document.querySelector(".gate-controls")));
    if (!stillGate) fail(`${label} gate gone after reload`);
    // وبعدها كل حاجة + صفحات + ريلود
    await p.locator("button").filter({ hasText: /كل حاجة|Everything/i }).last().click().catch(() => {});
    await p.waitForTimeout(700);
    for (const sc of ["today", "pos", "catalog", "settings"]) {
      await p.evaluate((s) => { location.hash = s; }, sc).catch(() => {});
      await p.waitForTimeout(450);
    }
  }
  await p.reload({ waitUntil: "networkidle" });
  await p.waitForTimeout(1800);
  const hyd = hydOf(errs);
  if (hyd.length) fail(`${label} HYDRATION: ${hyd[0].slice(0, 220)}`);
  const other = errs.filter((e) => !hyd.includes(e) && !/favicon|404/.test(e));
  if (other.length) fail(`${label} console: ${other[0].slice(0, 220)}`);
  console.log(label, "console-errors:", errs.length);
  await ctx.close();
}

/* كاش قديم: متصفح زار نسخة أقدم (مفاتيح محفوظة، ختم نسخة قديم أو
 * مفيش ختم) لازم الشفاء يعيد تحميله مرة ويختم النسخة الحالية،
 * من غير ما يطلب من يونس يمسح كاش بإيده على كل جهاز/أصل. */
async function staleScenario() {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => {
    try {
      if (!sessionStorage.getItem("qa-stale-seeded")) {
        localStorage.setItem("almaleka-locale", "ar");
        localStorage.setItem("almaleka-theme", "light");
        localStorage.setItem("almaleka-login-code", "owner");
        localStorage.removeItem("almaleka-build");
        sessionStorage.setItem("qa-stale-seeded", "1");
      }
    } catch {}
  });
  const p = await ctx.newPage();
  const errs = [];
  let loads = 0;
  p.on("load", () => { loads++; });
  p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + "/login", { waitUntil: "networkidle" });
  await p.waitForTimeout(3500);
  const build = await p.evaluate(() => localStorage.getItem("almaleka-build"));
  const versionText = await p.evaluate(() => document.body.innerText.includes("نسخة"));
  console.log(`stale-cache loads=${loads} build=${build} version-marker=${versionText}`);
  if (loads < 2) fail("stale-cache browser was not self-healed (no reload)");
  if (!build) fail("stale-cache build stamp missing after heal");
  if (!versionText) fail("version marker missing on login");
  const hyd = hydOf(errs);
  if (hyd.length) fail(`stale-cache HYDRATION: ${hyd[0].slice(0, 220)}`);
  await ctx.close();
}

if (!ONLY || ONLY === "stale") await staleScenario();
if (!ONLY || ONLY === "roles") {
  for (const user of Object.keys(PINS))
    for (const locale of ["ar", "en"])
      for (const theme of ["light", "dark"])
        await scenario(user, { locale, theme, label: `${user} locale=${locale} theme=${theme} gate` });
}
if (!ONLY || ONLY === "states") {
  await scenario("owner", { locale: "en", theme: "dark", entry: "simple", label: "owner en dark simple" });
  await scenario("owner", { locale: "ar", theme: "light", entry: "simple", label: "owner ar light simple" });
  await scenario("owner", { locale: "en", theme: "dark", entry: "full", screen: "owner", label: "owner en dark full/owner" });
  await scenario("owner", { locale: "ar", theme: "light", standalone: true, label: "owner ar standalone gate" });
  await scenario("matafi1", { locale: "en", theme: "dark", standalone: true, label: "cashier en standalone" });
}

await b.close();
console.log(fails ? `HYDRATION GATE FAILED (${fails})` : "HYDRATION GATE OK");
process.exit(fails ? 1 : 0);
