import { chromium } from "playwright";
import fs from "node:fs";
const out = `/home/hatch/workspace/almaleka/qa/cashier-eye`;
fs.mkdirSync(out, { recursive: true });
const base = "http://localhost:3123";
const b = await chromium.launch();
const log = []; const push = (x) => { log.push(x); console.log(x); };
const arD = {"0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩"};
async function login(p, locale = "ar", code = "matafi1", pin = "4444") {
  await p.context().clearCookies();
  await p.goto(`${base}/login`, { waitUntil: "networkidle" });
  await p.evaluate((l) => { localStorage.setItem("almaleka-locale", l); sessionStorage.clear(); }, locale);
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("input").first().fill(code);
  for (const d of pin) await p.getByRole("button", { name: locale === "ar" ? arD[d] : d, exact: true }).click();
  await p.waitForTimeout(250);
  await p.locator("button").filter({ hasText: /دخول|Sign in|Log in|Login|Enter/ }).first().click();
  await p.waitForSelector("nav button[aria-label]", { timeout: 45000 });
  await p.waitForTimeout(900);
}
const body = async (p, n = 650) => (await p.locator("body").innerText()).replace(/\n+/g, " | ").slice(0, n);
const toast = async (p) => (await p.locator('[role="status"],[role="alert"]').allInnerTexts().catch(() => [])).join("|").slice(0, 220);
async function voice(p, q, locale = "ar") {
  const speak = locale === "ar" ? "اتكلم" : "Speak";
  const label = locale === "ar" ? "اكتب الأمر" : "Type the command";
  if (!(await p.locator(`input[aria-label='${label}']`).count())) {
    await p.getByRole("button", { name: speak, exact: true }).first().click(); await p.waitForTimeout(550);
  }
  const vin = p.locator(`input[aria-label='${label}']`);
  await vin.fill(q); await vin.press("Enter"); await p.waitForTimeout(700);
  const dlgNow = await p.locator("[role='dialog']").first().innerText().catch(() => "");
  if (dlgNow.includes("قول أمرك") || dlgNow.includes("Say it —")) { // سباق إعادة رسم بلع الإدخال
    await vin.fill(q); await vin.press("Enter"); await p.waitForTimeout(800);
  }
  const d = await p.locator("[role='dialog']").first().innerText().catch(() => "(closed)");
  const lines = d.split("\n").filter(Boolean);
  push(`voice ${q} -> ${lines.slice(3, 11).join(" | ").slice(0, 460)}`);
  return d;
}
async function confirmVoice(p, pin) {
  if (pin) {
    const pinInput = p.locator("[role='dialog'] input[type='password']").last();
    await pinInput.fill(pin); await p.waitForTimeout(200);
  }
  await p.locator("[role='dialog']").getByRole("button", { name: /أكّد|Confirm/ }).last().click();
  await p.waitForTimeout(1400);
  push(`confirm -> toast=${await toast(p)} :: ${await body(p, 420)}`);
}
async function customerOff(p) {
  const sw = p.getByRole("switch", { name: /زبون واقف|Customer present/ }).first();
  if (await sw.count() && (await sw.getAttribute("aria-checked")) === "true") { await sw.click(); await p.waitForTimeout(350); }
}

const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
p.on("pageerror", (e) => push("PAGEERROR " + e.message));
await login(p);
push("landing(pos) -> " + await body(p, 420));
await p.screenshot({ path: `${out}/final-ar-pos.png` });

// صوت: إضافة متعددة في جملة + تأكيد + تراجع بيشيل فعلًا
await voice(p, "ضيف نص كيلو كنافة وربع كيلو بسبوسة وتلات قطع جاتوه شوكولاتة");
await p.screenshot({ path: `${out}/final-ar-voice-multi.png` });
await confirmVoice(p);
push("cart after voice add -> " + await body(p, 700));
await voice(p, "تراجع");
push("cart after undo -> " + await body(p, 500));

