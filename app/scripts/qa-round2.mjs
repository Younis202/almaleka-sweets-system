import { chromium } from "playwright";
import fs from "node:fs";
const out = "qa-out/round2";
fs.mkdirSync(out, { recursive: true });
const base = (process.env.BASE ?? "http://localhost:3123") + "";
const b = await chromium.launch();
const report = { errors: [], screens: [], actions: [], leaks: [], or: {} };
const arD = { "0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩" };
async function login(p, locale, code, pin, entry = "full") {
  await p.goto(`${base}/login`, { waitUntil: "networkidle" });
  await p.evaluate((l) => { localStorage.setItem("almaleka-locale", l); sessionStorage.clear(); }, locale);
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill(code);
  for (const d of pin) await p.getByRole("button", { name: locale === "ar" ? arD[d] : d, exact: true }).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /دخول|Sign in|Log in|Login/ }).first().click();
  await p.waitForSelector("nav button[aria-label], button[aria-label='ادخل بالبسيط'], button[aria-label='ادخل بكل حاجة']", { timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(900);
  const gate = p.getByRole("button", { name: entry === "simple" ? /ادخل بالبسيط|simple/i : /ادخل بكل حاجة|everything/i });
  if (await gate.count()) { await gate.first().evaluate((e) => e.click()); await p.waitForTimeout(900); }
  if (entry === "full") await p.waitForSelector("nav button[aria-label]", { timeout: 45000 });
  await p.waitForTimeout(700);
}
async function metrics(p, name) {
  const m = await p.evaluate(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    const st = [], tt = [], cl = [];
    for (const e of document.querySelectorAll("body *")) {
      if (!vis(e)) continue;
      const r = e.getBoundingClientRect(), s = getComputedStyle(e);
      const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (own && parseFloat(s.fontSize) < 16) st.push(`${e.textContent.trim().slice(0, 28)}:${s.fontSize}`);
      if (e.matches("button,input,select,textarea,a[href]") && (r.height < 44 || r.width < 24))
        tt.push(`${(e.innerText || e.getAttribute("aria-label") || "").trim().slice(0, 28)}:${Math.round(r.width)}x${Math.round(r.height)}`);
      if (r.right > innerWidth + 1 || r.left < -1) cl.push(`${e.textContent.trim().slice(0, 28)}:${Math.round(r.left)}-${Math.round(r.right)}`);
    }
    return { dir: document.documentElement.dir, overflowX: document.documentElement.scrollWidth - innerWidth,
      smallText: [...new Set(st)].slice(0, 6), smallTouch: [...new Set(tt)].slice(0, 6),
      clipped: [...new Set(cl)].slice(0, 6),
      arabic: (document.body.innerText.match(/[؀-ۿ]/g) || []).length };
  });
  report.screens.push({ name, ...m });
  const bad = m.overflowX > 1 || m.smallText.length || m.smallTouch.length || m.clipped.length;
  console.log(bad ? "BAD" : "ok ", name, JSON.stringify(m));
  return m;
}
const shot = (p, n) => p.screenshot({ path: `${out}/${n}.png` });
async function act(label, fn) {
  try { const r = await fn(); report.actions.push(`${label} OK ${r ?? ""}`); }
  catch (e) { report.actions.push(`${label} FAIL ${e.message.split("\n")[0].slice(0, 200)}`); }
  console.log(report.actions.at(-1));
}
async function navGo(p, label) {
  const btns = p.locator("nav button[aria-label]");
  const labels = await btns.evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
  const i = labels.indexOf(label);
  if (i < 0) throw new Error(`nav missing ${label} in ${labels.join(",")}`);
  await btns.nth(i).evaluate((e) => e.click()); await p.waitForTimeout(800);
  return labels;
}
async function allScreens(p, role, locale, labels) {
  for (const l of labels) {
    if (/خروج|Log out|Sign out|ثيم|theme|English|العربية/i.test(l)) continue;
    await navGo(p, l).catch(() => {});
    await metrics(p, `${role}-${locale}-${l}`);
    await shot(p, `${role}-${locale}-${l.replace(/[^\w؀-ۿ]+/g, "-")}`);
  }
}
async function sizes(p, role, label) {
  for (const [w, h] of [[1920,1080],[1440,900],[1024,768],[768,1024],[390,844]]) {
    await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(500);
    await metrics(p, `${role}-size-${w}-${label}`);
    await shot(p, `${role}-size-${w}`);
  }
  await p.setViewportSize({ width: 1440, height: 900 }); await p.waitForTimeout(400);
}
const toast = async (p) => (await p.locator('[role="status"]').allInnerTexts().catch(() => [])).join("|").slice(0, 160);
const bodyText = async (p) => p.locator("body").innerText();

