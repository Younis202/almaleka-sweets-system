// مسح بصري شامل: كل دور/صفحة/حالة، عربي/إنجليزي، فاتح/غامق،
// وعروض 1920/1440/1024/768/390/360. بيصوّر ويدقّق آليًا:
// فيض أفقي، نص مقصوص، تباين ضعيف (أبيض على أبيض)، لمس صغير،
// وفراغات ضخمة تحت آخر محتوى في اللوح. الحكم النهائي بالعين على الصور.
// تشغيل: node scripts/qa-sweep.mjs <tag>   (السيرفر على 3123 ديمو)
import { chromium } from "playwright";
import fs from "node:fs";
const tag = process.argv[2] || "after";
const out = `qa-out/sweep-${tag}`;
fs.mkdirSync(out, { recursive: true });
const findings = [];
const b = await chromium.launch();

const AUDIT = () => {
  const vw = innerWidth, vh = innerHeight;
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const label = (el) => el.tagName.toLowerCase() + "." + [...el.classList].slice(0, 3).join(".") +
    " «" + (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 36) + "»";
  const overflow = [...document.querySelectorAll("body *")].filter(vis)
    .filter((el) => { const r = el.getBoundingClientRect(); return r.right > vw + 2 || r.left < -2; })
    .slice(0, 5).map(label);
  const clipped = [...document.querySelectorAll("body *")].filter(vis)
     .filter((el) => !el.classList.contains("sr-only") && el.children.length === 0 && (el.textContent || "").trim() &&
      el.scrollWidth > el.clientWidth + 3 && getComputedStyle(el).overflowX === "hidden")
    .slice(0, 5).map(label);
  const smallTouch = [...document.querySelectorAll("button,input,select")].filter(vis)
    .filter((el) => el.getBoundingClientRect().height < 43).slice(0, 5).map(label);
  // تباين: لون النص مقابل أول خلفية معتمة فوقه (تركيب ألفا تقريبي)
  const cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  const parse = (c) => { if (!c || c === "transparent") return [0,0,0,0];
    cx.clearRect(0,0,1,1); cx.fillStyle = "#000"; cx.fillStyle = c; cx.fillRect(0,0,1,1);
    const d = cx.getImageData(0,0,1,1).data; return [d[0], d[1], d[2], d[3]/255]; };
  const lum = ([r, g, bl]) => { const f = (x) => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; };
    return .2126 * f(r) + .7152 * f(g) + .0722 * f(bl); };
  const effBg = (el) => { let acc = [247, 242, 237], node = el;
    const stack = [];
    while (node && node !== document.body) { const bg = parse(getComputedStyle(node).backgroundColor);
      if (bg && bg[3] > 0) stack.push(bg); if (bg && bg[3] >= 1) break; node = node.parentElement; }
    for (const [r, g, bl, a] of stack.reverse()) acc = acc.map((v, i) => [r, g, bl][i] * a + v * (1 - a));
    return acc; };
  const lowContrast = [];
  for (const el of document.querySelectorAll("body *")) {
    if (!vis(el) || el.children.length || !(el.textContent || "").trim()) continue;
    const s = getComputedStyle(el), fg = parse(s.color); if (!fg) continue;
    const bg = effBg(el);
    const mixed = fg[3] < 1 ? fg.slice(0, 3).map((v, i) => v * fg[3] + bg[i] * (1 - fg[3])) : fg.slice(0, 3);
    const [l1, l2] = [lum(mixed), lum(bg)].sort((x, y) => y - x);
    const ratio = (l1 + .05) / (l2 + .05);
    const big = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 19 && +s.fontWeight >= 700);
    if (ratio < (big ? 3 : 4.5)) lowContrast.push(`${ratio.toFixed(2)} ${label(el)}`);
    if (lowContrast.length >= 6) break;
  }
  // فراغ ضخم: لوح طويل وآخر محتوى مرئي سايب >٢٢٠px فاضية تحته
  const voids = [];
  for (const el of document.querySelectorAll("main section, main > div > section")) {
    if (!vis(el)) continue; const r = el.getBoundingClientRect();
    if (r.height < 420 || r.bottom > vh + 4) continue;
    let lastBottom = r.top;
    for (const d of el.querySelectorAll("*")) { if (!vis(d)) continue;
      const dr = d.getBoundingClientRect();
      if (dr.height > 0 && dr.bottom <= r.bottom + 2) lastBottom = Math.max(lastBottom, dr.bottom); }
    if (r.bottom - lastBottom > 220) voids.push(`${Math.round(r.bottom - lastBottom)}px ${label(el)}`);
  }
  return { vw, overflow, clipped, smallTouch, lowContrast, voids: voids.slice(0, 4) };
};

async function audit(p, name) {
  const r = await p.evaluate(AUDIT).catch((e) => ({ error: e.message }));
  const bad = ["overflow", "clipped", "smallTouch", "lowContrast", "voids"].filter((k) => r[k]?.length);
  if (bad.length || r.error) { findings.push({ name, ...r }); console.log(name, JSON.stringify(r)); }
  else console.log(name, "ok");
  return r;
}
const shot = async (p, name) => { await p.screenshot({ path: `${out}/${name}.png` }); await audit(p, name); };

