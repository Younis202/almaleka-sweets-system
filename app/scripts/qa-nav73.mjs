/* بوابة ناف ٧٣ — تصحيح يونس: الريل بحضوره، اللي يسع يظهر موزعًا،
 * «المزيد» للزيادة بس، الأدوات ثابتة تحت بره القايمة.
 * محاكاة Playwright (مش جهاز حقيقي): أدوار × مقاسات × عربي/إنجليزي
 * × فاتح/غامق + المزيد مفتوح + لقطات للحكم بالعين. */
import { chromium } from "playwright";
import fs from "node:fs";

const BASE = process.env.BASE ?? "http://127.0.0.1:3123";
const out = "qa-out/nav73";
fs.mkdirSync(out, { recursive: true });
const PINS = { owner: "123456", admin: "222222", factory: "3333", matafi1: "4444" };
const ROLE_TOTAL = { owner: 13, admin: 13, factory: 6, matafi1: 8 };
let fails = 0;
const fail = (m) => { fails++; console.log("FAIL", m); };

const b = await chromium.launch();
async function login(ctx, user, lang = "ar", theme = "light") {
  const p = await ctx.newPage();
  p.on("pageerror", (e) => fail(`pageerror ${user}: ${e.message.slice(0, 120)}`));
  p.on("console", (m) => { if (/hydration/i.test(m.text())) fail(`hydration ${user}: ${m.text().slice(0, 120)}`); });
  await p.goto(BASE + "/login", { waitUntil: "networkidle" });
  await p.evaluate(([l, t]) => {
    localStorage.setItem("almaleka-locale", l);
    localStorage.setItem("almaleka-theme", t);
  }, [lang, theme]);
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill(user);
  const digs = lang === "ar" ? "١٢٣٤٥٦" : "123456";
  for (const d of PINS[user]) await p.getByRole("button", { name: digs[Number(d) - 1], exact: true }).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /دخول|Login|Sign in/ }).first().click();
  await p.waitForTimeout(2000);
  await p.locator("button").filter({ hasText: /كل حاجة|Everything/i }).last().click().catch(() => {});
  await p.waitForTimeout(800);
  return p;
}

async function auditNav(p, user, w, h, label) {
  const r = await p.evaluate(() => {
    const nav = document.querySelector("nav.rail");
    const main = nav.querySelector(".rail-main");
    const utils = nav.querySelector(".rail-utils");
    const btns = [...main.querySelectorAll("button")];
    const boxes = btns.map((x) => x.getBoundingClientRect());
    const utilBtns = utils ? [...utils.querySelectorAll("button")]
      .filter((x) => x.getBoundingClientRect().height > 0) : [];
    const more = btns.find((x) => /المزيد|More/.test(x.getAttribute("aria-label") || ""));
    const gaps = [];
    for (let i = 1; i < boxes.length; i++)
      gaps.push(Math.round(boxes[i].top - boxes[i - 1].bottom));
    return {
      shown: btns.length - (more ? 1 : 0),
      hasMore: Boolean(more),
      utilCount: utilBtns.length,
      utilBottom: utilBtns.length ? Math.round(utilBtns[utilBtns.length - 1].getBoundingClientRect().bottom) : 0,
      clipped: [...btns, ...utilBtns].some((x) => {
        const q = x.getBoundingClientRect();
        return q.bottom > innerHeight + 2 || q.top < -2 || q.right > innerWidth + 2 || q.left < -2;
      }),
      minGap: gaps.length ? Math.min(...gaps) : 99,
      firstTop: boxes.length ? Math.round(boxes[0].top) : 0,
      ih: innerHeight,
    };
  });
  const total = ROLE_TOTAL[user];
  const overflow = total - r.shown;
  console.log(`${label}: shown=${r.shown}/${total} overflow=${overflow} more=${r.hasMore} utils=${r.utilCount} minGap=${r.minGap} firstTop=${r.firstTop}`);
  if (r.clipped) fail(`${label} nav clipped`);
  if (w >= 768) {
    if (r.utilCount !== 4) fail(`${label} utilities not 4 visible (${r.utilCount})`);
    if (r.utilBottom > h - 4 || r.utilBottom < h - 40) fail(`${label} utilities not pinned bottom (bottom=${r.utilBottom} h=${h})`);
    if (overflow === 0 && r.hasMore) fail(`${label} more exists though all fit`);
    if (overflow > 0 && !r.hasMore) fail(`${label} overflow ${overflow} without more`);
    if (r.minGap < 9) fail(`${label} gaps squeezed minGap=${r.minGap}`);
  } else if (!r.hasMore) fail(`${label} mobile without more (utilities buried)`);
  return r;
}

const SIZES = [[1024, 768], [1280, 800], [1440, 900], [1920, 1080], [1024, 600], [390, 844]];
for (const user of Object.keys(PINS)) {
  for (const [w, h] of SIZES) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 1400, isMobile: w < 768 });
    const p = await login(ctx, user);
    await auditNav(p, user, w, h, `${user} ${w}x${h}`);
    await p.screenshot({ path: `${out}/${user}-${w}x${h}.png` });
    // المزيد مفتوح: لازم يشيل الزيادة بس (أو أدوات التليفون)
    const moreBtn = p.getByRole("button", { name: /المزيد/ });
    if (await moreBtn.count()) {
      await moreBtn.first().evaluate((el) => el.click()); await p.waitForTimeout(500);
      const sheetTiles = await p.evaluate(() =>
        document.querySelectorAll(".more-sheet button[aria-current]").length);
      console.log(`  more-sheet ${user} ${w}x${h}: overflow tiles=${sheetTiles}`);
      await p.screenshot({ path: `${out}/${user}-more-${w}x${h}.png` });
    }
    await ctx.close();
  }
}
// إنجليزي + غامق مالك تاب وديسكتوب
for (const [w, h] of [[1024, 768], [1440, 900], [390, 844]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: w < 768 });
  const p = await login(ctx, "owner", "en", "dark");
  await auditNav(p, "owner", w, h, `owner-en-dark ${w}x${h}`);
  await p.screenshot({ path: `${out}/owner-en-dark-${w}x${h}.png` });
  const moreBtn = p.getByRole("button", { name: /المزيد|More/ });
  if (await moreBtn.count()) {
    await moreBtn.first().evaluate((el) => el.click()); await p.waitForTimeout(500);
    await p.screenshot({ path: `${out}/owner-en-dark-more-${w}x${h}.png` });
  }
  await ctx.close();
}
await b.close();
console.log(`\nNAV73 GATE: fails=${fails}`);
process.exit(fails ? 1 : 0);