// ============ OWNER AR: gate simple, forecast question, full, ops evidence before ============
{
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push("owner:" + e.message));
  await login(p, "ar", "owner", "123456", "simple");
  await metrics(p, "owner-ar-simple"); await shot(p, "owner-ar-01-simple");
  await act("owner-simple-forecast-q", async () => {
    await p.getByRole("button", { name: "خطة بكرة؟" }).click(); await p.waitForTimeout(600);
    const t = await bodyText(p);
    report.or.ownerSimpleAnswer = t.match(/مبيعات بكرة المتوقعة[^\n]*/)?.[0] ?? t.slice(0, 200);
    if (!/مبيعات بكرة المتوقعة|لسه بنجمّع/.test(t)) throw new Error("no forecast answer");
    await shot(p, "owner-ar-02-simple-forecast");
    return report.or.ownerSimpleAnswer;
  });
  await act("owner-simple-unknown-q", async () => {
    await p.getByLabel("سؤالك للسيستم").fill("الجو عامل إيه؟");
    await p.getByRole("button", { name: "جاوبني" }).click(); await p.waitForTimeout(500);
    const t = await bodyText(p); if (!/اسألني عن/.test(t)) throw new Error("unknown not honest");
  });
  await p.getByRole("button", { name: /شوف كل حاجة/ }).click(); await p.waitForTimeout(900);
  await p.waitForSelector("nav button[aria-label]");
  const labels = await p.locator("nav button[aria-label]").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
  report.actions.push("owner-nav=" + labels.join(","));
  await navGo(p, "حالة اليوم");
  await act("owner-today-ops-plan", async () => {
    const t = await bodyText(p);
    const i = t.indexOf("خطة بكرة");
    if (i < 0) throw new Error("ops plan missing on today");
    report.or.planBefore = t.slice(i, i + 900).replace(/\n+/g, " | ");
    await p.evaluate(() => window.scrollTo(0, 0));
    const el = p.locator("section", { hasText: "خطة بكرة" }).first();
    await el.scrollIntoViewIfNeeded(); await p.waitForTimeout(400);
    await shot(p, "owner-ar-03-ops-plan");
    return report.or.planBefore.slice(0, 220);
  });
  await act("owner-search-forecast", async () => {
    const inp = p.getByLabel("دوّر في النظام"); await inp.fill("خطة بكرة"); await inp.press("Enter");
    await p.waitForTimeout(900);
    const h = await p.locator("h1").innerText(); if (!/إنتاج/.test(h)) throw new Error("search landed " + h);
    return h;
  });
  await act("owner-production-suggested-apply", async () => {
    const btn = p.getByRole("button", { name: /المقترح لبكرة/ }).first();
    if (await btn.count()) { const txt = await btn.innerText(); await btn.click(); await p.waitForTimeout(400); return txt; }
    return "no suggestion differs (all covered or already set)";
  });
  await shot(p, "owner-ar-04-production");
  // settings: catalog create product -> recipe -> supplier -> branch -> pay
  await navGo(p, "الإعدادات والمستخدمون");
  await act("owner-catalog-scroll", async () => {
    const el = p.locator("section", { hasText: "الكتالوج والموردون" }).first();
    await el.scrollIntoViewIfNeeded(); await p.waitForTimeout(400); await shot(p, "owner-ar-05-catalog");
  });
  await act("owner-create-product", async () => {
    await p.getByLabel("اسم الصنف").fill("أم علي جولة");
    await p.getByLabel("السعر (ج)").fill("65");
    await p.getByLabel("حد أدنى للمخزون").fill("10");
    await p.getByRole("button", { name: "اعمل الصنف" }).click(); await p.waitForTimeout(1600);
    return await toast(p);
  });
  await act("owner-create-recipe", async () => {
    await p.waitForTimeout(2500);
    await p.getByRole("button", { name: "وصفة جديدة" }).click(); await p.waitForTimeout(600);
    await p.getByLabel("الصنف", { exact: true }).selectOption({ label: "أم علي جولة" });
    await p.getByLabel("ناتج التشغيلة").fill("20");
    await p.getByLabel("عمالة (ج)").fill("80"); await p.getByLabel("تغليف (ج)").fill("30");
    await p.getByLabel("كمية مكون ١").fill("2");
    await p.getByRole("button", { name: "اعمل الوصفة" }).click(); await p.waitForTimeout(1600);
    const t = await toast(p); if (/غلط|مش|أصلًا/.test(t) && !/اتعملت/.test(t)) throw new Error(t);
    return t;
  });
  await act("owner-create-supplier-branch", async () => {
    await p.getByRole("button", { name: "مورد جديد" }).click(); await p.waitForTimeout(400);
    await p.getByLabel("اسم المورد").fill("مورد جولة تانية");
    await p.getByLabel("الموبايل").fill("01000000009");
    await p.getByRole("button", { name: "اعمل المورد" }).click(); await p.waitForTimeout(1400);
    await p.getByRole("button", { name: "فرع جديد" }).click(); await p.waitForTimeout(400);
    await p.getByLabel("اسم الفرع").fill("فرع الجولة");
    await p.getByLabel("هدف اليوم (ج)").fill("9000");
    await p.getByRole("button", { name: "اعمل الفرع" }).click(); await p.waitForTimeout(1400);
    return await toast(p);
  });
  await act("owner-pay-supplier", async () => {
    await p.getByRole("button", { name: "دفع مورد" }).click(); await p.waitForTimeout(600);
    await shot(p, "owner-ar-06-supplier-pay");
    const t = await bodyText(p);
    report.or.supplierBalances = (t.match(/مستحق [^\n]*/g) || []).slice(0, 4).join(" | ");
    const amt = p.getByLabel("المبلغ (ج)");
    await amt.fill("100");
    const btn = p.getByRole("button", { name: "سجّل الدفع" });
    if (await btn.isDisabled()) return "pay disabled (no due on selected) balances=" + report.or.supplierBalances;
    await btn.click(); await p.waitForTimeout(1500);
    return (await toast(p)) + " balances=" + report.or.supplierBalances;
  });
  await act("owner-pay-over-due-rejected", async () => {
    await p.getByLabel("المبلغ (ج)").fill("9999999");
    await p.getByRole("button", { name: "سجّل الدفع" }).click();
    let t = "";
    for (let i = 0; i < 14; i++) { await p.waitForTimeout(500); t = (await toast(p)) + (await bodyText(p)); if (/أكبر من المستحق/.test(t)) break; }
    if (!/أكبر من المستحق/.test(t)) throw new Error("overpay not rejected: " + t.slice(0, 160));
    return "rejected over due";
  });
  // cakes cancel with refund
  await navGo(p, "طلبات التورت");
  await act("owner-cake-cancel-refund", async () => {
    const btn = p.getByRole("button", { name: "إلغاء الطلب" }).first();
    await btn.click(); await p.waitForTimeout(500);
    await shot(p, "owner-ar-07-cake-cancel");
    await p.getByLabel("سبب الإلغاء (إلزامي)").fill("الزبون غيّر رأيه — جولة");
    await p.getByRole("button", { name: "أكّد الإلغاء والرد" }).click(); await p.waitForTimeout(1600);
    return await toast(p);
  });
  // voice typed forecast (customer mode may block: turn off if present)
  await act("owner-voice-forecast", async () => {
    await p.getByRole("button", { name: /اتكلم|صوت/ }).first().click().catch(async () => {
      await p.locator("header button").last().click();
    });
    await p.waitForTimeout(700);
    const sw = p.getByRole("switch");
    if (await sw.count() && (await sw.getAttribute("aria-checked")) === "true") { await sw.click(); await p.waitForTimeout(300); }
    const inp = p.locator("input[placeholder*='اكتب'], textarea").first();
    await inp.fill("ننتج إيه بكرة؟"); await inp.press("Enter"); await p.waitForTimeout(900);
    await shot(p, "owner-ar-08-voice");
    const t = await bodyText(p);
    const m = t.match(/خطة بكرة:[^\n]*|المخزون الحالي يكفي[^\n]*|دي مش بتتقال[^\n]*/);
    if (!m) throw new Error("voice forecast no answer");
    return m[0];
  });
  await p.keyboard.press("Escape").catch(() => {});
  await allScreens(p, "owner", "ar", labels);
  await navGo(p, "حالة اليوم"); await sizes(p, "owner", "today");
  await ctx.close();
}

