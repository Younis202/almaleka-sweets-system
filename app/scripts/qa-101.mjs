// QA ١٠١ — قياس مصلّح: لمس ٤٤، جسم كامل، تداخل ثابت، 360/390/1440/1920،
// حالات المزيد/صوت/PIN/أوفلاين فعلية. السيرفر على 3123.
// الاستخدام: node scripts/qa-101.mjs [outDir]
import { chromium } from "playwright";
import fs from "node:fs";
const BASE = "http://127.0.0.1:3123";
const out = process.argv[2] || "/home/hatch/workspace/almaleka/qa-101";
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
async function login(w, h, opts = {}) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  if (opts.dark) await ctx.addInitScript(() => localStorage.setItem("almaleka-theme", "dark"));
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.push({ label: "pageerror", error: e.message.slice(0, 200) }));
  await go(p, BASE + "/login"); await p.waitForTimeout(1500);
  await p.locator("input").first().fill("owner"); await p.waitForTimeout(400);
  if ((await p.locator("input").first().inputValue()) !== "owner") {
    await p.waitForTimeout(600); await p.locator("input").first().fill("owner");
    await p.waitForTimeout(400);
  }
  const digs = "١٢٣٤٥٦";
  const loginBtn = p.locator("button").filter({ hasText: /دخول/ }).first();
  for (let attempt = 0; attempt < 3 && !(await loginBtn.isEnabled()); attempt++) {
    for (const d of "123456") {
      await p.getByRole("button", { name: digs[Number(d) - 1], exact: true }).click();
      await p.waitForTimeout(120);
    }
    await p.waitForTimeout(400);
  }
  await loginBtn.click({ timeout: 10000 });
  await p.waitForTimeout(2200);
  await p.locator("button").filter({ hasText: /كل حاجة/ }).last().click().catch(() => {});
  await p.waitForTimeout(700);
  return [ctx, p];
}

