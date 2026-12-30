import { chromium } from "playwright";
import fs from "node:fs";
const out = "qa-out/factory";
fs.mkdirSync(out, { recursive: true });
const base = (process.env.BASE ?? "http://localhost:3123") + "";
const b = await chromium.launch();
const report = { errors: [], screens: [], actions: [], leaks: [] };
const arD = { "0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩" };
async function login(p, locale = "ar") {
  await p.goto(`${base}/login`, { waitUntil: "networkidle" });
  await p.evaluate((l) => { localStorage.setItem("almaleka-locale", l); sessionStorage.clear(); }, locale);
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill("factory");
  for (const d of "3333") await p.getByRole("button", { name: locale === "ar" ? arD[d] : d, exact: true }).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /دخول|Sign in|Log in|Login/ }).first().click();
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
  } catch (e) { report.actions.push(`${label} FAIL ${e.message.split("\n")[0].slice(0, 200)}`); }
  console.log(report.actions.at(-1));
}
async function leakCheck(p, screen) {
  const t = await p.locator("body").innerText();
  const hits = ["هامش", "الدرج", "مبيعات اليوم", "مبيعات الفترة", "عربون معانا", "باقي عند التسليم", "إجمالي", "Margin", "drawer"]
    .filter((w) => t.includes(w));
  report.leaks.push(`${screen}: ${hits.join(",") || "clean"}`);
  console.log("LEAK", screen, hits.join(",") || "clean");
}

