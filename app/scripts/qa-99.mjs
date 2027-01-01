// QA ٩٨ — كل الصفحات والتابات والحالات 1920 + موبايل 390 + دارك + إنجليزي.
// قياسات: overflow أفقي، أهداف لمس صغيرة، خط نمل، نص باهت، قصّ نص.
// الاستخدام: node scripts/qa-98.mjs [outDir]  (السيرفر شغال على 3123)
import { chromium } from "playwright";
import fs from "node:fs";
const BASE = "http://127.0.0.1:3123";
const out = process.argv[2] || "/home/hatch/workspace/almaleka/qa-98";
fs.mkdirSync(out, { recursive: true });
const PAGES = [["today","/today"],["simple","/simple"],["pos","/pos"],["cakes","/cakes"],
 ["shifts","/shifts"],["messages","/messages"],["production","/production"],["branches","/branches"],
 ["inventory","/inventory"],["catalog","/catalog"],["owner","/owner"],["accounting","/accounting"],
 ["people","/people"],["settings","/settings"]];
const report = [];
const b = await chromium.launch();

async function login(w, h, opts = {}) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  if (opts.dark) await ctx.addInitScript(() => localStorage.setItem("almaleka-theme", "dark"));
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.push({ pageerror: e.message.slice(0, 200) }));
  await go(p, BASE + "/login");
  await p.waitForTimeout(600);
  if (opts.shotLogin) await p.screenshot({ path: `${out}/${opts.shotLogin}.png` });
  await p.waitForTimeout(900);
  await p.locator("input").first().fill("owner");
  if ((await p.locator("input").first().inputValue()) !== "owner") {
    await p.waitForTimeout(600); await p.locator("input").first().fill("owner");
  }
  const digs = "١٢٣٤٥٦";
  for (const d of "123456") await p.getByRole("button", { name: digs[Number(d) - 1], exact: true }).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /دخول/ }).first().click();
  await p.waitForTimeout(2200);
  await p.locator("button").filter({ hasText: /كل حاجة/ }).last().click().catch(() => {});
  await p.waitForTimeout(700);
  return [ctx, p];
}