async function login(p, lang, role = "المالك", theme = "light") {
  await p.goto((process.env.BASE ?? "http://localhost:3123") + "/login", { waitUntil: "networkidle" });
  await p.evaluate(([l, t]) => { localStorage.setItem("almaleka-locale", l); document.cookie = `almaleka-locale=${l};path=/`;
    localStorage.setItem("almaleka-theme", t); sessionStorage.clear(); }, [lang, theme]);
  await p.reload({ waitUntil: "networkidle" });
  const names = { "المالك": /المالك|Owner/, "الكاشير": /الكاشير|Cashier/, "المصنع": /المصنع|Factory/, "المدير": /المدير|Manager/ };
  await p.locator("button").filter({ hasText: names[role] }).first().click();
  await p.waitForTimeout(200);
  await p.locator("button").filter({ hasText: /^(دخول|Login|Sign in)$/ }).first().click();
  await p.waitForFunction(() => !document.querySelector('input[autocomplete="username"]'), null, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(1400);
}
async function enterFull(p) {
  if (await p.locator("nav.rail").count()) return;
  await p.locator("button").filter({ hasText: /كل حاجة|Everything/ }).last().click().catch(() => {});
  await p.locator("nav.rail").waitFor({ timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(700);
}
async function goNav(p, i) {
  const nav = p.locator("nav.rail button[aria-label]");
  await nav.nth(i).click(); await p.waitForTimeout(650);
}

// ===== ١) مالك: كل الشاشات والحالات 1920 عربي/إنجليزي فاتح =====
for (const lang of ["ar", "en"]) {
  const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  p.on("pageerror", (e) => console.log("ERR", lang, e.message));
  await p.goto((process.env.BASE ?? "http://localhost:3123") + "/login", { waitUntil: "networkidle" });
  await p.evaluate((l) => { localStorage.setItem("almaleka-locale", l); document.cookie = `almaleka-locale=${l};path=/`; localStorage.setItem("almaleka-theme", "light"); sessionStorage.clear(); }, lang);
  await p.reload({ waitUntil: "networkidle" });
  await shot(p, `login-${lang}-1920`);
  await p.goto((process.env.BASE ?? "http://localhost:3123") + "/change-pin", { waitUntil: "networkidle" });
  await shot(p, `change-pin-${lang}-1920`);
  await login(p, lang);
  await shot(p, `gate-${lang}-1920`);
  await p.locator("button").filter({ hasText: /البسيط|Simple/ }).first().click().catch(() => {});
  await p.waitForTimeout(900); await shot(p, `simple-${lang}-1920`);
  await p.evaluate(() => sessionStorage.clear());
  await p.reload({ waitUntil: "networkidle" }); await p.waitForTimeout(1200);
  await enterFull(p);
  const nav = p.locator("nav.rail button[aria-label]");
  const n = Math.min(12, await nav.count()); console.log(lang, "nav", n);
  for (let i = 0; i < n - 3; i++) {
    const label = await nav.nth(i).getAttribute("aria-label");
    await goNav(p, i);
    await shot(p, `screen${String(i).padStart(2, "0")}-${lang}-1920`);
    console.log(" ", i, label);
    if (i === 1) { // POS states
      const tile = p.locator("button.pos-tile:not([disabled])").first();
      if (await tile.count()) { await tile.click(); await p.waitForTimeout(450); }
      const tile2 = p.locator("button.pos-tile:not([disabled])").nth(2);
      if (await tile2.count()) { await tile2.click(); await p.waitForTimeout(450); }
      await shot(p, `pos-cart-${lang}-1920`);
      await p.locator("button.seg-btn").filter({ hasText: /معلقة|Held/ }).first().click().catch(() => {});
      await p.waitForTimeout(500); await shot(p, `pos-held-${lang}-1920`);
      await p.locator("button.seg-btn").filter({ hasText: /مرتجع|Return/ }).first().click().catch(() => {});
      await p.waitForTimeout(500); await shot(p, `pos-return-${lang}-1920`);
      const ret = p.locator("#pos-invoice button").filter({ hasText: /اختار|Pick|Select/ }).first();
      if (await ret.count()) { await ret.click().catch(() => {}); await p.waitForTimeout(500);
        await shot(p, `pos-return-lines-${lang}-1920`); }
    }
    if (i === 10) { // growth tabs
      for (const [name, re] of [["delivery", /التوصيل|Delivery/], ["loyalty", /الولاء|Loyalty/],
          ["eta", /الفاتورة الإلكترونية|E-invoice/], ["people", /الناس|People|الموظفين/],
          ["payroll", /المرتبات|Payroll/], ["attendance", /الحضور|Attendance/]]) {
        const t = p.locator("button").filter({ hasText: re }).first();
        if (await t.count()) { await t.click().catch(() => {}); await p.waitForTimeout(600);
          await shot(p, `growth-${name}-${lang}-1920`); }
      }
    }
    if (i === 11) { // settings tabs incl catalog/recipes
      for (const [name, re] of [["catalog", /الأصناف|Catalog|المنتجات/], ["recipes", /الوصفات|Recipes/],
          ["users", /المستخدمين|Users/], ["rules", /القواعد|Rules|الضبط/]]) {
        const t = p.locator("button").filter({ hasText: re }).first();
        if (await t.count()) { await t.click().catch(() => {}); await p.waitForTimeout(600);
          await shot(p, `settings-${name}-${lang}-1920`); }
      }
    }
  }
  await p.close();
}

// ===== ٢) غامق: مالك 1440 + كاشير 390 (الفاتورة والشريط) =====
for (const lang of ["ar", "en"]) {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await login(p, lang, "المالك", "dark");
  await shot(p, `gate-dark-${lang}-1440`);
  await enterFull(p);
  for (const i of [0, 1, 7, 10]) { await goNav(p, i);
    if (i === 1) { const t = p.locator("button.pos-tile:not([disabled])").first();
      if (await t.count()) { await t.click(); await p.waitForTimeout(450); } }
    await shot(p, `dark-screen${i}-${lang}-1440`); }
  await p.close();
  const q = await b.newPage({ viewport: { width: 390, height: 844 } });
  await login(q, lang, "الكاشير", "dark");
  const t = q.locator("button.pos-tile:not([disabled])").first();
  if (await t.count()) { await t.click(); await q.waitForTimeout(450); }
  await shot(q, `dark-cashier-pos-${lang}-390`);
  await q.close();
}

// ===== ٣) عروض: بوابة + كاشير + نمو + إعدادات/وصفات عند كل عرض =====
for (const lang of ["ar", "en"]) {
  for (const [w, h] of [[1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 740]]) {
    const p = await b.newPage({ viewport: { width: w, height: h } });
    p.on("pageerror", (e) => console.log("ERR", lang, w, e.message));
    await login(p, lang, "المالك");
    await shot(p, `gate-${lang}-${w}`);
    await enterFull(p);
    await goNav(p, 1); // pos
    const t = p.locator("button.pos-tile:not([disabled])").first();
    if (await t.count()) { await t.click(); await p.waitForTimeout(450); }
    const t2 = p.locator("button.pos-tile:not([disabled])").nth(1);
    if (await t2.count()) { await t2.click(); await p.waitForTimeout(450); }
    await shot(p, `pos-cart-${lang}-${w}`);
    if (w <= 768) {
      await p.locator("button.seg-btn").filter({ hasText: /معلقة|Held/ }).first().click().catch(() => {});
      await p.waitForTimeout(450); await shot(p, `pos-held-${lang}-${w}`);
      await p.locator("button.seg-btn").filter({ hasText: /مرتجع|Return/ }).first().click().catch(() => {});
      await p.waitForTimeout(450); await shot(p, `pos-return-${lang}-${w}`);
    }
    await goNav(p, 0); await shot(p, `today-${lang}-${w}`);
    await goNav(p, 10); await shot(p, `growth-${lang}-${w}`);
    await goNav(p, 11); await shot(p, `settings-${lang}-${w}`);
    const rec = p.locator("button").filter({ hasText: /الوصفات|Recipes/ }).first();
    if (await rec.count()) { await rec.click().catch(() => {}); await p.waitForTimeout(550);
      await shot(p, `catalog-recipes-${lang}-${w}`); }
    await p.close();
    // دخول + تغيير رقم عند العرض
    const q = await b.newPage({ viewport: { width: w, height: h } });
    await q.goto((process.env.BASE ?? "http://localhost:3123") + "/login", { waitUntil: "networkidle" });
    await q.evaluate((l) => { localStorage.setItem("almaleka-locale", l); document.cookie = `almaleka-locale=${l};path=/`; }, lang);
    await q.reload({ waitUntil: "networkidle" });
    await shot(q, `login-${lang}-${w}`);
    await q.goto((process.env.BASE ?? "http://localhost:3123") + "/change-pin", { waitUntil: "networkidle" });
    await shot(q, `change-pin-${lang}-${w}`);
    await q.close();
  }
}

// ===== ٤) أدوار: كاشير/مصنع/مدير شاشاتهم 1440 و390 =====
for (const role of ["الكاشير", "المصنع", "المدير"]) {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const p = await b.newPage({ viewport: { width: w, height: h } });
    await login(p, "ar", role);
    await enterFull(p);
    const nav = p.locator("nav.rail button[aria-label]");
    const n = await nav.count();
    for (let i = 0; i < n - 3; i++) { await goNav(p, i);
      await shot(p, `role-${role}-${i}-${w}`); }
    await p.close();
  }
}

await b.close();
fs.writeFileSync(`${out}/findings.json`, JSON.stringify(findings, null, 1));
console.log("done", out, "findings", findings.length);