// ============ MANAGER AR actions + EN screens ============
{
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push("manager:" + e.message));
  await login(p, "ar", "admin", "222222");
  const labels = await p.locator("nav button[aria-label]").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
  await navGo(p, "الفروع والتحويلات");
  await act("manager-approve-transfer", async () => {
    const btn = p.getByRole("button", { name: /اعتمد/ }).first();
    if (!(await btn.count())) return "no pending transfer";
    await btn.scrollIntoViewIfNeeded(); await btn.evaluate((e) => e.click());
    await p.waitForTimeout(1800); return await toast(p);
  });
  await shot(p, "manager-ar-01-branches");
  await navGo(p, "المراسلات");
  await act("manager-message-send", async () => {
    await p.getByLabel("عنوان الرسالة").fill("خطة بكرة جاهزة");
    await p.getByLabel("نص الرسالة").fill("راجعوا التشغيلات المقترحة قبل ما تبدأوا");
    await p.getByRole("button", { name: /ابعت جوه السيستم/ }).click(); await p.waitForTimeout(1500);
    return await toast(p);
  });
  await navGo(p, "تقارير المالك");
  await act("manager-owner-report-ops", async () => {
    const t = await bodyText(p); if (!/خطة بكرة/.test(t)) throw new Error("ops missing in reports");
    const el = p.locator("section", { hasText: "خطة بكرة" }).first();
    await el.scrollIntoViewIfNeeded(); await shot(p, "manager-ar-02-reports-ops");
  });
  await allScreens(p, "manager", "ar", labels);
  await ctx.close();
  const ctx2 = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p2 = await ctx2.newPage();
  p2.on("pageerror", (e) => report.errors.push("manager-en:" + e.message));
  await login(p2, "en", "admin", "222222");
  const labelsEn = await p2.locator("nav button[aria-label]").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
  report.actions.push("manager-en-nav=" + labelsEn.join(","));
  await allScreens(p2, "manager", "en", labelsEn);
  await ctx2.close();
}

