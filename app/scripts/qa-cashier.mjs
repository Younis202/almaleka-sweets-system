import { chromium } from "playwright";
import fs from "node:fs";
const out = "qa-out/cashier";
fs.mkdirSync(out, { recursive: true });
const base = (process.env.BASE ?? "http://localhost:3123") + "";
const b = await chromium.launch();
const report = { errors: [], screens: [], actions: [], leaks: [] };
const arD = { "0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩" };
async function login(p, locale = "ar", code = "matafi1", pin = "4444") {
  await p.goto(`${base}/login`, { waitUntil: "networkidle" });
  await p.evaluate((l) => { localStorage.setItem("almaleka-locale", l); sessionStorage.clear(); }, locale);
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill(code);
  for (const d of pin) await p.getByRole("button", { name: locale === "ar" ? arD[d] : d, exact: true }).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /دخول|Sign in|Log in|Login/ }).first().click();
  await p.waitForTimeout(1500);
  const gate = p.getByRole("button", { name: /ادخل بكل حاجة|Everything/ });
  if (await gate.count()) { await gate.first().evaluate((e) => e.click()); await p.waitForTimeout(800); }
  await p.waitForSelector("nav button[aria-label]", { timeout: 45000 });
  await p.waitForTimeout(900);
}
async function metrics(p, name) {
  const m = await p.evaluate(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    const st = [], tt = [], nn = [], cl = [];
    for (const e of document.querySelectorAll("body *")) {
      if (!vis(e)) continue;
      const r = e.getBoundingClientRect(), s = getComputedStyle(e);
      const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (own && parseFloat(s.fontSize) < 16) st.push(`${e.textContent.trim().slice(0, 30)}:${s.fontSize}`);
      if (e.matches("button,input,select,textarea,a[href]") && (r.height < 44 || r.width < 24))
        tt.push(`${(e.innerText || e.getAttribute("aria-label") || "").trim().slice(0, 30)}:${Math.round(r.width)}x${Math.round(r.height)}`);
      if (e.matches("button,a[href]") && !(e.innerText || "").trim() && !e.getAttribute("aria-label") && !e.getAttribute("title")) nn.push(e.tagName);
      if (r.right > innerWidth + 1 || r.left < -1) cl.push(`${e.textContent.trim().slice(0, 30)}:${Math.round(r.left)}-${Math.round(r.right)}`);
    }
    return { dir: document.documentElement.dir, overflowX: document.documentElement.scrollWidth - innerWidth,
      smallText: [...new Set(st)].slice(0, 8), smallTouch: [...new Set(tt)].slice(0, 8),
      noName: nn.length, clipped: [...new Set(cl)].slice(0, 8),
      arabic: (document.body.innerText.match(/[؀-ۿ]/g) || []).length };
  });
  report.screens.push({ name, ...m });
  console.log(name, JSON.stringify(m));
  return m;
}
const shot = (p, n) => p.screenshot({ path: `${out}/${n}.png` });
async function act(p, label, fn) {
  try {
    await fn(); await p.waitForTimeout(800);
    const toast = await p.locator('[role="status"],[role="alert"]').allInnerTexts().catch(() => []);
    report.actions.push(`${label} OK toast=${toast.join("|").slice(0, 200)}`);
  } catch (e) { report.actions.push(`${label} FAIL ${e.message.split("\n")[0].slice(0, 220)}`); }
  console.log(report.actions.at(-1));
}
async function leakCheck(p, screen) {
  const t = await p.locator("body").innerText();
  const hits = ["هامش", "تكلفة الوحدة", "قيمة المخزون", "المحاسبة", "ETA", "الإعدادات والمستخدمون",
    "مستني اعتمادك", "اعتمد التحويل", "Margin", "Accounting", "unit cost", "Stock value"]
    .filter((w) => t.includes(w));
  report.leaks.push(`${screen}: ${hits.join(",") || "clean"}`);
  console.log("LEAK", screen, hits.join(",") || "clean");
}
const navLabels = (p) => p.locator("nav button[aria-label]").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));

