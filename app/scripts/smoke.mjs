// Smoke: demo server must be running first (npm run dev:demo, port 3123).
// One-time browser install: npx playwright install chromium
// Override target with BASE=http://localhost:3123 npm run qa:smoke
import { chromium } from "playwright";
const BASE = process.env.BASE ?? "http://localhost:3123";
let b;
try { b = await chromium.launch(); }
catch { console.error("Chromium مش متثبت — شغّل مرة واحدة: npx playwright install chromium"); process.exit(1); }
const page = await b.newPage({ viewport: { width: 1920, height: 1080 } });
try {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle", timeout: 15000 });
} catch { console.error(`الديمو مش شغال على ${BASE} — شغّل npm run dev:demo الأول`); await b.close(); process.exit(1); }
// Demo quick-login (owner). In production these buttons must not exist —
// that gate is frontend/backend (login-form), this script only uses demo.
const roleBtn = page.locator("button").filter({ hasText: /المالك|Owner/ }).first();
if (await roleBtn.count()) { await roleBtn.click(); await page.waitForTimeout(300); }
else {
  await page.locator("input").first().fill("owner");
  for (const d of [..."123456"].map((x) => "٠١٢٣٤٥٦٧٨٩"[+x]))
    await page.getByRole("button", { name: d, exact: true }).click();
}
await page.locator("button").filter({ hasText: /^(دخول|Login|Sign in)$/ }).first().click();
// انتظار شرط مش نوم ثابت: الدخول + تحميل الشاشة الرئيسية بياخدوا أكتر
// من ٣٫٥ ثانية تحت الحمل، فالنوم الثابت كان بيوقع السموك وهو سليم.
await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 30000 }).catch(() => {});
if (page.url().includes("/login")) { console.error("الدخول فشل — القاعدة مزروعة ديمو؟"); await b.close(); process.exit(1); }
console.log("login ok ->", page.url());
await b.close();
