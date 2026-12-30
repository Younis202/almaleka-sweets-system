import { chromium } from "playwright";
import fs from "node:fs";
const out = `qa-out/manager10`;
fs.mkdirSync(out, { recursive: true });
const base = (process.env.BASE ?? "http://localhost:3123") + "";
const b = await chromium.launch();
const log = [];
const say = (s) => { log.push(s); console.log(s); };
const arD = {"0":"٠","1":"١","2":"٢","3":"٣","4":"٤","5":"٥","6":"٦","7":"٧","8":"٨","9":"٩"};
const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
const p = await ctx.newPage();
p.on("pageerror", e => say("PAGEERROR " + e.message));
await p.goto(`${base}/login`, { waitUntil: "networkidle" });
await p.evaluate(() => { localStorage.setItem("almaleka-locale", "ar"); sessionStorage.clear(); });
await p.reload({ waitUntil: "networkidle" });
await p.locator("input").first().fill("admin");
for (const d of "222222") await p.getByRole("button", { name: arD[d], exact: true }).click();
await p.waitForTimeout(250);
await p.locator("button").filter({ hasText: /دخول/ }).first().click();
await p.waitForFunction(() => /البسيط/.test(document.body.innerText), null, { timeout: 30000 });
await p.waitForTimeout(700);
await p.locator("button").filter({ hasText: /البسيط/ }).first().click();
await p.waitForTimeout(900);

// drawer consistency: simple tile
const simpleText = await p.locator("body").innerText();
say("simple-drawer-line=" + (simpleText.match(/الأدراج\n([^\n]+)/)?.[1] ?? "?"));
// ask fixed questions
const inp = p.locator("input[aria-label='سؤالك للسيستم']");
for (const q of ["مين ما قفلش ورديته؟", "التحويلات المستنية إيه؟", "فيه تورت متأخرة؟", "الهالك كام في كل فرع؟", "الدرج واقف فين؟"]) {
  await inp.fill(q); await inp.press("Enter"); await p.waitForTimeout(400);
  say(`ask ${q} -> ${await p.locator('[role="status"]').first().innerText().catch(() => "?")}`);
}
await p.screenshot({ path: `${out}/after-ar-simple-ask.png` });

// approve transfer in simple: wrong PIN rejected, then correct
await p.getByRole("button", { name: "اعتمد", exact: true }).first().click();
await p.waitForTimeout(500);
const pinInput = p.locator("input[type='password'], input[inputmode='numeric']").first();
say("approve-pin-visible=" + await pinInput.isVisible().catch(() => false));
if (await pinInput.count()) {
  await pinInput.fill("999999");
  await p.getByRole("button", { name: /أكّد الاعتماد|تأكيد/ }).first().click();
  await p.waitForTimeout(900);
  say("wrong-pin-body-has-transfer=" + /تحويل تح-3 مستني اعتمادك/.test(await p.locator("body").innerText()));
  await p.screenshot({ path: `${out}/after-approve-wrong-pin.png` });
  const pin2 = p.locator("input[type='password'], input[inputmode='numeric']").first();
  if (await pin2.count()) {
    await pin2.fill("222222");
    await p.getByRole("button", { name: /أكّد الاعتماد|تأكيد/ }).first().click();
    await p.waitForTimeout(1500);
    say("after-approve-transfer-gone=" + !/تحويل تح-3 مستني اعتمادك/.test(await p.locator("body").innerText()));
  }
}
await p.screenshot({ path: `${out}/after-approve.png` });

// voice: send message to everyone, confirm on screen
await p.getByRole("button", { name: "اتكلم", exact: true }).first().click();
await p.waitForTimeout(700);
const vin = p.locator("input[aria-label='اكتب الأمر']");
await vin.fill("ابعت رسالة للكل إن فيه اجتماع بكرة الساعة تسعة");
await vin.press("Enter"); await p.waitForTimeout(700);
say("voice-message-panel=" + (await p.locator("[role='dialog']").first().innerText()).replace(/\n+/g, " | ").slice(0, 400));
await p.screenshot({ path: `${out}/after-voice-message.png` });
const confirmBtn = p.locator("[role='dialog'] button").filter({ hasText: /أكّد|تأكيد|نفّذ/ }).first();
say("voice-message-confirm=" + await confirmBtn.innerText().catch(() => "none"));
if (await confirmBtn.count()) { await confirmBtn.click(); await p.waitForTimeout(1500); }
say("voice-message-after=" + (await p.locator("body").innerText()).replace(/\n+/g, " | ").slice(0, 300));
await p.keyboard.press("Escape"); await p.waitForTimeout(400);

// voice questions after fix
await p.getByRole("button", { name: "اتكلم", exact: true }).first().click();
await p.waitForTimeout(600);
for (const q of ["مين ما قفلش ورديته؟", "التحويلات المستنية فين؟", "فيه تورت متأخرة؟", "الهالك كام؟"]) {
  const v = p.locator("input[aria-label='اكتب الأمر']");
  await v.fill(q); await v.press("Enter"); await p.waitForTimeout(550);
  say(`voice ${q} -> ${(await p.locator("[role='dialog']").first().innerText()).replace(/\n+/g, " | ").slice(0, 360)}`);
}
await p.keyboard.press("Escape"); await p.waitForTimeout(400);

// full: shifts drawer total vs simple
await p.getByRole("button", { name: /شوف كل حاجة/ }).click(); await p.waitForTimeout(900);
const nav = p.locator("nav button[aria-label]");
const labels = await nav.evaluateAll(els => els.map(e => e.getAttribute("aria-label")));
await nav.nth(labels.indexOf("الورديات والقفل")).click(); await p.waitForTimeout(800);
const shiftsText = await p.locator("body").innerText();
say("shifts-drawer=" + (shiftsText.match(/في الأدراج دلوقتي\n([^\n]+)/)?.[1] ?? shiftsText.replace(/\n+/g, "|").slice(0, 200)));
await p.screenshot({ path: `${out}/after-ar-shifts.png` });
// messages: sent announcement visible + ack
await nav.nth(labels.indexOf("المراسلات")).click(); await p.waitForTimeout(800);
say("messages-has-meeting=" + /اجتماع بكرة/.test(await p.locator("body").innerText()));
await p.screenshot({ path: `${out}/after-ar-messages.png` });
// inventory expired wording
await nav.nth(labels.indexOf("المخزون والصلاحية")).click(); await p.waitForTimeout(800);
const invText = await p.locator("body").innerText();
say("inventory-expired-wording=" + (invText.match(/انتهت خلاص[^\n]*/)?.[0] ?? "none") + " | sell-expired=" + /انتهت خلاص · بيّع/.test(invText));
await p.screenshot({ path: `${out}/after-ar-inventory.png` });
// today no -100%
await nav.nth(labels.indexOf("حالة اليوم")).click(); await p.waitForTimeout(800);
say("today-minus100=" + /−١٠٠/.test(await p.locator("body").innerText()) + " | " + ((await p.locator("body").innerText()).match(/لسه مفيش بيع النهاردة[^\n]*/)?.[0] ?? ""));
await p.screenshot({ path: `${out}/after-ar-today.png` });

fs.writeFileSync(`${out}/actions.log`, log.join("\n"));
await b.close();