// ===== manager PIN: temporary PIN cannot approve discounts until changed =====
{
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push("mgr:" + e.message));
  try {
    await login(p, "ar", "admin", "222222");
    await p.goto(`${base}/change-pin`, { waitUntil: "networkidle" });
    await p.getByLabel("الرقم الحالي", { exact: true }).fill("222222");
    await p.getByLabel(/الرقم الجديد \(٤/).fill("135790");
    await p.getByLabel("تأكيد الرقم الجديد", { exact: true }).fill("135790");
    await p.getByRole("button", { name: "حفظ" }).click();
    await p.waitForTimeout(1800);
    report.actions.push("manager-pin-changed url=" + p.url());
  } catch (e) { report.actions.push("manager-pin-change skipped/fail " + e.message.split("\n")[0].slice(0, 160)); }
  await ctx.close();
}

// ===== AR full cashier journey =====
{
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error") report.errors.push(m.text()); });
  await login(p, "ar");
  report.actions.push("landing h1=" + await p.locator("h1").innerText());
  const labels = await navLabels(p);
  report.actions.push("ar-nav=" + labels.join(","));
  const nav = p.locator("nav button[aria-label]");
  const go = async (l) => { const i = labels.indexOf(l); if (i < 0) throw new Error("nav missing " + l); await nav.nth(i).evaluate((e) => e.click()); await p.waitForTimeout(700); };

  // POS landing: weight + piece + box, 5% discount (within cap), cash + change, receipt
  await metrics(p, "ar-pos"); await leakCheck(p, "pos"); await shot(p, "ar-01-pos");
  await act(p, "sale-weight-piece-box-discount5", async () => {
    await p.locator("main button").filter({ hasText: "بسبوسة سمن بلدي" }).first().click(); await p.waitForTimeout(300);
    await p.getByRole("button", { name: "غربي", exact: true }).click(); await p.waitForTimeout(400);
    await p.locator("main button").filter({ hasText: "جاتوه شوكولاتة" }).first().click(); await p.waitForTimeout(300);
    await p.getByRole("button", { name: "تورت وعلب", exact: true }).click(); await p.waitForTimeout(400);
    await p.locator("main button").filter({ hasText: "علبة مشكل شرقي ١ كجم" }).first().click(); await p.waitForTimeout(300);
    await p.getByRole("button", { name: "٥٪", exact: true }).click();
    await p.getByRole("button", { name: /٥٠٠|500/ }).first().click();
    await shot(p, "ar-02-cart");
    await p.getByRole("button", { name: /إتمام البيع/ }).click(); await p.waitForTimeout(2600);
    report.actions.push(" receipt=" + (await p.locator("main").innerText()).replace(/\n+/g, "|").slice(0, 300));
  });
  await shot(p, "ar-03-receipt");
  await act(p, "receipt-print-popup", async () => {
    const [pop] = await Promise.all([ctx.waitForEvent("page", { timeout: 8000 }),
      p.getByRole("button", { name: /اطبع الإيصال/ }).click()]);
    await pop.waitForTimeout(600);
    report.actions.push(" print-title=" + await pop.title());
    await pop.close();
    await p.getByRole("button", { name: "فاتورة جديدة" }).last().click(); await p.waitForTimeout(400);
  });

  // discount above cap: wrong manager PIN rejected, right one completes
  await act(p, "sale-discount10-manager-pin", async () => {
    await p.getByRole("button", { name: "الكل", exact: true }).click(); await p.waitForTimeout(400);
    await p.locator("main button").filter({ hasText: "كنافة بالقشطة" }).first().click(); await p.waitForTimeout(300);
    await p.getByRole("button", { name: "١٠٪", exact: true }).click(); await p.waitForTimeout(300);
    const pin = p.locator('input[type="password"]').first();
    await pin.fill("000000");
    await p.getByRole("button", { name: /إتمام البيع/ }).click(); await p.waitForTimeout(1200);
    report.actions.push(" wrong-pin-toast=" + (await p.locator('[role="status"]').allInnerTexts()).join("|"));
    await pin.fill("135790");
    await p.getByRole("button", { name: "بالظبط", exact: true }).click();
    await p.getByRole("button", { name: /إتمام البيع/ }).click(); await p.waitForTimeout(2600);
    await p.getByRole("button", { name: "فاتورة جديدة" }).last().click(); await p.waitForTimeout(400);
  });
  await shot(p, "ar-04-discount-manager");

  // split payment
  await act(p, "sale-split-payment", async () => {
    await p.locator("main button").filter({ hasText: "بقلاوة فستق" }).first().click(); await p.waitForTimeout(300);
    await p.getByRole("button", { name: "مقسم", exact: true }).click(); await p.waitForTimeout(400);
    const inputs = p.locator('main input[inputmode="numeric"]');
    // half kilo baklava = 260: cash 100 + card 160
    await inputs.nth(0).fill("100"); await inputs.nth(1).fill("160");
    await shot(p, "ar-05-split");
    await p.getByRole("button", { name: /إتمام البيع/ }).click(); await p.waitForTimeout(2600);
    await p.getByRole("button", { name: "فاتورة جديدة" }).last().click(); await p.waitForTimeout(400);
  });

  // hold / recall / complete, then hold / cancel
  await act(p, "hold-recall-complete", async () => {
    await p.locator("main button").filter({ hasText: "مشبك" }).first().click(); await p.waitForTimeout(300);
    await p.getByRole("button", { name: /علّق/ }).click(); await p.waitForTimeout(1200);
    await p.getByRole("button", { name: /معلقة/ }).click(); await p.waitForTimeout(600);
    await shot(p, "ar-06-held");
    await p.getByRole("button", { name: "كمّلها", exact: true }).first().click(); await p.waitForTimeout(900);
    await p.getByRole("button", { name: "بالظبط", exact: true }).click();
    await p.getByRole("button", { name: /إتمام البيع/ }).click(); await p.waitForTimeout(1500);
    await p.getByRole("button", { name: "فاتورة جديدة" }).last().click(); await p.waitForTimeout(400);
  });
  await act(p, "hold-cancel", async () => {
    await p.locator("main button").filter({ hasText: "هريسة بندق" }).first().click(); await p.waitForTimeout(300);
    await p.getByRole("button", { name: /علّق/ }).click(); await p.waitForTimeout(1200);
    await p.getByRole("button", { name: /معلقة/ }).click(); await p.waitForTimeout(600);
    await p.getByRole("button", { name: "إلغاء المعلقة" }).first().click(); await p.waitForTimeout(1100);
    await p.getByRole("button", { name: "فاتورة", exact: true }).click(); await p.waitForTimeout(400);
  });

  // return partial (latest sale) with reason + refund method
  await act(p, "return-partial", async () => {
    await p.getByRole("button", { name: "مرتجع", exact: true }).click(); await p.waitForTimeout(600);
    await shot(p, "ar-07-return-list");
    await p.locator("main button").filter({ hasText: "اختار" }).first().click(); await p.waitForTimeout(600);
    await p.getByRole("button", { name: "زوّد المرتجع" }).first().click();
    await p.getByRole("button", { name: "عيب في الصنف" }).click();
    await shot(p, "ar-08-return");
    await p.getByRole("button", { name: /تسجيل المرتجع/ }).click(); await p.waitForTimeout(1500);
  });

  // offline queue + sync
  await act(p, "offline-queue-sync", async () => {
    await ctx.setOffline(true); await p.waitForTimeout(500);
    await p.locator("main button").filter({ hasText: "جلاش مكسرات" }).first().click(); await p.waitForTimeout(300);
    await p.getByRole("button", { name: "بالظبط", exact: true }).click();
    await p.getByRole("button", { name: /إتمام البيع/ }).click(); await p.waitForTimeout(2000);
    report.actions.push(" offline-body=" + (await p.locator("main").innerText()).includes("أوفلاين"));
    await shot(p, "ar-09-offline");
    await ctx.setOffline(false); await p.waitForTimeout(2500);
    const syncBtn = p.getByRole("button", { name: /مستنية مزامنة/ });
    if (await syncBtn.count()) { await syncBtn.first().click(); await p.waitForTimeout(2000); }
    report.actions.push(" queue-left=" + await p.evaluate(() => (JSON.parse(localStorage.getItem("almaleka-offline-sales") || "[]")).length));
    const nf = p.getByRole("button", { name: "فاتورة جديدة" }).last();
    if (await nf.count()) await nf.click();
    await p.waitForTimeout(500);
  });

  // today
  await go("حالة اليوم"); await metrics(p, "ar-today"); await leakCheck(p, "today"); await shot(p, "ar-10-today");
  await act(p, "today-text", async () => {
    report.actions.push(" today=" + (await p.locator("main").innerText()).replace(/\n+/g, "|").slice(0, 500));
    const sels = p.locator("main select");
    for (let i = 0; i < await sels.count(); i++)
      report.actions.push(` today-select${i}=` + (await sels.nth(i).locator("option").allInnerTexts()).join("/"));
  });

  // branches + transfer request (factory -> own branch)
  await go("الفروع والتحويلات"); await metrics(p, "ar-branches"); await leakCheck(p, "branches"); await shot(p, "ar-11-branches");
  await act(p, "transfer-request", async () => {
    await p.getByRole("button", { name: /اطلب تحويل|تحويل جديد/ }).first().click(); await p.waitForTimeout(500);
    const sels = p.locator("main select");
    report.actions.push(" from-opts=" + (await sels.nth(0).locator("option").allInnerTexts()).join("/"));
    report.actions.push(" to-opts=" + (await sels.nth(1).locator("option").allInnerTexts()).join("/"));
    await shot(p, "ar-12-transfer-form");
    await p.locator('main input[inputmode="decimal"]').first().fill("2");
    await p.getByRole("button", { name: /ابعت الطلب للمدير|إنشاء التحويل/ }).click(); await p.waitForTimeout(1400);
  });
  await shot(p, "ar-13-transfer-created");

  // cakes: create with deposit, advance existing PREP to ready + collect balance
  await go("طلبات التورت"); await metrics(p, "ar-cakes"); await leakCheck(p, "cakes"); await shot(p, "ar-14-cakes");
  await act(p, "cake-create-deposit", async () => {
    const inputs = p.locator("main input");
    const sels = p.locator("main select");
    report.actions.push(" cake-branch-opts=" + (await sels.first().locator("option").allInnerTexts()).join("/"));
    await inputs.nth(0).fill("زبون الجولة");
    await inputs.nth(1).fill("01001234567");
    await inputs.nth(2).fill("تورتة شوكولاتة وسط");
    await inputs.nth(3).fill("مبروك");
    const dt = new Date(Date.now() + 86400_000); dt.setHours(18, 0, 0, 0);
    await p.locator('input[type="datetime-local"]').fill(dt.toISOString().slice(0, 16));
    await inputs.nth(5).fill("800"); await inputs.nth(6).fill("300");
    await p.getByRole("button", { name: /سجّل الطلب/ }).click(); await p.waitForTimeout(1500);
  });
  await act(p, "cake-ready-collect", async () => {
    const ready = p.getByRole("button", { name: /علّم جاهز/ }).first();
    if (await ready.count()) { await ready.click(); await p.waitForTimeout(1300); }
    await p.getByRole("button", { name: /جاهز/ }).first().click(); await p.waitForTimeout(600);
    await shot(p, "ar-15-cake-ready");
    await p.getByRole("button", { name: /سلّم واقبض الباقي/ }).first().click(); await p.waitForTimeout(1500);
  });

  // inventory + waste
  await go("المخزون والصلاحية"); await metrics(p, "ar-inventory"); await leakCheck(p, "inventory"); await shot(p, "ar-16-inventory");
  await act(p, "inventory-waste", async () => {
    await p.getByRole("button", { name: /تسجيل هالك/ }).first().click(); await p.waitForTimeout(500);
    await p.locator('main input[inputmode="decimal"]').first().fill("0.25");
    await p.locator('input[placeholder*="بايت"]').fill("بايت من امبارح");
    await shot(p, "ar-17-waste");
    await p.getByRole("button", { name: /^تسجيل الهالك$/ }).click(); await p.waitForTimeout(1400);
  });

  // messages if accessible
  if (labels.includes("المراسلات")) {
    await go("المراسلات"); await metrics(p, "ar-messages"); await leakCheck(p, "messages"); await shot(p, "ar-18-messages");
    await act(p, "message-create-ack-done", async () => {
      await p.locator('input[aria-label="عنوان الرسالة"]').fill("جولة الكاشير");
      await p.locator('textarea[aria-label="نص الرسالة"]').fill("الكنافة قربت تخلص في الفرع");
      const sels = p.locator("main select, aside select");
      report.actions.push(" msg-selects=" + await sels.count());
      await p.getByRole("button", { name: /ابعت جوه السيستم/ }).click(); await p.waitForTimeout(1400);
      const ack = p.getByRole("button", { name: /شفتها/ }).first();
      if (await ack.count()) { await ack.click(); await p.waitForTimeout(1000); }
      await p.getByRole("button", { name: /خلصت/ }).first().click(); await p.waitForTimeout(1300);
    });
    await shot(p, "ar-19-message-done");
  } else report.actions.push("messaging-nav MISSING");

  // shifts: expense, blind close, reopen
  await go("الورديات والقفل"); await metrics(p, "ar-shifts"); await leakCheck(p, "shifts"); await shot(p, "ar-20-shifts");
  await act(p, "drawer-expense", async () => {
    const nums = p.locator('main input[inputmode="numeric"]');
    await nums.nth(2).fill("75");
    await p.locator('input[placeholder*="اتصرف"]').fill("أكياس وتغليف");
    await p.getByRole("button", { name: /سجّل المصروف/ }).click(); await p.waitForTimeout(1400);
  });
  await act(p, "shift-blind-close-reopen", async () => {
    const sels = p.locator("main select");
    report.actions.push(" shift-branch-opts=" + (await sels.first().locator("option").allInnerTexts()).join("/"));
    await p.locator('input[aria-label*="المعدود"]').fill("15000");
    await shot(p, "ar-21-blind-close");
    await p.getByRole("button", { name: /^اقفل الوردية$/ }).click(); await p.waitForTimeout(1600);
    report.actions.push(" after-close=" + (await p.locator("main").innerText()).replace(/\n+/g, "|").slice(0, 350));
    await p.getByRole("button", { name: /افتح الوردية/ }).click(); await p.waitForTimeout(1500);
  });
  await shot(p, "ar-22-shift-reopened");

  // search: product, message, expense, unknown
  for (const q of ["بسبوسة", "رسالة", "مصروف", "حاجةمشموجودة"]) {
    await act(p, `search-${q}`, async () => {
      const s = p.locator('input[aria-label="دوّر في النظام"]');
      if (!(await s.count())) { await go("حالة اليوم"); }
      const s2 = p.locator('input[aria-label="دوّر في النظام"]');
      await s2.fill(q); await s2.press("Enter"); await p.waitForTimeout(700);
      report.actions.push(" h1=" + await p.locator("h1").innerText());
    });
  }

  // voice typed: margin w/ customer present, sales, stock, cakes, pos-add, production/approve refusals
  await act(p, "voice-open", async () => {
    await p.getByRole("button", { name: /اتكلم/ }).first().click(); await p.waitForTimeout(700);
  });
  await metrics(p, "ar-voice"); await leakCheck(p, "voice"); await shot(p, "ar-23-voice");
  const voiceCmd = async (cmd) => {
    const inp = p.locator('input[aria-label="اكتب الأمر"]');
    await inp.fill(cmd); await inp.press("Enter"); await p.waitForTimeout(800);
    const dlg = await p.locator('[role="dialog"][aria-label="الصوت"]').innerText();
    report.actions.push(` voice[${cmd}]=` + dlg.replace(/\n+/g, "|").slice(0, 320));
  };
  await act(p, "voice-margin-customer", () => voiceCmd("الهامش كام؟"));
  await act(p, "voice-sales", () => voiceCmd("بيعنا كام النهاردة؟"));
  await act(p, "voice-stock", () => voiceCmd("باقي الكنافة كام في الفرع؟"));
  await act(p, "voice-cakes", () => voiceCmd("طلبات التورت اللي تسليمها النهاردة إيه؟"));
  await act(p, "voice-production-refuse", async () => {
    await voiceCmd("انتج تشغيلة بسبوسة");
    const pin = p.locator('input[aria-label="الرقم السري"]');
    if (await pin.count()) { await pin.fill("4444"); await p.getByRole("button", { name: /أكّد/ }).click(); await p.waitForTimeout(1300); }
  });
  await act(p, "voice-approve-refuse", async () => {
    if (!(await p.locator('[role="dialog"][aria-label="الصوت"]').count())) {
      await p.getByRole("button", { name: /اتكلم/ }).first().click(); await p.waitForTimeout(600);
    }
    await voiceCmd("اعتمد التحويل اللي مستني");
    const pin = p.locator('input[aria-label="الرقم السري"]');
    if (await pin.count()) { await pin.fill("4444"); await p.getByRole("button", { name: /أكّد/ }).click(); await p.waitForTimeout(1300); }
  });
  await act(p, "voice-pos-add", async () => {
    if (!(await p.locator('[role="dialog"][aria-label="الصوت"]').count())) {
      await p.getByRole("button", { name: /اتكلم/ }).first().click(); await p.waitForTimeout(600);
    }
    await voiceCmd("ضيف نص كيلو بسبوسة");
    await p.getByRole("button", { name: /أكّد/ }).click(); await p.waitForTimeout(900);
    report.actions.push(" h1=" + await p.locator("h1").innerText());
    const close = p.locator('[role="dialog"][aria-label="الصوت"]').getByRole("button", { name: "اقفل" });
    if (await close.count()) await close.click();
    await p.waitForTimeout(400);
    await shot(p, "ar-24-voice-added");
  });

  // theme + language switch loader
  await act(p, "theme-dark", async () => {
    await p.getByRole("button", { name: "تبديل الثيم" }).click(); await p.waitForTimeout(600);
    await shot(p, "ar-25-dark");
    await p.getByRole("button", { name: "تبديل الثيم" }).click(); await p.waitForTimeout(400);
  });
  await act(p, "lang-switch-loader", async () => {
    await p.getByRole("button", { name: "English" }).click();
    await p.waitForTimeout(150);
    report.actions.push(" loader=" + (await p.locator("body").innerText()).includes("Switching to English"));
    await p.waitForTimeout(1600);
    report.actions.push(" dir=" + await p.evaluate(() => document.documentElement.dir));
  });
  await metrics(p, "en-after-switch"); await shot(p, "en-01-after-switch");
  await act(p, "logout", async () => {
    await p.locator("nav button[aria-label]").last().click({ force: true });
    await p.waitForTimeout(1500);
    report.actions.push(" url=" + p.url());
  });
  await ctx.close();
}