// ============ FACTORY AR actions (OR evidence: produce -> suggestion drops) + EN ============
{
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push("factory:" + e.message));
  await login(p, "ar", "factory", "3333");
  const labels = await p.locator("nav button[aria-label]").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
  report.actions.push("factory-nav=" + labels.join(","));
  await navGo(p, "الإنتاج والوصفات");
  await act("factory-ops-plan-before", async () => {
    const t = await bodyText(p);
    const i = t.indexOf("خطة بكرة"); if (i < 0) throw new Error("plan missing");
    report.or.factoryPlanBefore = t.slice(i, i + 700).replace(/\n+/g, " | ");
    if (/مبيعات بكرة المتوقعة|هامش/.test(t.slice(i, i + 1500))) throw new Error("factory sees sales money/margin in plan");
    await shot(p, "factory-ar-01-ops-plan");
    return report.or.factoryPlanBefore.slice(0, 200);
  });
  await act("factory-produce-suggested", async () => {
    const apply = p.getByRole("button", { name: /المقترح لبكرة/ }).first();
    if (await apply.count()) { await apply.click(); await p.waitForTimeout(400); }
    const submit = p.getByRole("button", { name: /تسجيل التشغيلة/ });
    await submit.scrollIntoViewIfNeeded();
    if (await submit.isDisabled()) return "submit disabled: " + (await submit.innerText());
    await submit.click(); await p.waitForTimeout(2000);
    return await toast(p);
  });
  await act("factory-ops-plan-after-produce", async () => {
    await p.reload({ waitUntil: "networkidle" }); await p.waitForTimeout(1200);
    const t = await bodyText(p);
    const i = t.indexOf("خطة بكرة");
    report.or.factoryPlanAfter = t.slice(i, i + 700).replace(/\n+/g, " | ");
    await shot(p, "factory-ar-02-ops-after");
    return report.or.factoryPlanAfter.slice(0, 200);
  });
  await navGo(p, "المخزون والصلاحية");
  await act("factory-purchase-ingredient", async () => {
    await p.getByLabel(/الكمية/).first().fill("5");
    await p.getByLabel("سعر الوحدة (ج)").fill("40");
    await p.getByRole("button", { name: "سجّل الشراء" }).click(); await p.waitForTimeout(1600);
    return await toast(p);
  });
  await navGo(p, "طلبات التورت");
  await act("factory-cake-advance-no-cancel", async () => {
    const t = await bodyText(p);
    if (/إلغاء الطلب/.test(t)) throw new Error("factory sees cancel");
    const btn = p.getByRole("button", { name: /ابدأ التحضير|علّم جاهز/ }).first();
    if (await btn.count()) { await btn.click(); await p.waitForTimeout(1400); return await toast(p); }
    return "no cake to advance";
  });
  await allScreens(p, "factory", "ar", labels);
  // leak check all factory screens text
  for (const l of labels.filter((x) => !/خروج|English|ثيم/.test(x))) {
    await navGo(p, l).catch(() => {});
    const t = await bodyText(p);
    const hits = ["هامش", "مبيعات بكرة المتوقعة", "المحاسبة", "الإعدادات والمستخدمون", "مستحق"].filter((w) => t.includes(w));
    report.leaks.push(`factory-${l}: ${hits.join(",") || "clean"}`);
  }
  await navGo(p, "الإنتاج والوصفات"); await sizes(p, "factory", "production");
  await ctx.close();
  const ctx2 = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p2 = await ctx2.newPage();
  await login(p2, "en", "factory", "3333");
  const labelsEn = await p2.locator("nav button[aria-label]").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
  await allScreens(p2, "factory", "en", labelsEn);
  await ctx2.close();
}