// ===== AR full factory journey =====
{
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error") report.errors.push(m.text()); });
  await login(p, "ar");
  report.actions.push("landing h1=" + await p.locator("h1").innerText());
  const nav = p.locator("nav button[aria-label]");
  const labels = await nav.evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
  report.actions.push("ar-nav=" + labels.join(","));
  const go = async (l) => { const i = labels.indexOf(l); if (i < 0) throw new Error("nav missing " + l); await nav.nth(i).click(); await p.waitForTimeout(700); };

  // production (landing): register run with waste + reason
  await metrics(p, "ar-production"); await leakCheck(p, "production"); await shot(p, "ar-01-production");
  await act(p, "production-waste-run", async () => {
    const actual = p.locator('main input[inputmode="decimal"]').first();
    const expected = parseFloat((await actual.inputValue()).replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace("٫", "."));
    await actual.fill(String(Math.max(0.5, expected - 0.6)));
    await p.locator('input[placeholder*="حواف"]').fill("حواف صاج");
    await p.getByRole("button", { name: /تسجيل التشغيلة/ }).click();
    await p.waitForTimeout(1200);
  });
  await shot(p, "ar-02-production-done");
  // recipe switch keeps stale actual? (defect probe)
  await act(p, "recipe-switch-actual", async () => {
    const actual = p.locator('main input[inputmode="decimal"]').first();
    await actual.fill("999");
    const recipes = p.locator("main button").filter({ hasText: /تكلفة/ });
    await recipes.nth(1).click(); await p.waitForTimeout(500);
    report.actions.push(" actual-after-switch=" + await p.locator('main input[inputmode="decimal"]').first().inputValue());
  });

  // today
  await go("حالة اليوم"); await metrics(p, "ar-today"); await leakCheck(p, "today"); await shot(p, "ar-03-today");

  // branches + transfer create
  await go("الفروع والتحويلات"); await metrics(p, "ar-branches"); await leakCheck(p, "branches"); await shot(p, "ar-04-branches");
  await act(p, "transfer-create", async () => {
    await p.getByRole("button", { name: /تحويل جديد/ }).first().click(); await p.waitForTimeout(500);
    const sels = p.locator("main select");
    report.actions.push(" from-opts=" + (await sels.nth(0).locator("option").allInnerTexts()).join("/"));
    report.actions.push(" to-opts=" + (await sels.nth(1).locator("option").allInnerTexts()).join("/"));
    await p.locator('main input[inputmode="decimal"]').first().fill("2");
    await p.getByRole("button", { name: /إنشاء التحويل/ }).click(); await p.waitForTimeout(1200);
  });
  await shot(p, "ar-05-transfer-created");
  await act(p, "transfer-buttons", async () => {
    const btns = await p.locator("main button").allInnerTexts();
    report.actions.push(" branch-btns=" + btns.join("/").slice(0, 300));
  });

  // cakes advance
  await go("طلبات التورت"); await metrics(p, "ar-cakes"); await leakCheck(p, "cakes"); await shot(p, "ar-06-cakes");
  await act(p, "cake-advance", async () => {
    await p.getByRole("button", { name: /ابدأ التحضير|علّم جاهز/ }).first().click(); await p.waitForTimeout(1200);
  });
  await shot(p, "ar-07-cake-advanced");

  // inventory: purchase + waste
  await go("المخزون والصلاحية"); await metrics(p, "ar-inventory"); await leakCheck(p, "inventory"); await shot(p, "ar-08-inventory");
  await act(p, "purchase-raw", async () => {
    const sels = p.locator("main select");
    const counts = [];
    for (let i = 0; i < await sels.count(); i++) counts.push(await sels.nth(i).locator("option").count());
    report.actions.push(" inv-select-opts=" + counts.join(","));
    const nums = p.locator('main input[inputmode="decimal"]');
    await nums.nth(0).fill("10"); await nums.nth(1).fill("40");
    await p.getByRole("button", { name: /سجّل الشراء/ }).click(); await p.waitForTimeout(1200);
  });
  await shot(p, "ar-09-purchase");
  await act(p, "inventory-waste", async () => {
    await p.getByRole("button", { name: /تسجيل هالك/ }).first().click(); await p.waitForTimeout(500);
    const branchSel = p.locator("main select").nth(3);
    report.actions.push(" waste-branch=" + await branchSel.evaluate((e) => e.options[e.selectedIndex]?.text));
    const nums = p.locator('main input[inputmode="decimal"]');
    await nums.nth(2).fill("0.5");
    await p.locator('input[placeholder*="بايت"]').fill("بايت");
    await p.getByRole("button", { name: /^تسجيل الهالك$/ }).click(); await p.waitForTimeout(1200);
  });

  await act(p, "factory-expense", async () => {
    await p.locator('main input[inputmode="numeric"]').last().fill("150");
    await p.getByRole("button", { name: /سجّل مصروف المصنع/ }).click(); await p.waitForTimeout(1200);
  });
  // shifts if present
  if (labels.includes("الورديات والقفل")) {
    await go("الورديات والقفل"); await metrics(p, "ar-shifts"); await leakCheck(p, "shifts"); await shot(p, "ar-10-shifts");
  }
  // messaging if present
  if (labels.includes("المراسلات")) {
    await go("المراسلات"); await metrics(p, "ar-messages"); await shot(p, "ar-11-messages");
    await act(p, "message-create", async () => {
      await p.locator('input[aria-label="عنوان الرسالة"]').fill("جولة المصنع");
      await p.locator('textarea[aria-label="نص الرسالة"]').fill("التشغيلة خلصت والتحويل جاهز");
      await p.getByRole("button", { name: /ابعت جوه السيستم/ }).click(); await p.waitForTimeout(1200);
    });
    await act(p, "message-ack-done", async () => {
      const ack = p.getByRole("button", { name: /شفتها/ }).first();
      if (await ack.count()) { await ack.click(); await p.waitForTimeout(900); }
      await p.getByRole("button", { name: /خلصت/ }).first().click(); await p.waitForTimeout(1200);
    });
    await shot(p, "ar-12-message-done");
  } else report.actions.push("messaging-nav MISSING");

  // search product + message
  await act(p, "search-product", async () => {
    const s = p.locator('input[aria-label="دوّر في النظام"]');
    await s.fill("بسبوسة"); await s.press("Enter"); await p.waitForTimeout(700);
    report.actions.push(" h1=" + await p.locator("h1").innerText());
  });
  await act(p, "search-message", async () => {
    const s = p.locator('input[aria-label="دوّر في النظام"]');
    await s.fill("رسالة"); await s.press("Enter"); await p.waitForTimeout(700);
    report.actions.push(" h1=" + await p.locator("h1").innerText());
  });

  // voice typed: waste query, sales query (leak probe), production command with PIN
  await act(p, "voice-open", async () => {
    await p.getByRole("button", { name: /اتكلم/ }).first().click(); await p.waitForTimeout(700);
  });
  await metrics(p, "ar-voice"); await shot(p, "ar-13-voice");
  const voiceCmd = async (cmd) => {
    const inp = p.locator('input[aria-label="اكتب الأمر"]');
    await inp.fill(cmd); await inp.press("Enter"); await p.waitForTimeout(800);
    const dlg = await p.locator('[role="dialog"][aria-label="الصوت"]').innerText();
    report.actions.push(` voice[${cmd}]=` + dlg.replace(/\n+/g, "|").slice(0, 350));
  };
  await act(p, "voice-waste", () => voiceCmd("الهالك كام؟"));
  await act(p, "voice-sales", () => voiceCmd("بيعنا كام النهاردة؟"));
  await act(p, "voice-production", async () => {
    await voiceCmd("انتج تشغيلة بسبوسة");
    await p.locator('input[aria-label="الرقم السري"]').fill("3333");
    await p.getByRole("button", { name: /أكّد/ }).click(); await p.waitForTimeout(1500);
  });
  await act(p, "voice-approve-transfer", async () => {
    const openBtn = p.getByRole("button", { name: /اتكلم/ }).first();
    if (!(await p.locator('[role="dialog"][aria-label="الصوت"]').count())) { await openBtn.click(); await p.waitForTimeout(600); }
    await voiceCmd("اعتمد التحويل اللي مستني");
  });
  await p.keyboard.press("Escape").catch(() => {});
  await act(p, "voice-close", async () => {
    const c = p.locator('[role="dialog"][aria-label="الصوت"]').getByRole("button", { name: "اقفل" });
    if (await c.count()) await c.click(); await p.waitForTimeout(400);
  });

  // theme toggle
  await act(p, "theme-dark", async () => {
    await p.getByRole("button", { name: "تبديل الثيم" }).click(); await p.waitForTimeout(600);
    await shot(p, "ar-14-dark");
    await p.getByRole("button", { name: "تبديل الثيم" }).click(); await p.waitForTimeout(400);
  });
  // language switch with loader
  await act(p, "lang-switch-loader", async () => {
    await p.getByRole("button", { name: "English" }).click();
    await p.waitForTimeout(150);
    report.actions.push(" loader=" + (await p.locator("body").innerText()).includes("Switching to English"));
    await p.waitForTimeout(1600);
    report.actions.push(" dir=" + await p.evaluate(() => document.documentElement.dir));
  });
  await metrics(p, "en-after-switch"); await shot(p, "en-01-after-switch");
  // logout / login
  await act(p, "logout", async () => {
    await p.locator("nav button[aria-label]").last().click({ force: true }); // dev overlay badge covers bottom-left in dev only await p.waitForTimeout(1500);
    report.actions.push(" url=" + p.url());
  });
  await ctx.close();
}