// ===== manager approves cashier transfer, cashier receives =====
{
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push("mgr2:" + e.message));
  await act(p, "manager-approve-transfer", async () => {
    await login(p, "ar", "admin", "135790");
    const labels = await navLabels(p);
    await p.locator("nav button[aria-label]").nth(labels.indexOf("الفروع والتحويلات")).evaluate((e) => e.click());
    await p.waitForTimeout(800);
    await p.evaluate(() => { const btns=[...document.querySelectorAll("button")].filter(b=>b.textContent.trim()==="اعتمد");
      const target=btns.find(b=>{let el=b; for(let i=0;i<6&&el;i++){ if(el.textContent.includes("تح-٣") && !el.textContent.includes("تح-٦")) return true; el=el.parentElement;} return false;}) || btns[btns.length-1];
      target.click(); });
    await p.waitForTimeout(1500);
  });
  await ctx.close();
  const ctx2 = await b.newContext({ viewport: { width: 1920, height: 1080 } });
  const p2 = await ctx2.newPage();
  p2.on("pageerror", (e) => report.errors.push("recv:" + e.message));
  await login(p2, "ar", "abdulalim1", "6666");
  const labels = await navLabels(p2);
  await p2.locator("nav button[aria-label]").nth(labels.indexOf("الفروع والتحويلات")).evaluate((e) => e.click());
  await p2.waitForTimeout(800);
  await act(p2, "cashier-receive-transfer", async () => {
    await p2.getByRole("button", { name: /تأكيد الاستلام/ }).first().evaluate((e) => e.click());
    await p2.waitForTimeout(1500);
  });
  await shot(p2, "ar-26-transfer-received");
  await ctx2.close();
}

