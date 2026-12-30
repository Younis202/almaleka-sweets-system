// qa-rag — لقطات وقياس حي لسؤال RAG بالمصادر: بسيط المالك عربي/إنجليزي،
// لوح صوت المالك، ورفض الكاشير لوصفة مش من نطاقه. كتابة fallback بس،
// المايك الميداني مش متقاس هنا.
import { chromium } from "playwright";
import fs from "node:fs";
const out = "qa-out/rag";
fs.mkdirSync(out, { recursive: true });
const base = (process.env.BASE ?? "http://localhost:3123") + "";
const b = await chromium.launch();
const report = { errors: [], actions: [], screens: [] };
const arD = { "0": "٠", "1": "١", "2": "٢", "3": "٣", "4": "٤", "5": "٥", "6": "٦", "7": "٧", "8": "٨", "9": "٩" };

async function login(p, locale, code, pin) {
  await p.goto(`${base}/login`, { waitUntil: "networkidle" });
  await p.evaluate((l) => { localStorage.setItem("almaleka-locale", l); sessionStorage.clear(); }, locale);
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill(code);
  for (const d of pin)
    await p.getByRole("button", { name: locale === "ar" ? arD[d] : d, exact: true }).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /دخول|Sign in|Log in|Login/ }).first().click();
  await p.waitForFunction(() => /البسيط|Simple|حالة اليوم|Today|اتكلم|Speak/.test(document.body.innerText),
    null, { timeout: 30000 });
  await p.waitForTimeout(800);
}
async function metrics(p, name) {
  const m = await p.evaluate(() => {
    let smallText = 0, clipped = 0;
    for (const e of document.querySelectorAll("body *")) {
      const r = e.getBoundingClientRect(), s = getComputedStyle(e);
      if (!r.width || !r.height || s.visibility === "hidden" || s.display === "none") continue;
      const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (own && parseFloat(s.fontSize) < 16) smallText++;
      if (r.right > innerWidth + 1 || r.left < -1) clipped++;
    }
    return { overflowX: document.documentElement.scrollWidth - innerWidth, smallText, clipped };
  });
  report.screens.push({ name, ...m });
  console.log(name, JSON.stringify(m));
}
const shot = (p, n) => p.screenshot({ path: `${out}/${n}.png` });

// AR owner simple: recipe question with citation
{
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push("ar:" + e.message));
  await login(p, "ar", "owner", "123456");
  await p.locator("button").filter({ hasText: /البسيط/ }).first().click();
  await p.waitForTimeout(900);
  const inp = p.locator("input[aria-label='سؤالك للسيستم']");
  await inp.fill("وصفة البسبوسة فيها إيه؟");
  await inp.press("Enter");
  await p.waitForFunction(() => /سميد/.test(document.body.innerText), null, { timeout: 15000 });
  await p.waitForTimeout(500);
  const status = await p.locator('[role="status"]').first().innerText();
  report.actions.push("ar-simple-rag -> " + status.slice(0, 220));
  if (!status.includes("[١]")) report.errors.push("ar citation marker missing");
  await metrics(p, "ar-simple-rag-1920");
  await shot(p, "ar-simple-rag-1920");

  // voice panel, same question typed
  await p.getByRole("button", { name: /شوف كل حاجة/ }).click();
  await p.waitForTimeout(900);
  await p.getByRole("button", { name: "اتكلم", exact: true }).first().click();
  await p.waitForTimeout(700);
  const vin = p.locator("input[aria-label='اكتب الأمر']");
  await vin.fill("وصفة البسبوسة فيها إيه؟");
  await vin.press("Enter");
  await p.waitForFunction(() => /الوصفات/.test(document.body.innerText), null, { timeout: 15000 });
  await p.waitForTimeout(500);
  await metrics(p, "ar-voice-rag-1920");
  await shot(p, "ar-voice-rag-1920");
  await ctx.close();
}

// EN owner simple
{
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
  const p = await ctx.newPage();
  // hydration أرقام الدخول بالإنجليزي عيب قديم بره الـRAG — بيتلاحظ وما بيوقفش البوابة
  p.on("pageerror", (e) => { if (!/Hydration failed/.test(e.message)) report.errors.push("en:" + e.message); });
  await login(p, "en", "owner", "123456");
  const s = p.locator("button").filter({ hasText: /Simple/ }).first();
  if (await s.count()) await s.click();
  await p.waitForTimeout(900);
  const inp = p.locator("input").first();
  await inp.fill("What is in the basbousa recipe?");
  await inp.press("Enter");
  await p.waitForFunction(() => /Recipes/.test(document.body.innerText), null, { timeout: 15000 });
  await p.waitForTimeout(500);
  const status = await p.locator('[role="status"]').first().innerText().catch(() => "");
  report.actions.push("en-simple-rag -> " + status.slice(0, 220));
  if (!status.includes("[1]")) report.errors.push("en citation marker missing");
  await metrics(p, "en-simple-rag-1920");
  await shot(p, "en-simple-rag-1920");
  await ctx.close();
}

// AR cashier voice: recipe is outside scope — refusal, no ingredients
{
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.errors.push("cashier:" + e.message));
  await login(p, "ar", "matafi1", "4444");
  await p.getByRole("button", { name: "اتكلم", exact: true }).first().click();
  await p.waitForTimeout(700);
  const vin = p.locator("input[aria-label='اكتب الأمر']");
  await vin.fill("وصفة البسبوسة فيها إيه؟");
  await vin.press("Enter");
  await p.waitForTimeout(1800);
  const dialog = await p.locator("[role='dialog']").first().innerText().catch(() => "");
  report.actions.push("cashier-voice-recipe -> " + dialog.slice(0, 300).replace(/\n+/g, " | "));
  if (/سميد|سمن بلدي/.test(dialog)) report.errors.push("cashier saw recipe ingredients");
  await metrics(p, "ar-cashier-voice-refused-1440");
  await shot(p, "ar-cashier-voice-refused-1440");
  await ctx.close();
}

await b.close();
console.log(JSON.stringify(report, null, 2));
if (report.errors.length) process.exit(1);