async function metrics(p, label) {
  const r = await p.evaluate(() => {
    const vis = (el) => { const s = getComputedStyle(el), r = el.getBoundingClientRect();
      return s.visibility !== "hidden" && s.display !== "none" && r.width > 0 && r.height > 0; };
    const small = [], tiny = [], faint = [], trunc = [], overlaps = [];
    // لمس ٤٤ فعلًا (checkbox/radio مستثناة بوعي)
    for (const el of document.querySelectorAll("button,a,summary,select,input,[role=tab],[role=switch]")) {
      if (!vis(el)) continue;
      if (el.tagName === "INPUT" && ["checkbox", "radio", "hidden"].includes(el.type)) continue;
      if (el.classList?.contains("sr-only")) continue; // هدف اللمس هو الـlabel اللي حواليه
      const r = el.getBoundingClientRect();
      if (r.height < 44 || r.width < 24)
        small.push(`${(el.textContent || el.getAttribute("aria-label") || el.tagName).trim().slice(0, 28)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    // جسم كامل مش main بس، وشرط أبناء صحيح: نص مباشر
    for (const el of document.querySelectorAll("body *")) {
      if (!vis(el)) continue;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!own) continue;
      const s = getComputedStyle(el), fs = parseFloat(s.fontSize);
      const t = el.textContent.trim().slice(0, 32);
      if (fs < 12) tiny.push(`${t} ${fs}px`);
      // باهت: نسبة تباين فعلية ضد أقرب خلفية غير شفافة (أبيض على
      // غامق/أحمر مش باهت — القياس القديم كان بيعدّه غلط)
      if (el.classList?.contains("sr-only")) continue;
      const parse = (c) => {
        const nums = (c.match(/-?[\d.]+/g) ?? []).map(Number);
        if (c.startsWith("color(srgb") && nums.length >= 3)
          return { r: nums[0] * 255, g: nums[1] * 255, b: nums[2] * 255, a: nums[3] ?? 1 };
        if (c.startsWith("oklab") && nums.length >= 3) {
          const [L, A, B] = nums;
          const l = Math.pow(L + 0.3963377774 * A + 0.2158037573 * B, 3);
          const m2 = Math.pow(L - 0.1055613458 * A - 0.0638541728 * B, 3);
          const s2 = Math.pow(L - 0.0894841775 * A - 1.2914855480 * B, 3);
          const lin = [4.0767416621 * l - 3.3077115913 * m2 + 0.2309699292 * s2,
            -1.2684380046 * l + 2.6097574011 * m2 - 0.3413193965 * s2,
            -0.0041960863 * l - 0.7034186147 * m2 + 1.7076147010 * s2];
          const enc = lin.map((v) => 255 * (v <= 0.0031308 ? 12.92 * v
            : 1.055 * Math.pow(Math.max(v, 0), 1 / 2.4) - 0.055));
          return { r: enc[0], g: enc[1], b: enc[2], a: nums[3] ?? 1 };
        }
        return nums.length >= 3 && /^rgba?\(/.test(c)
          ? { r: nums[0], g: nums[1], b: nums[2], a: nums[3] ?? 1 } : null;
      };
      const fg = parse(s.color);
      let bg = null;
      for (let n = el; n && !bg; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0.85) bg = c;
      }
      if (fg && bg && fs < 16) {
        const lum = ({ r, g, b }) => [r, g, b].map((v) => {
          const x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
        }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
        const ratio = (Math.max(lum(fg), lum(bg)) + 0.05)
          / (Math.min(lum(fg), lum(bg)) + 0.05);
        if (ratio < 4.5) faint.push(`${t} ${ratio.toFixed(2)}`);
      }
      if (el.scrollWidth > el.clientWidth + 2 && s.overflowX === "hidden") trunc.push(t);
    }
    // تداخل ثابت: عناصر fixed/sticky متقاطعة مع محتوى تفاعلي تحتها
    const fixed = [...document.querySelectorAll("body *")].filter((el) => {
      if (!vis(el)) return false;
      const s = getComputedStyle(el);
      // مودال/حوار ثابت بيغطي اللي تحته قصدًا — مش تداخل عيب
      if (el.getAttribute("aria-modal") === "true"
        || ["dialog", "alertdialog"].includes(el.getAttribute("role") ?? "")) return false;
      return s.position === "fixed" && el.getBoundingClientRect().height > 30;
    });
    for (let i = 0; i < fixed.length; i++) for (let j = i + 1; j < fixed.length; j++) {
      const a = fixed[i].getBoundingClientRect(), c = fixed[j].getBoundingClientRect();
      const ix = Math.max(0, Math.min(a.right, c.right) - Math.max(a.left, c.left));
      const iy = Math.max(0, Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top));
      if (ix > 8 && iy > 8 && !fixed[i].contains(fixed[j]) && !fixed[j].contains(fixed[i]))
        overlaps.push(`${fixed[i].tagName}.${fixed[i].className}`.slice(0, 40));
    }
    const western = [...document.querySelectorAll("main *")]
      .filter((el) => vis(el) && [...el.childNodes].some((n) => n.nodeType === 3 && /[0-9]/.test(n.textContent)))
      .map((el) => el.textContent.trim().slice(0, 40));
    return { sw: document.documentElement.scrollWidth, vw: innerWidth,
      bodySw: document.body.scrollWidth,
      western: [...new Set(western)].slice(0, 8), westernN: western.length,
      small: [...new Set(small)].slice(0, 14), smallN: small.length,
      tiny: [...new Set(tiny)].slice(0, 8), faint: [...new Set(faint)].slice(0, 8),
      faintN: faint.length, trunc: [...new Set(trunc)].slice(0, 8),
      overlaps: [...new Set(overlaps)].slice(0, 8) };
  });
  const overflow = r.sw > r.vw + 2 || r.bodySw > r.vw + 2;
  report.push({ label, ...r, overflow });
  fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
  console.log(label, "sw", r.sw, "vw", r.vw, overflow ? "OVERFLOW" : "ok",
    "small44", r.smallN, "faint", r.faintN, "overlap", r.overlaps.length,
    "western", r.westernN);
  return r;
}

// ديسكتوب 1920: كل صفحة وتاباتها
const [ctx, p] = await login(1920, 1080);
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
// قرار بكرة + سيناريو مالك إن وجد
await go(p, BASE + "/production"); await p.waitForTimeout(1000);
const decHead = p.getByRole("heading", { name: /قرار بكرة الموحّد/ }).first();
if (await decHead.count()) {
  await decHead.scrollIntoViewIfNeeded(); await p.waitForTimeout(400);
  await metrics(p, "state-decision");
  await decHead.locator("xpath=ancestor::section[1]").screenshot({ path: `${out}/state-decision.png` });
}
// زبون واقف: تشغيل ثم قفل بـPIN فعليًا
const cust = p.getByRole("switch", { name: /زبون واقف/ }).first();
if (await cust.count()) {
  await cust.click(); await p.waitForTimeout(400);
  await metrics(p, "state-customer-on");
  await p.screenshot({ path: `${out}/state-customer-on.png` });
  await cust.click(); await p.waitForTimeout(500);
  const pinInput = p.getByLabel(/الرقم السري/).first();
  if (await pinInput.count()) {
    await metrics(p, "state-customer-pin");
    await p.screenshot({ path: `${out}/state-customer-pin.png` });
    await pinInput.fill("123456");
    await p.getByRole("button", { name: /^اقفل$/ }).click().catch(() => {});
    await p.waitForTimeout(600);
  }
}
// صوت فعليًا
const voiceBtn = p.locator("button").filter({ hasText: /صوت|اتكلم|اسأل/ }).first();
if (await voiceBtn.count()) {
  await p.evaluate(() => document.querySelectorAll("nextjs-portal")
    .forEach((e) => e.remove())); // Next dev overlay فوق زر الصوت في التطوير بس
  await voiceBtn.click().catch(() => {}); await p.waitForTimeout(700);
  await metrics(p, "state-voice");
  await p.screenshot({ path: `${out}/state-voice.png` });
  await p.keyboard.press("Escape");
}
// أوفلاين فعليًا في الكاشير
await go(p, BASE + "/pos"); await p.waitForTimeout(900);
await ctx.setOffline(true); await p.waitForTimeout(700);
await metrics(p, "state-pos-offline");
await p.screenshot({ path: `${out}/state-pos-offline.png` });
await ctx.setOffline(false);
await ctx.close();

// 1440 + دارك + إنجليزي مختصر
const [ctx2, p2] = await login(1440, 900, { dark: true });
for (const [name, path] of PAGES.slice(0, 6)) {
  await go(p2, BASE + path); await p2.waitForTimeout(800);
  await metrics(p2, `1440-dark/${name}`);
  await p2.screenshot({ path: `${out}/1440-dark-${name}.png` });
}
await ctx2.close();

// موبايل 360 و390 + المزيد فعليًا
for (const w of [360, 390]) {
  const [mctx, mp] = await login(w, 844);
  for (const [name, path] of PAGES) {
    await go(mp, BASE + path); await mp.waitForTimeout(800);
    await metrics(mp, `${w}/${name}`);
    await mp.screenshot({ path: `${out}/${w}-${name}.png` });
  }
  const more = mp.getByRole("button", { name: /المزيد|كل الشاشات/ }).first();
  if (await more.count()) {
    await more.click({ force: true }); await mp.waitForTimeout(600); // force: Next dev overlay بيحجب الزر في التطوير بس
    await metrics(mp, `${w}/state-more`);
    await mp.screenshot({ path: `${out}/${w}-state-more.png` });
  }
  await mctx.close();
}

fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
const bad = report.filter((r) => r.overflow || r.error);
console.log("QA100 measures", report.length, "overflow/pageerror", bad.length,
  "small44 total", report.reduce((a, r) => a + (r.smallN ?? 0), 0));
await b.close();
process.exit(bad.length ? 1 : 0);
