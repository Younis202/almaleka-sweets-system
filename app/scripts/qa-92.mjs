// QA ٩٢ — كل الصفحات والتابات والحالات 1920 + موبايل 390 + دارك + إنجليزي.
// قياسات: overflow أفقي، أهداف لمس صغيرة، خط نمل، نص باهت، قصّ نص.
// الاستخدام: node scripts/qa-92.mjs [outDir]  (السيرفر شغال على 3123)
import { chromium } from "playwright";
import fs from "node:fs";
const BASE = "http://127.0.0.1:3123";
const out = process.argv[2] || "/home/hatch/workspace/almaleka/qa-92";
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
  await p.goto(BASE + "/login", { waitUntil: "domcontentloaded" });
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

// ديسكتوب: كل صفحة + تاباتها
const [ctx, p] = await login(1920, 1080, { shotLogin: "login" });
for (const [name, path] of PAGES) {
  await p.goto(BASE + path, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(900);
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
await p.goto(BASE + "/today", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(800);
await p.goto(BASE + "/production", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(900);
const rowMenu = p.locator("summary").first();
if (await rowMenu.count()) { await rowMenu.click().catch(() => {}); await p.waitForTimeout(400);
  const why = p.locator("button").filter({ hasText: /ليه/ }).first();
  if (await why.count()) { await why.click().catch(() => {}); await p.waitForTimeout(500);
    await p.screenshot({ path: `${out}/state-why.png` }); await metrics(p, "state-why");
    await p.keyboard.press("Escape"); } }
await p.goto(BASE + "/today", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(800);
const voiceBtn = p.getByRole("button", { name: /اتكلم|Speak/ }).first();
if (await voiceBtn.count()) { await voiceBtn.click().catch(() => {}); await p.waitForTimeout(700);
  await p.screenshot({ path: `${out}/state-voice.png` }); await metrics(p, "state-voice");
  await p.keyboard.press("Escape"); await p.waitForTimeout(300); }
const search = p.locator("input[placeholder*='دوّر في النظام']").first();
await search.fill("بسبوسة"); await search.press("Enter"); await p.waitForTimeout(1200);
await p.screenshot({ path: `${out}/state-search.png` });
console.log("search landed", p.url());
// كاشير مليان: ضيف صنف متاح
await p.goto(BASE + "/pos", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(900);
const item = p.locator("main button").filter({ hasText: /باقي/ }).first();
if (await item.count()) { await item.click().catch(() => {}); await p.waitForTimeout(600);
  await p.screenshot({ path: `${out}/state-pos-filled.png` }); await metrics(p, "state-pos-filled"); }
// قائمة ⋯ في التورت
await p.goto(BASE + "/cakes", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(900);
const sum = p.locator("summary").first();
if (await sum.count()) { await sum.click().catch(() => {}); await p.waitForTimeout(400);
  await p.screenshot({ path: `${out}/state-rowmenu.png` }); await metrics(p, "state-rowmenu"); }
// رسالة جديدة (مودال/فورم)
await p.goto(BASE + "/messages", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(900);
const compose = p.locator("button").filter({ hasText: /اكتب رسالة|رسالة جديدة/ }).first();
if (await compose.count()) { await compose.click().catch(() => {}); await p.waitForTimeout(600);
  await p.screenshot({ path: `${out}/state-compose.png` }); await metrics(p, "state-compose"); }
// صفحات مكملة ٩٠: قنوات الرسائل + القواعد + فورمات الناس/الإعدادات
await p.goto(BASE + "/messages", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(900);
for (const [name, label] of [["messages-branch","الفروع"],["messages-factory","المصنع"],
  ["messages-management","الإدارة"],["messages-rules","القواعد"],["messages-all","الكل"]]) {
  const t = p.getByRole("tab", { name: new RegExp(label) }).first();
  if (await t.count()) { await t.click().catch(() => {}); await p.waitForTimeout(550);
    await metrics(p, name); await p.screenshot({ path: `${out}/${name}.png` }); }
}
await p.goto(BASE + "/people", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(900);
const newEmp = p.getByRole("button", { name: "موظف جديد" }).first();
if (await newEmp.count()) { await newEmp.click().catch(() => {}); await p.waitForTimeout(600);
  await metrics(p, "state-employee-form"); await p.screenshot({ path: `${out}/state-employee-form.png` }); }
await p.goto(BASE + "/settings", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(900);
const newUser = p.getByRole("button", { name: /مستخدم جديد/ }).first();
if (await newUser.count()) { await newUser.click().catch(() => {}); await p.waitForTimeout(700);
  await metrics(p, "state-user-form"); await p.screenshot({ path: `${out}/state-user-form.png` }); }
// منتقي التاريخ العربي ٩١: حضور + تعيين + ميعاد تورتة
await p.goto(BASE + "/people", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(1000);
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
await p.goto(BASE + "/cakes", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(1000);
const dtPicker = p.getByRole("button", { name: "ميعاد الاستلام" }).first();
if (await dtPicker.count()) { await dtPicker.scrollIntoViewIfNeeded(); await dtPicker.click();
  await p.waitForTimeout(500); await metrics(p, "state-datetime-picker");
  await p.screenshot({ path: `${out}/state-datetime-picker.png` });
  const dBtn = p.locator("[role=dialog] button[aria-pressed]").first();
  if (await dBtn.count()) { await dBtn.click(); await p.waitForTimeout(300);
    console.log("cake pickup label:", (await dtPicker.textContent())?.trim());
    await p.getByRole("button", { name: "تمام" }).click().catch(() => {}); } }
// بحث فاضي (حالة فارغة)
await p.goto(BASE + "/catalog", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(900);
const catSearch = p.locator("input[placeholder*='دوّر على صنف']").first();
if (await catSearch.count()) { await catSearch.fill("صنف مش موجود خالص"); await p.waitForTimeout(600);
  await metrics(p, "state-empty-search"); await p.screenshot({ path: `${out}/state-empty-search.png` }); }
await ctx.close();

// دارك + إنجليزي
const [ctxD, pD] = await login(1920, 1080, { dark: true });
for (const [name, path] of PAGES.filter(([n]) => ["today","pos","cakes","messages","people","settings","owner"].includes(n))) {
  await pD.goto(BASE + path, { waitUntil: "domcontentloaded" }); await pD.waitForTimeout(900);
  await metrics(pD, `dark-${name}`);
  await pD.screenshot({ path: `${out}/dark-${name}.png` });
}
await ctxD.close();
const [ctxE, pE] = await login(1920, 1080);
await pE.goto(BASE + "/today", { waitUntil: "domcontentloaded" }); await pE.waitForTimeout(800);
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
  if (["today","pos","cakes","people"].includes(name))
    await pE.screenshot({ path: `${out}/en-${name}.png` });
}
await ctxE.close();

// موبايل: كل الصفحات
const [ctx2, p2] = await login(390, 844, { shotLogin: "mobile-login" });
for (const [name, path] of PAGES) {
  await p2.goto(BASE + path, { waitUntil: "domcontentloaded" }); await p2.waitForTimeout(850);
  await metrics(p2, `mobile-${name}`);
  await p2.screenshot({ path: `${out}/mobile-${name}.png` });
}
// موبايل: قائمة المزيد + كاشير مليان
await p2.goto(BASE + "/today", { waitUntil: "domcontentloaded" }); await p2.waitForTimeout(800);
await p2.getByRole("button", { name: "كل الشاشات" }).click({ force: true }).catch(() => {});
await p2.waitForTimeout(500);
await p2.screenshot({ path: `${out}/mobile-menu.png` }); await metrics(p2, "mobile-menu");
await p2.keyboard.press("Escape");
await p2.goto(BASE + "/pos", { waitUntil: "domcontentloaded" }); await p2.waitForTimeout(900);
const mItem = p2.locator("main button").filter({ hasText: /باقي/ }).first();
if (await mItem.count()) { await mItem.click().catch(() => {}); await p2.waitForTimeout(600);
  await p2.screenshot({ path: `${out}/mobile-pos-filled.png` }); await metrics(p2, "mobile-pos-filled"); }
await ctx2.close(); await b.close();
fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 1));
const over = report.filter((r) => r.overflow);
console.log("DONE shots+metrics:", report.length, "overflow:", over.length,
  over.map((r) => r.label).join(","));
