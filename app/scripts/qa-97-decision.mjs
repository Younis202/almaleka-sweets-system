// QA ٩٧ مركز: قسم قرار بكرة الموحّد بس — سيناريوهات/دارك/إنجليزي/موبايل/تابلت/مصنع.
import { chromium } from "playwright";
const BASE = "http://127.0.0.1:3123";
const out = "/home/hatch/workspace/almaleka/qa-97";
const b = await chromium.launch();
async function login(w, h, user = "owner", pin = "123456", opts = {}) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  if (opts.dark) await ctx.addInitScript(() => localStorage.setItem("almaleka-theme", "dark"));
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("pageerror", e.message.slice(0, 160)));
  await p.goto(BASE + "/login", { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(1500);
  await p.locator("input").first().fill(user);
  const digs = "١٢٣٤٥٦٧٨٩٠";
  for (const d of pin) await p.getByRole("button", { name: digs[Number(d) - 1] || "٠", exact: true }).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /دخول/ }).first().click();
  await p.waitForTimeout(2200);
  await p.locator("button").filter({ hasText: /كل حاجة/ }).last().click().catch(() => {});
  await p.waitForTimeout(700);
  return [ctx, p];
}
async function decisionShot(p, name) {
  await p.goto(BASE + "/production", { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(1100);
  const head = p.getByRole("heading", { name: /قرار بكرة الموحّد|unified decision/ }).first();
  console.log(name, "decision", await head.count());
  if (!(await head.count())) return;
  const sec = head.locator("xpath=ancestor::section[1]");
  await sec.scrollIntoViewIfNeeded(); await p.waitForTimeout(500);
  const overflow = await p.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth);
  console.log(name, "overflow", overflow);
  await sec.screenshot({ path: `${out}/${name}.png` });
  const t = await sec.innerText();
  console.log(name, t.slice(0, 420).replace(/\n/g, " | "));
}
const [ctx, p] = await login(1920, 1080);
await decisionShot(p, "state-decision-balanced");
for (const [nm, label] of [["margin", /هامش/], ["service-cash", /خدمة وسيولة/]]) {
  const t = p.getByRole("tab", { name: label }).first();
  if (await t.count()) { await t.click(); await p.waitForTimeout(600);
    const head = p.getByRole("heading", { name: /قرار بكرة الموحّد/ }).first();
    await head.locator("xpath=ancestor::section[1]")
      .screenshot({ path: `${out}/state-decision-${nm}.png` });
    console.log(nm, "shot"); }
}
await ctx.close();
const [ctxD, pD] = await login(1920, 1080, "owner", "123456", { dark: true });
await decisionShot(pD, "dark-decision");
await ctxD.close();
const [ctxE, pE] = await login(1920, 1080);
await pE.goto(BASE + "/today", { waitUntil: "domcontentloaded" }); await pE.waitForTimeout(900);
await pE.getByRole("button", { name: "English" }).first().click().catch(() => {});
await pE.waitForTimeout(1500);
await decisionShot(pE, "en-decision");
await ctxE.close();
const [ctxM, pM] = await login(390, 844);
await decisionShot(pM, "mobile-decision");
await ctxM.close();
const [ctxT, pT] = await login(768, 1024);
await decisionShot(pT, "tablet768-decision");
await ctxT.close();
const [ctxF, pF] = await login(1920, 1080, "factory", "3333");
await decisionShot(pF, "role-factory-decision");
await ctxF.close();
await b.close();
console.log("DONE decision shots");
