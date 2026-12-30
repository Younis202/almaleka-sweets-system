import { chromium } from "playwright";
const b = await chromium.launch();
for (const locale of ["ar", "en"]) {
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
  const p = await ctx.newPage();
  await p.goto((process.env.BASE ?? "http://localhost:3123") + "/login", { waitUntil: "networkidle" });
  await p.evaluate((l) => { localStorage.setItem("almaleka-locale", l); sessionStorage.clear(); }, locale);
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill("admin");
  for (const d of "222222") await p.getByRole("button", { name: locale === "ar" ? "٢" : "2", exact: true }).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /دخول|Sign in|Log in|Login/ }).first().click();
  await p.waitForFunction(() => /البسيط|Simple/.test(document.body.innerText), null, { timeout: 30000 });
  await p.waitForTimeout(600);
  await p.locator("button").filter({ hasText: /البسيط|Simple/ }).first().click();
  await p.waitForTimeout(900);
  const inp = p.locator("input").first();
  await inp.fill(locale === "ar" ? "مين ما قفلش ورديته؟" : "who has not closed their shift?");
  await inp.press("Enter"); await p.waitForTimeout(600);
  console.log(locale, await p.locator('[role="status"]').first().innerText().catch(() => "?"));
  await p.screenshot({ path: `qa-out/manager10/final-${locale}-simple.png` });
  await ctx.close();
}
await b.close();