// ============ CASHIER AR actions + EN ============
{
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push("cashier:" + e.message));
  await login(p, "ar", "matafi1", "4444");
  const labels = await p.locator("nav button[aria-label]").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
  report.actions.push("cashier-nav=" + labels.join(","));
  await act("cashier-best-sellers-real", async () => {
    const t = await bodyText(p);
    if (!/الأكثر مبيعًا آخر ١٤ يوم/.test(t)) throw new Error("best sellers label missing");
    report.or.posFirstTiles = t.slice(t.indexOf("الأكثر مبيعًا"), t.indexOf("الأكثر مبيعًا") + 300).replace(/\n+/g, " | ");
    await shot(p, "cashier-ar-01-pos");
    return report.or.posFirstTiles;
  });
  await act("cashier-sale", async () => {
    await p.evaluate(() => {
      const tile = [...document.querySelectorAll("main button")].find((b) => b.textContent.includes("كنافة بالقشطة") && b.textContent.includes("باقي"));
      tile?.scrollIntoView({ block: "center" }); tile?.click();
    });
    await p.waitForTimeout(500);
    await p.getByRole("button", { name: /٥٠٠|500/ }).first().click().catch(() => {});
    await p.getByRole("button", { name: /إتمام البيع/ }).click(); await p.waitForTimeout(2400);
    await shot(p, "cashier-ar-02-receipt");
    const t = await bodyText(p);
    await p.getByRole("button", { name: "فاتورة جديدة" }).last().click().catch(() => {});
    return /فاتورة|إيصال/.test(t) ? "receipt shown" : t.slice(0, 120);
  });
  await navGo(p, "حالة اليوم");
  await act("cashier-today-branch-plan", async () => {
    const t = await bodyText(p);
    const i = t.indexOf("خطة بكرة"); if (i < 0) throw new Error("branch plan missing");
    const slice = t.slice(i, i + 1200);
    if (/تشغيلة مقترحة|هالك متعلَّم|خامات قربت/.test(slice)) throw new Error("cashier sees factory plan details");
    report.or.cashierPlan = slice.replace(/\n+/g, " | ").slice(0, 400);
    const el = p.locator("section", { hasText: "خطة بكرة" }).first();
    await el.scrollIntoViewIfNeeded(); await shot(p, "cashier-ar-03-branch-plan");
    return report.or.cashierPlan;
  });
  await navGo(p, "طلبات التورت");
  await act("cashier-cake-create-cancel", async () => {
    await p.getByLabel("اسم العميل").fill("زبون جولة");
    await p.getByLabel("الموبايل").fill("01000000007");
    await p.getByLabel("التورتة والحشو").fill("فانيليا وسط");
    const dt = new Date(Date.now() + 2 * 86400_000);
    await p.getByLabel("ميعاد الاستلام").fill(dt.toISOString().slice(0, 16));
    await p.getByLabel("الإجمالي (ج)").fill("400");
    await p.getByLabel("العربون (ج)").fill("150");
    await p.getByRole("button", { name: "سجّل الطلب" }).click(); await p.waitForTimeout(1700);
    const created = await toast(p);
    await p.evaluate(() => {
      const btns = [...document.querySelectorAll("button")].filter((b) => b.textContent.trim() === "إلغاء الطلب");
      const mine = btns.find((b) => { let el = b; for (let i = 0; i < 8 && el; i++) { el = el.parentElement;
        if (el && el.textContent.includes("زبون جولة") && [...el.querySelectorAll("button")].filter((x) => x.textContent.trim() === "إلغاء الطلب").length === 1) return true; } return false; });
      (mine ?? btns[0])?.click();
    });
    await p.waitForTimeout(600);
    await p.getByLabel("هيترد للزبون (ج)").fill("100");
    await p.getByLabel("سبب الإلغاء (إلزامي)").fill("ألغى بالتليفون");
    await p.getByRole("button", { name: "أكّد الإلغاء والرد" }).click(); await p.waitForTimeout(1600);
    return created + " / " + (await toast(p));
  });
  await allScreens(p, "cashier", "ar", labels);
  for (const l of labels.filter((x) => !/خروج|English|ثيم/.test(x))) {
    await navGo(p, l).catch(() => {});
    const t = await bodyText(p);
    const hits = ["هامش", "تكلفة الوحدة", "المحاسبة", "الإعدادات والمستخدمون", "تشغيلة مقترحة", "مستحق"].filter((w) => t.includes(w));
    report.leaks.push(`cashier-${l}: ${hits.join(",") || "clean"}`);
  }
  await navGo(p, "الكاشير"); await sizes(p, "cashier", "pos");
  await ctx.close();
  const ctx2 = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p2 = await ctx2.newPage();
  await login(p2, "en", "matafi1", "4444");
  const labelsEn = await p2.locator("nav button[aria-label]").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
  await allScreens(p2, "cashier", "en", labelsEn);
  await ctx2.close();
}

// ============ OWNER EN screens ============
{
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push("owner-en:" + e.message));
  await login(p, "en", "owner", "123456");
  const labels = await p.locator("nav button[aria-label]").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
  await allScreens(p, "owner", "en", labels);
  await ctx.close();
}

await b.close();
fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
const bad = report.screens.filter((s) => s.overflowX > 1 || s.smallText.length || s.smallTouch.length || s.clipped.length);
console.log("SCREENS", report.screens.length, "BAD", bad.length);
console.log("ACTIONS", report.actions.length, "FAIL", report.actions.filter((a) => a.includes("FAIL")).length);
console.log("LEAKS", report.leaks.filter((l) => !l.endsWith("clean")));
console.log("ERRORS", report.errors.slice(0, 10));
console.log("OR", JSON.stringify(report.or, null, 2));