// صوت: إضافة + خصم + تعليق + معلقات + استرجاع + شيل
await voice(p, "ضيف نص كيلو كنافة");
await confirmVoice(p);
await voice(p, "اعمل خصم خمسة في المية");
await confirmVoice(p);
push("cart with discount -> " + await body(p, 650));
await voice(p, "علّق الفاتورة");
await confirmVoice(p);
push("after hold -> " + await body(p, 500));
await voice(p, "المعلقات إيه؟");
const recallDlg = await voice(p, "رجع المعلقة");
if (recallDlg.includes("اختار واحد")) await voice(p, "الأول"); // أكتر من معلقة: اختيار بالصوت
await confirmVoice(p);
push("after recall -> " + await body(p, 650));
await voice(p, "شيل الكنافة من الفاتورة");
await confirmVoice(p);
push("after remove -> " + await body(p, 450));

// لمس: بيع كاش بباقي + إيصال
await p.locator("button").filter({ hasText: "علبة مشكل شرقي ١ كجم" }).first().click();
await p.waitForTimeout(500);
const paidInput = p.locator("label").filter({ hasText: "المستلم كاش" }).locator("input").first();
await paidInput.fill("500"); await p.waitForTimeout(300);
push("before complete -> " + await body(p, 650));
await p.getByRole("button", { name: "إتمام البيع" }).click(); await p.waitForTimeout(1600);
push("sale done -> toast=" + await toast(p) + " :: " + await body(p, 650));
await p.screenshot({ path: `${out}/final-ar-receipt.png` });
await p.getByRole("button", { name: "فاتورة جديدة" }).click(); await p.waitForTimeout(500);

// لمس: دفع مقسم ناقص المستلم ما يعديش، وبعدين يكمل
await p.locator("button").filter({ hasText: "بونبونيرة شوكولاتة" }).first().click();
await p.waitForTimeout(500);
await p.getByRole("button", { name: "مقسم", exact: true }).click(); await p.waitForTimeout(400);
const splitCash = p.locator("label").filter({ hasText: "اللي دخل الدرج" }).locator("input").first();
const splitCard = p.locator("label").filter({ hasText: "على الماكينة" }).locator("input").first();
await splitCash.fill("100"); await splitCard.fill("180"); await p.waitForTimeout(300);
const paid2 = p.locator("label").filter({ hasText: "المستلم كاش" }).locator("input").first();
await paid2.fill("50"); await p.waitForTimeout(300);
push("split paid< cash part, complete disabled=" + await p.getByRole("button", { name: "إتمام البيع" }).isDisabled());
await paid2.fill("100"); await p.waitForTimeout(300);
push("split paid ok, complete disabled=" + await p.getByRole("button", { name: "إتمام البيع" }).isDisabled());
await p.getByRole("button", { name: "إتمام البيع" }).click(); await p.waitForTimeout(1600);
push("split sale -> " + await body(p, 550));
await p.getByRole("button", { name: "فاتورة جديدة" }).click(); await p.waitForTimeout(500);

// مرتجع جزئي لمس من آخر فاتورة
await p.getByRole("button", { name: "مرتجع", exact: true }).click(); await p.waitForTimeout(600);
await p.locator("button").filter({ hasText: "اختار" }).first().click(); await p.waitForTimeout(600);
await p.getByRole("button", { name: "زوّد المرتجع" }).first().click(); await p.waitForTimeout(400);
push("return preview -> " + await body(p, 650));
await p.getByRole("button", { name: "تسجيل المرتجع" }).click(); await p.waitForTimeout(1600);
push("return done -> toast=" + await toast(p) + " :: " + await body(p, 500));
await voice(p, "المرتجعات النهاردة كام؟"); // زبون واقف: داخلي يترفض
await customerOff(p);
await voice(p, "المرتجعات النهاردة كام؟");
await voice(p, "كلمني عن النهاردة");
await voice(p, "إيه اللي مستني تصرفي؟");
await voice(p, "هدف فرعنا وصلنا لفين؟");

// صوت داخلي: طلب تحويل + هالك برقم سري + رسالة للمصنع
await voice(p, "اطلب خمسة كيلو بسبوسة من المصنع");
await confirmVoice(p);
await voice(p, "سجّل هالك ربع كيلو كنافة عشان صلاحيتها خلصت");
await p.screenshot({ path: `${out}/final-ar-voice-waste.png` });
await confirmVoice(p, "9999"); // رقم غلط يترفض
await confirmVoice(p, "4444");
await voice(p, "ابعت رسالة للمصنع إن البسبوسة قربت تخلص");
await confirmVoice(p);
await voice(p, "الهالك كام النهاردة؟");
await p.keyboard.press("Escape"); await p.waitForTimeout(300);