// ===== EN screens + EN sale =====
{
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push("EN:" + e.message));
  await login(p, "en");
  const labels = await navLabels(p);
  report.actions.push("en-nav=" + labels.join(","));
  const nav = p.locator("nav button[aria-label]");
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i];
    if (/theme|Log out|Sign out|العربية|English/i.test(l)) continue;
    await nav.nth(i).evaluate((e) => e.click()); await p.waitForTimeout(650);
    await metrics(p, `en-${l}`); await leakCheck(p, `en-${l}`); await shot(p, `en-screen-${i}`);
  }
  await act(p, "en-sale", async () => {
    const posIdx = labels.findIndex((l) => /Cashier|POS/i.test(l));
    await nav.nth(posIdx).evaluate((e) => e.click()); await p.waitForTimeout(700);
    await p.locator("main button").filter({ hasText: /Basbousa|بسبوسة/ }).first().click();
    await p.waitForTimeout(400);
    await p.getByRole("button", { name: /Exact|تمام|بالظبط/ }).click();
    await p.getByRole("button", { name: /Complete|Checkout|إتمام/ }).click();
    await p.waitForTimeout(1600);
    report.actions.push(" en-receipt=" + (await p.locator("main").innerText()).replace(/\n+/g, "|").slice(0, 250));
  });
  await shot(p, "en-02-sale");
  await ctx.close();
}