async function metrics(p, label) {
  const r = await p.evaluate(() => {
    const vis = (el) => { const s = getComputedStyle(el), r = el.getBoundingClientRect();
      return s.visibility !== "hidden" && s.display !== "none" && r.width > 0 && r.height > 0; };
    const small = [], tiny = [], faint = [], trunc = [];
    for (const el of document.querySelectorAll("button,a,summary,select,input,[role=tab]")) {
      if (!vis(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.height < 36 || (r.width < 36 && el.tagName !== "INPUT"))
        small.push(`${(el.textContent || el.getAttribute("aria-label") || el.tagName).trim().slice(0, 28)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    for (const el of document.querySelectorAll("main *,aside *")) {
      if (!vis(el) || !el.children.length === false) continue;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!own) continue;
      const s = getComputedStyle(el), fs = parseFloat(s.fontSize);
      const t = el.textContent.trim().slice(0, 32);
      if (fs < 12) tiny.push(`${t} ${fs}px`);
      if (s.color === "rgb(156, 163, 175)" || s.color === "rgb(107, 114, 128)") faint.push(t);
      if (el.scrollWidth > el.clientWidth + 2 && s.overflowX === "hidden") trunc.push(t);
    }
    const western = [...document.querySelectorAll("main *")]
      .filter((el) => vis(el) && [...el.childNodes].some((n) => n.nodeType === 3 && /[0-9]/.test(n.textContent)))
      .map((el) => el.textContent.trim().slice(0, 40));
    return { sw: document.documentElement.scrollWidth, vw: innerWidth,
      western: [...new Set(western)].slice(0, 8), westernN: western.length,
      small: [...new Set(small)].slice(0, 14), smallN: small.length,
      tiny: [...new Set(tiny)].slice(0, 8), faint: [...new Set(faint)].slice(0, 8), faintN: faint.length,
      trunc: [...new Set(trunc)].slice(0, 8) };
  });
  report.push({ label, ...r, overflow: r.sw > r.vw + 2 });
  console.log(label, "sw", r.sw, "vw", r.vw, r.sw > r.vw + 2 ? "OVERFLOW" : "ok",
    "small", r.smallN, "faint", r.faintN, "western", r.westernN,
    r.western.slice(0, 3).join(" | "));
  return r;
}

async function go(p, url) {
  for (let i = 0; i < 3; i++) {
    try { await p.goto(url, { waitUntil: "domcontentloaded" }); return; }
    catch (e) { if (!/interrupted/.test(e.message) || i === 2) throw e; await p.waitForTimeout(700); }
  }
}
// ديسكتوب: كل صفحة + تاباتها
const [ctx, p] = await login(1920, 1080, { shotLogin: "login" });
for (const [name, path] of PAGES) {
  await go(p, BASE + path); await p.waitForTimeout(900);
  await metrics(p, name);
  await p.screenshot({ path: `${out}/${name}.png` });
  const n = await p.locator("[role=tab]").count();
  for (let i = 0; i < n; i++) {
    const t = p.locator("[role=tab]").nth(i);
    if (!(await t.count())) break;
    const label = (await t.textContent({ timeout: 2000 }).catch(() => ""))?.trim().slice(0, 24) || String(i);
    await t.click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(550);
    await metrics(p, `${name}/tab:${label}`);
    await p.screenshot({ path: `${out}/${name}-tab${i + 1}.png` });
  }
}
// حالات: بحث، قائمة صف، صوت، ليه؟
await go(p, BASE + "/today"); await p.waitForTimeout(800);
await go(p, BASE + "/production"); await p.waitForTimeout(900);
const rowMenu = p.locator("summary").first();
if (await rowMenu.count()) { await rowMenu.click().catch(() => {}); await p.waitForTimeout(400);
  const why = p.locator("button").filter({ hasText: /ليه/ }).first();
  if (await why.count()) { await why.click().catch(() => {}); await p.waitForTimeout(500);
    await p.screenshot({ path: `${out}/state-why.png` }); await metrics(p, "state-why");
    await p.keyboard.press("Escape"); } }
// ٩٨: قرار بكرة الموحّد — سيناريوهات + إعدادات الطاقة/السيولة
await go(p, BASE + "/production"); await p.waitForTimeout(1000);
const decHead = p.getByRole("heading", { name: /قرار بكرة الموحّد/ }).first();
console.log("decision visible", await decHead.count());
if (await decHead.count()) {
  await decHead.scrollIntoViewIfNeeded(); await p.waitForTimeout(500);
  await metrics(p, "state-decision-balanced");
  await decHead.locator("xpath=ancestor::section[1]").screenshot({ path: `${out}/state-decision-balanced.png` });
  for (const [nm, label] of [["margin", /هامش/], ["service-cash", /خدمة وسيولة/]]) {
    const t = p.getByRole("tab", { name: label }).first();
    if (await t.count()) { await t.click(); await p.waitForTimeout(600);
      await metrics(p, `state-decision-${nm}`);
      await decHead.locator("xpath=ancestor::section[1]").screenshot({ path: `${out}/state-decision-${nm}.png` }); }
  }
  const decText = await p.locator("main").innerText();
  console.log("decision text sample", decText.slice(decText.indexOf("قرار بكرة الموحّد"), decText.indexOf("قرار بكرة الموحّد") + 700).replace(/\n/g, " | "));
}
await go(p, BASE + "/settings"); await p.waitForTimeout(900);
const opsTab = p.getByRole("tab", { name: /التشغيل|مهلة|طلب الخامات/ }).first();
if (await opsTab.count()) { await opsTab.click().catch(() => {}); await p.waitForTimeout(600); }
const capInput = p.locator("input[aria-label='طاقة المصنع في اليوم']").first();
console.log("capacity setting visible", await capInput.count());
if (await capInput.count()) { await capInput.scrollIntoViewIfNeeded(); await p.waitForTimeout(400);
  await metrics(p, "state-settings-ops97");
  await p.screenshot({ path: `${out}/state-settings-ops97.png` }); }
await go(p, BASE + "/today"); await p.waitForTimeout(800);
const voiceBtn = p.getByRole("button", { name: /اتكلم|Speak/ }).first();
if (await voiceBtn.count()) { await voiceBtn.click().catch(() => {}); await p.waitForTimeout(700);
  await p.screenshot({ path: `${out}/state-voice.png` }); await metrics(p, "state-voice");
  await p.keyboard.press("Escape"); await p.waitForTimeout(300); }
const search = p.locator("input[placeholder*='دوّر في النظام']").first();
await search.fill("بسبوسة"); await search.press("Enter"); await p.waitForTimeout(1200);
await p.screenshot({ path: `${out}/state-search.png` });
console.log("search landed", p.url());
// كاشير مليان: ضيف صنف متاح
await go(p, BASE + "/pos"); await p.waitForTimeout(900);
const item = p.locator("main button").filter({ hasText: /باقي/ }).first();
if (await item.count()) { await item.click().catch(() => {}); await p.waitForTimeout(600);
  await p.screenshot({ path: `${out}/state-pos-filled.png` }); await metrics(p, "state-pos-filled"); }
// قائمة ⋯ في التورت
await go(p, BASE + "/cakes"); await p.waitForTimeout(900);
const sum = p.locator("summary").first();
if (await sum.count()) { await sum.click().catch(() => {}); await p.waitForTimeout(400);
  await p.screenshot({ path: `${out}/state-rowmenu.png` }); await metrics(p, "state-rowmenu"); }
// رسالة جديدة (مودال/فورم)
await go(p, BASE + "/messages"); await p.waitForTimeout(900);
const compose = p.locator("button").filter({ hasText: /اكتب رسالة|رسالة جديدة/ }).first();
if (await compose.count()) { await compose.click().catch(() => {}); await p.waitForTimeout(600);
  await p.screenshot({ path: `${out}/state-compose.png` }); await metrics(p, "state-compose"); }
// ٩٦: قالب رسالة بدوسة + أرشيف + هالك خامة
const tpl = p.getByRole("button", { name: "نقص صنف" }).first();
if (await tpl.count()) { await tpl.click().catch(() => {}); await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/state-template.png` }); await metrics(p, "state-template"); }
await go(p, BASE + "/messages"); await p.waitForTimeout(900);
const arch = p.getByRole("tab", { name: /الأرشيف/ }).first();
if (await arch.count()) { await arch.click().catch(() => {}); await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/state-archive.png` }); await metrics(p, "state-archive"); }
await go(p, BASE + "/inventory"); await p.waitForTimeout(900);
const ingTab = p.getByRole("tab", { name: "خامة واحدة" }).first();
if (await ingTab.count()) { await ingTab.click().catch(() => {}); await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/state-ingredient-waste.png` }); await metrics(p, "state-ingredient-waste"); }
// صفحات مكملة ٩٠: قنوات الرسائل + القواعد + فورمات الناس/الإعدادات
await go(p, BASE + "/messages"); await p.waitForTimeout(900);
for (const [name, label] of [["messages-branch","الفروع"],["messages-factory","المصنع"],
  ["messages-management","الإدارة"],["messages-rules","القواعد"],["messages-all","الكل"]]) {
  const t = p.getByRole("tab", { name: new RegExp(label) }).first();
  if (await t.count()) { await t.click().catch(() => {}); await p.waitForTimeout(550);
    await metrics(p, name); await p.screenshot({ path: `${out}/${name}.png` }); }
}
await go(p, BASE + "/people"); await p.waitForTimeout(900);
const newEmp = p.getByRole("button", { name: "موظف جديد" }).first();
if (await newEmp.count()) { await newEmp.click().catch(() => {}); await p.waitForTimeout(600);
  await metrics(p, "state-employee-form"); await p.screenshot({ path: `${out}/state-employee-form.png` }); }
await go(p, BASE + "/settings"); await p.waitForTimeout(900);
const newUser = p.getByRole("button", { name: /مستخدم جديد/ }).first();
if (await newUser.count()) { await newUser.click().catch(() => {}); await p.waitForTimeout(700);
  await metrics(p, "state-user-form"); await p.screenshot({ path: `${out}/state-user-form.png` }); }
// منتقي التاريخ العربي ٩١: حضور + تعيين + ميعاد تورتة
await go(p, BASE + "/people"); await p.waitForTimeout(1000);
const attPicker = p.getByRole("button", { name: "يوم الحضور" }).first();
if (await attPicker.count()) { await attPicker.click(); await p.waitForTimeout(500);
  await metrics(p, "state-date-picker"); await p.screenshot({ path: `${out}/state-date-picker.png` });
  await p.getByRole("button", { name: "الشهر اللي فات" }).click(); await p.waitForTimeout(300);
  const dayBtn = p.locator("[role=dialog] button[aria-label*='ديسمبر']").nth(14);
  if (await dayBtn.count()) { await dayBtn.click(); await p.waitForTimeout(400);
    console.log("attendance picker label:", (await attPicker.textContent())?.trim()); } }
const empBtn2 = p.getByRole("button", { name: "موظف جديد" }).first();
if (await empBtn2.count()) { await empBtn2.click().catch(() => {}); await p.waitForTimeout(600);
  const hirePicker = p.getByRole("button", { name: "تاريخ التعيين" }).first();
  if (await hirePicker.count()) { await hirePicker.scrollIntoViewIfNeeded(); await hirePicker.click();
    await p.waitForTimeout(500); await metrics(p, "state-hire-picker");
    await p.screenshot({ path: `${out}/state-hire-picker.png` });
    await p.keyboard.press("Escape"); } }
await go(p, BASE + "/cakes"); await p.waitForTimeout(1000);
const dtPicker = p.getByRole("button", { name: "ميعاد الاستلام" }).first();
if (await dtPicker.count()) { await dtPicker.scrollIntoViewIfNeeded(); await dtPicker.click();
  await p.waitForTimeout(500); await metrics(p, "state-datetime-picker");
  await p.screenshot({ path: `${out}/state-datetime-picker.png` });
  const dBtn = p.locator("[role=dialog] button[aria-pressed]").first();
  if (await dBtn.count()) { await dBtn.click(); await p.waitForTimeout(300);
    console.log("cake pickup label:", (await dtPicker.textContent())?.trim());
    await p.getByRole("button", { name: "تمام" }).click().catch(() => {}); } }
// بحث فاضي (حالة فارغة)
await go(p, BASE + "/catalog"); await p.waitForTimeout(900);
const catSearch = p.locator("input[placeholder*='دوّر على صنف']").first();
if (await catSearch.count()) { await catSearch.fill("صنف مش موجود خالص"); await p.waitForTimeout(600);
  await metrics(p, "state-empty-search"); await p.screenshot({ path: `${out}/state-empty-search.png` }); }

// ٩٨: اعتماد خطة (ظهور بس، من غير دوس يغيّر الديمو) + طلب شراء + إرسال متعدد
await go(p, BASE + "/production"); await p.waitForTimeout(1000);
const approveBtn = p.getByRole("button", { name: /اعتمد قرار بكرة/ }).first();
const approvedBadge = p.locator("main").getByText(/معتمد|الخطة اتنفذت/).first();
console.log("98 approve button", await approveBtn.count(), "approved badge", await approvedBadge.count());
const dec98 = p.getByRole("heading", { name: /قرار بكرة الموحّد/ }).first();
if (await dec98.count()) { await dec98.scrollIntoViewIfNeeded(); await p.waitForTimeout(500);
  await metrics(p, "state98-decision-approve");
  await dec98.locator("xpath=ancestor::section[1]").screenshot({ path: `${out}/state98-decision-approve.png` }); }
const reorderTab = p.getByRole("tab", { name: /خامات قربت تخلص/ }).first();
if (await reorderTab.count()) { await reorderTab.click().catch(() => {}); await p.waitForTimeout(600); }
const poBtn = p.getByRole("button", { name: /اعمل طلب شراء/ }).first();
console.log("98 purchase order button", await poBtn.count());
if (await poBtn.count()) { await poBtn.scrollIntoViewIfNeeded(); await p.waitForTimeout(400);
  await metrics(p, "state98-purchase-order");
  await p.screenshot({ path: `${out}/state98-purchase-order.png` }); }
await go(p, BASE + "/branches"); await p.waitForTimeout(1000);
const newTransfer = p.getByRole("button", { name: "تحويل جديد", exact: true }).first();
if (await newTransfer.count()) { await newTransfer.click(); await p.waitForTimeout(600); }
const morningBtn = p.getByRole("button", { name: /جهّز إرسال الصباح/ }).first();
console.log("98 morning dispatch button", await morningBtn.count());
if (await morningBtn.count()) { await morningBtn.click(); await p.waitForTimeout(700); }
else { const addLine = p.getByRole("button", { name: /زوّد صنف/ }).first();
  if (await addLine.count()) { await addLine.click(); await p.waitForTimeout(400);
    await addLine.click().catch(() => {}); await p.waitForTimeout(400); } }
await metrics(p, "state98-multi-send");
await p.screenshot({ path: `${out}/state98-multi-send.png` });
const lineSelects = await p.locator("main select").count();
console.log("98 multi-send selects", lineSelects);
await go(p, BASE + "/today"); await p.waitForTimeout(900);
await metrics(p, "state98-today"); await p.screenshot({ path: `${out}/state98-today.png` });
await go(p, BASE + "/pos"); await p.waitForTimeout(900);
await metrics(p, "state98-pos"); await p.screenshot({ path: `${out}/state98-pos.png` });
// ٩٩: أسئلة جسر في «اسأل السيستم» (شاشة الرسائل/التنفيذي) — داعم بمسار
await go(p, BASE + "/simple"); await p.waitForTimeout(1200);
for (const [nm, q] of [["supplier", "مين مورد السكر؟"],
    ["affected", "أي أصناف تتأثر بنقص السكر؟"],
    ["cut", "ليه اتقصت البسبوسة في خطة بكرة؟"]]) {
  const askInput = p.locator("input[aria-label='سؤالك للسيستم']").first();
  await askInput.scrollIntoViewIfNeeded();
  await askInput.fill(q);
  const beforeAns = await p.locator("main").innerText();
  await p.getByRole("button", { name: "جاوبني" }).first().click();
  // أول طلب RAG بيجمّع /api/ask في dev — استنى الإجابة تتغير فعلًا
  await p.waitForFunction((before) => {
    const el = document.querySelector("main");
    return el && el.innerText !== before
      && (el.innerText.includes("داعم مرتبط")
        || el.innerText.includes("مش موجودة في بيانات السيستم")
        || el.innerText.includes("بيانات الإدارة")
        || el.innerText.includes("متوقع بكرة"));
  }, beforeAns, { timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(600);
  const ansText = await p.locator("main").innerText();
  console.log("99 bridge", nm, "support declared", ansText.includes("داعم مرتبط"),
    "answer sample", ansText.slice(ansText.indexOf("اسأل السيستم"), ansText.indexOf("اسأل السيستم") + 420).replace(/\n/g, " | "));
  await metrics(p, `state99-bridge-${nm}`);
  await p.screenshot({ path: `${out}/state99-bridge-${nm}.png` });
}
await ctx.close();

// دارك + إنجليزي
const [ctxD, pD] = await login(1920, 1080, { dark: true });
for (const [name, path] of PAGES.filter(([n]) => ["today","pos","cakes","messages","people","settings","owner","production"].includes(n))) {
  await go(pD, BASE + path); await pD.waitForTimeout(900);
  await metrics(pD, `dark-${name}`);
  await pD.screenshot({ path: `${out}/dark-${name}.png` });
}

await go(pD, BASE + "/production"); await pD.waitForTimeout(1000);
const decD = pD.getByRole("heading", { name: /قرار بكرة الموحّد/ }).first();
if (await decD.count()) { await decD.scrollIntoViewIfNeeded(); await pD.waitForTimeout(500);
  await metrics(pD, "dark-decision98");
  await decD.locator("xpath=ancestor::section[1]").screenshot({ path: `${out}/dark-decision98.png` }); }
await ctxD.close();
const [ctxE, pE] = await login(1920, 1080);
await go(pE, BASE + "/today"); await pE.waitForTimeout(800);
await pE.getByRole("button", { name: "English" }).first().click().catch(() => {});
await pE.waitForTimeout(1500);
for (const [name, path] of PAGES) {
  await pE.goto(BASE + path, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
  await pE.waitForTimeout(1900);
  await metrics(pE, `en-${name}`);
  const arabicLeft = await pE.evaluate(() => {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode, par = n.parentElement;
      if (!par || par.closest("[data-no-i18n]")) continue;
      const st = getComputedStyle(par);
      if (st.display === "none" || st.visibility === "hidden") continue;
      const t = n.textContent.trim();
      if (t && /[\u0600-\u06FF]/.test(t)) out.push(t.slice(0, 80));
    }
    return [...new Set(out)];
  });
  report.push({ label: `en-arabic-${name}`, arabicLeft });
  console.log("en-arabic", name, arabicLeft.length, arabicLeft.slice(0, 4).join(" | "));
  if (["today","pos","cakes","people","production"].includes(name))
    await pE.screenshot({ path: `${out}/en-${name}.png` });
}

await pE.goto(BASE + "/production", { waitUntil: "domcontentloaded" }).catch(() => {});
await pE.waitForTimeout(1500);
const decE = pE.getByRole("heading", { name: /unified decision/i }).first();
console.log("98 en decision heading", await decE.count());
if (await decE.count()) { await decE.scrollIntoViewIfNeeded(); await pE.waitForTimeout(500);
  await metrics(pE, "en-decision98");
  await decE.locator("xpath=ancestor::section[1]").screenshot({ path: `${out}/en-decision98.png` }); }
await pE.goto(BASE + "/branches", { waitUntil: "domcontentloaded" }).catch(() => {});
await pE.waitForTimeout(1500);
const ntE = pE.getByRole("button", { name: /New transfer/ }).first();
if (await ntE.count()) { await ntE.click().catch(() => {}); await pE.waitForTimeout(600); }
await metrics(pE, "en-branches-transfer98");
await pE.screenshot({ path: `${out}/en-branches-transfer98.png` });
await ctxE.close();

// موبايل: كل الصفحات
const [ctx2, p2] = await login(390, 844, { shotLogin: "mobile-login" });
for (const [name, path] of PAGES) {
  await go(p2, BASE + path); await p2.waitForTimeout(850);
  await metrics(p2, `mobile-${name}`);
  await p2.screenshot({ path: `${out}/mobile-${name}.png` });
}
// موبايل: قائمة المزيد + كاشير مليان
await go(p2, BASE + "/today"); await p2.waitForTimeout(800);
await p2.getByRole("button", { name: "كل الشاشات" }).click({ force: true }).catch(() => {});
await p2.waitForTimeout(500);
await p2.screenshot({ path: `${out}/mobile-menu.png` }); await metrics(p2, "mobile-menu");
await p2.keyboard.press("Escape");
await go(p2, BASE + "/pos"); await p2.waitForTimeout(900);
const mItem = p2.locator("main button").filter({ hasText: /باقي/ }).first();
if (await mItem.count()) { await mItem.click().catch(() => {}); await p2.waitForTimeout(600);
  await p2.screenshot({ path: `${out}/mobile-pos-filled.png` }); await metrics(p2, "mobile-pos-filled"); }

await go(p2, BASE + "/production"); await p2.waitForTimeout(1000);
const decM = p2.getByRole("heading", { name: /قرار بكرة الموحّد/ }).first();
console.log("98 mobile decision heading", await decM.count());
if (await decM.count()) { await decM.scrollIntoViewIfNeeded(); await p2.waitForTimeout(500);
  await metrics(p2, "mobile-decision98");
  await p2.screenshot({ path: `${out}/mobile-decision98.png` }); }
await go(p2, BASE + "/branches"); await p2.waitForTimeout(1000);
const ntM = p2.getByRole("button", { name: "تحويل جديد", exact: true }).first();
if (await ntM.count()) { await ntM.click().catch(() => {}); await p2.waitForTimeout(600); }
const addM = p2.getByRole("button", { name: /زوّد صنف/ }).first();
if (await addM.count()) { await addM.click().catch(() => {}); await p2.waitForTimeout(500); }
await metrics(p2, "mobile-multi-send98");
await p2.screenshot({ path: `${out}/mobile-multi-send98.png` });
await ctx2.close();
// ٩٥: تابلت 768/1024 + أدوار + خطأ + KPI/table void metrics
async function loginAs(w,h,user,pin){
  const ctx=await b.newContext({viewport:{width:w,height:h}});
  const p=await ctx.newPage();
  p.on("pageerror",(e)=>report.push({pageerror:user+":"+e.message.slice(0,200)}));
  await p.goto(BASE+"/login",{waitUntil:"domcontentloaded"}); await p.waitForTimeout(1500);
  await p.locator("input").first().fill(user);
  const digs="١٢٣٤٥٦٧٨٩٠";
  for(const d of pin) await p.getByRole("button",{name:digs[Number(d)-1]||"٠",exact:true}).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({hasText:/دخول/}).first().click();
  await p.waitForTimeout(2200);
  await p.locator("button").filter({hasText:/كل حاجة/}).last().click().catch(()=>{});
  await p.waitForTimeout(700);
  return [ctx,p];
}
for(const [tw,th] of [[768,1024],[1024,768]]){
  const [ctxT,pT]=await login(tw,th);
  for(const [name,path] of PAGES){
    await pT.goto(BASE+path,{waitUntil:"domcontentloaded"}); await pT.waitForTimeout(800);
    await metrics(pT,`tablet${tw}-${name}`);
    if(["today","pos","people","owner","production"].includes(name)) await pT.screenshot({path:`${out}/tablet${tw}-${name}.png`});
  }
  await ctxT.close();
}
for(const [role,user,pin,pages] of [
  ["manager","admin","222222",["today","pos","cakes","shifts","messages","production","branches","inventory","catalog","people"]],
  ["factory","factory","3333",["today","production","inventory","cakes","messages"]],
  ["cashier","matafi1","4444",["today","pos","cakes","shifts","messages"]]]){
  const [ctxR,pR]=await loginAs(1920,1080,user,pin);
  console.log("role",role,"landed",pR.url());
  for(const name of pages){
    const path=PAGES.find(([n])=>n===name)[1];
    await pR.goto(BASE+path,{waitUntil:"domcontentloaded"}); await pR.waitForTimeout(850);
    await metrics(pR,`role-${role}-${name}`);
    await pR.screenshot({path:`${out}/role-${role}-${name}.png`});
  }
  if (role === "cashier") {
    const bodyText = await pR.locator("body").innerText();
    console.log("cashier decision leaked", bodyText.includes("قرار بكرة الموحّد"));
  }
  if (role === "factory") {
    await pR.goto(BASE+"/production",{waitUntil:"domcontentloaded"}); await pR.waitForTimeout(900);
    const dh = pR.getByRole("heading", { name: /قرار بكرة الموحّد/ }).first();
    if (await dh.count()) { await dh.scrollIntoViewIfNeeded(); await pR.waitForTimeout(500);
      await metrics(pR, "role-factory-decision");
      await dh.locator("xpath=ancestor::section[1]").screenshot({ path: `${out}/role-factory-decision.png` });
      const t = await pR.locator("main").innerText();
      console.log("factory decision has profit label", t.includes("ربح إضافي متوقع")); }
  }
  // موبايل الدور
  await pR.setViewportSize({width:390,height:844});
  await pR.goto(BASE+"/today",{waitUntil:"domcontentloaded"}); await pR.waitForTimeout(850);
  await metrics(pR,`role-${role}-mobile-today`);
  await pR.screenshot({path:`${out}/role-${role}-mobile-today.png`});
  await ctxR.close();
}
const [ctxX,pX]=await login(1920,1080);
await pX.goto(BASE+"/صفحة-مش-موجودة",{waitUntil:"domcontentloaded"}).catch(()=>{});
await pX.waitForTimeout(900);
await metrics(pX,"state-notfound"); await pX.screenshot({path:`${out}/state-notfound.png`});
console.log("notfound url",pX.url(),(await pX.locator("body").innerText()).slice(0,200).replace(/\n/g," | "));
await pX.goto(BASE+"/change-pin",{waitUntil:"domcontentloaded"}); await pX.waitForTimeout(900);
await metrics(pX,"state-changepin"); await pX.screenshot({path:`${out}/state-changepin.png`});
// فراغ KPI والجداول: قياس عرض الكارت مقابل محتواه
for(const [name,path] of PAGES){
  await pX.goto(BASE+path,{waitUntil:"domcontentloaded"}); await pX.waitForTimeout(750);
  const voids=await pX.evaluate(()=>{
    const out=[];
    for(const el of document.querySelectorAll(".stat")){
      const r=el.getBoundingClientRect(); if(!r.width) continue;
      const kids=[...el.children].map(k=>k.getBoundingClientRect());
      const contentW=Math.max(...kids.map(k=>k.width));
      out.push({kpi:el.textContent.trim().slice(0,30),w:Math.round(r.width),h:Math.round(r.height),contentW:Math.round(contentW),voidPct:Math.round((1-contentW/r.width)*100)});
    }
    for(const t of document.querySelectorAll("table.data-table")){
      const cols=t.querySelectorAll("thead th").length;
      if(cols<=4) out.push({table:cols+" cols",w:Math.round(t.getBoundingClientRect().width)});
    }
    return out;
  });
  report.push({label:`voids-${name}`,voids});
  const bad=voids.filter(v=>v.voidPct>55);
  if(bad.length) console.log("voids",name,JSON.stringify(bad.slice(0,5)));
}
await ctxX.close();
await b.close();
fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 1));
const over = report.filter((r) => r.overflow);
console.log("DONE shots+metrics:", report.length, "overflow:", over.length,
  over.map((r) => r.label).join(","));