// تورتة أم يوسف: تقديم لجاهز بالصوت + تسليم وقبض الباقي بالصوت
await voice(p, "جهز تورتة أم يوسف");
await confirmVoice(p, "4444");
await p.waitForTimeout(2500); // snapshot refresh قبل التسليم
await voice(p, "سلم تورتة أم يوسف");
await p.screenshot({ path: `${out}/final-ar-voice-cake-deliver.png` });
await confirmVoice(p, "4444");
await voice(p, "طلبات التورت اللي تسليمها النهاردة إيه؟");
await p.keyboard.press("Escape"); await p.waitForTimeout(300);

// أوفلاين: بيع يتحفظ ويتزامن
await p.locator("nav button[aria-label='الكاشير']").click(); await p.waitForTimeout(700);
await p.locator("button").filter({ hasText: "تمر بالشوكولاتة" }).first().click(); await p.waitForTimeout(500);
await ctx.setOffline(true);
await p.getByRole("button", { name: "إتمام البيع" }).click(); await p.waitForTimeout(1800);
push("offline sale -> " + await body(p, 550));
await ctx.setOffline(false);
await p.waitForTimeout(2500);
push("back online -> toast=" + await toast(p) + " :: " + await body(p, 450));

// قفل أعمى لمس + إعادة فتح
await p.locator("nav button[aria-label='الورديات والقفل']").click(); await p.waitForTimeout(800);
await p.screenshot({ path: `${out}/final-ar-shifts.png` });
const closeBtn = p.getByRole("button", { name: /اقفل دي/ }).first();
if (await p.locator("input[aria-label*='المعدود']").count() || await closeBtn.count()) {
  if (await closeBtn.count()) await closeBtn.click();
  await p.waitForTimeout(600);
  const counted = p.locator("input[aria-label*='المعدود']").first();
  await counted.fill("1000"); await p.waitForTimeout(300);
  await p.getByRole("button", { name: /أكّد القفل|اقفل الوردية|تأكيد القفل/ }).last().click().catch(async () => {
    push("close confirm buttons=" + (await p.locator("button").allInnerTexts()).join(",").slice(0, 400));
  });
  await p.waitForTimeout(1600);
  push("shift closed -> toast=" + await toast(p) + " :: " + await body(p, 600));
  await p.screenshot({ path: `${out}/final-ar-shift-closed.png` });
}

// كاشير الجارحي: استلام التحويل اللي في الطريق بالصوت
await login(p, "ar", "jarhi1", "5555");
push("jarhi landing -> " + await body(p, 350));
await voice(p, "استلمت التحويل"); // زبون واقف يترفض
await customerOff(p);
await voice(p, "التحويلات المستنية فين؟");
await voice(p, "استلمت التحويل");
await p.screenshot({ path: `${out}/final-ar-voice-receive.png` });
await confirmVoice(p, "5555");
await voice(p, "التحويلات المستنية فين؟");
await p.keyboard.press("Escape"); await p.waitForTimeout(300);

// كاشير عبد العليم: تسليم التورتة الجاهزة بالصوت
await login(p, "ar", "abdulalim1", "6666");
await voice(p, "طلبات التورت اللي تسليمها النهاردة إيه؟");
await customerOff(p);
await voice(p, "سلم تورتة أم فريدة");
await confirmVoice(p, "6666");
await p.keyboard.press("Escape"); await p.waitForTimeout(300);

// EN: إضافة + معلقات + رفض سليم
await login(p, "en", "matafi1", "4444");
push("en landing -> " + await body(p, 420));
await voice(p, "add half a kilo kunafa and a quarter kilo basbousa", "en");
await confirmVoice(p);
push("en cart -> " + await body(p, 600));
await voice(p, "what is the margin?", "en");
await voice(p, "how much is a kilo of basbousa?", "en");
await voice(p, "something totally unclear please", "en");
await p.screenshot({ path: `${out}/final-en-voice.png` });
await p.keyboard.press("Escape");

fs.writeFileSync(`${out}/report-actions.json`, JSON.stringify({ log }, null, 2));
await b.close();