// ===== EN screens =====
{
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push("EN:" + e.message));
  await login(p, "en");
  const nav = p.locator("nav button[aria-label]");
  const labels = await nav.evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
  report.actions.push("en-nav=" + labels.join(","));
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i];
    if (/theme|Log out|Sign out|العربية|English/i.test(l)) continue;
    await nav.nth(i).click(); await p.waitForTimeout(650);
    await metrics(p, `en-${l}`); await leakCheck(p, `en-${l}`); await shot(p, `en-screen-${i}`);
  }
  await ctx.close();
}

// ===== widths: key screens AR+EN =====
for (const [w, h] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
  for (const locale of ["ar", "en"]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h } });
    const p = await ctx.newPage();
    p.on("pageerror", (e) => report.errors.push(`${locale}-${w}:` + e.message));
    await login(p, locale);
    await metrics(p, `${locale}-production-${w}`); await shot(p, `${locale}-production-${w}`);
    const nav = p.locator("nav button[aria-label]");
    const labels = await nav.evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
    for (const target of locale === "ar"
      ? ["حالة اليوم", "المخزون والصلاحية", "طلبات التورت", "المراسلات"]
      : ["Today's status", "Stock and expiry", "Cake orders", "Messages"]) {
      const idx = labels.findIndex((l) => l === target);
      if (idx < 0) { report.actions.push(`${locale}-${w} nav-missing ${target}`); continue; }
      await nav.nth(idx).click(); await p.waitForTimeout(600);
      await metrics(p, `${locale}-${target}-${w}`);
      if (w === 390) await shot(p, `${locale}-${target.replace(/\s+/g, "-")}-390`);
    }
    await ctx.close();
  }
}
fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
console.log("\nACTIONS\n" + report.actions.join("\n"));
console.log("\nLEAKS\n" + report.leaks.join("\n"));
console.log("\nERRORS", report.errors.slice(0, 10));
const bad = report.screens.filter((s) => s.overflowX > 1 || s.smallText.length || s.smallTouch.length || s.noName || s.clipped.length);
console.log(`\nMEASURED ${report.screens.length} screens, BAD ${bad.length}`);
for (const s of bad) console.log("BAD", s.name, JSON.stringify(s));
await b.close();