// ===== widths: key screens AR+EN =====
for (const [w, h] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
  for (const locale of ["ar", "en"]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h } });
    const p = await ctx.newPage();
    p.on("pageerror", (e) => report.errors.push(`${locale}-${w}:` + e.message));
    await login(p, locale);
    await metrics(p, `${locale}-pos-${w}`); await shot(p, `${locale}-pos-${w}`);
    const labels = await navLabels(p);
    const nav = p.locator("nav button[aria-label]");
    for (const target of locale === "ar"
      ? ["حالة اليوم", "طلبات التورت", "الورديات والقفل", "المراسلات"]
      : ["Today's status", "Cake orders", "Shifts and closing", "Messages"]) {
      const idx = labels.findIndex((l) => l === target);
      if (idx < 0) { report.actions.push(`${locale}-${w} nav-missing ${target}`); continue; }
      await nav.nth(idx).evaluate((e) => e.click()); await p.waitForTimeout(600);
      await metrics(p, `${locale}-${target}-${w}`);
      if (w === 390) await shot(p, `${locale}-${target.replace(/\s+/g, "-")}-390`);
    }
    await ctx.close();
  }
}

// ===== change PIN (last: new PIN then login with it) =====
{
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push("pin:" + e.message));
  await act(p, "cashier-change-pin", async () => {
    await login(p, "ar");
    await p.goto(`${base}/change-pin`, { waitUntil: "networkidle" });
    await metrics(p, "ar-change-pin"); await shot(p, "ar-27-change-pin");
    await p.getByLabel("الرقم الحالي", { exact: true }).fill("4444");
    await p.getByLabel(/الرقم الجديد \(٤/).fill("8642");
    await p.getByLabel("تأكيد الرقم الجديد", { exact: true }).fill("8642");
    await p.getByRole("button", { name: "حفظ" }).click();
    await p.waitForTimeout(1800);
    report.actions.push(" url=" + p.url());
    await p.locator("nav button[aria-label]").last().click({ force: true });
    await p.waitForTimeout(1300);
    await login(p, "ar", "matafi1", "8642");
    report.actions.push(" relogin-new-pin h1=" + await p.locator("h1").innerText());
  });
  await ctx.close();
}

fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
console.log("\nACTIONS\n" + report.actions.join("\n"));
console.log("\nLEAKS\n" + report.leaks.join("\n"));
console.log("\nERRORS", report.errors.slice(0, 10));
const bad = report.screens.filter((s) => s.overflowX > 1 || s.smallText.length || s.smallTouch.length || s.noName || s.clipped.length);
console.log(`\nMEASURED ${report.screens.length} screens, BAD ${bad.length}`);
for (const s of bad) console.log("BAD", s.name, JSON.stringify(s));
await b.close();
