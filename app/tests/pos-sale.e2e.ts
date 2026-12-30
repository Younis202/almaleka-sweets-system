// بيع كاش حقيقي من أوله لآخره. بيكتب في القاعدة — عشان كده qa:e2e
// بيشغّله على نسخة مؤقتة من قاعدة الديمو، عمره ما يلمس الأصلية.
// «اتسجلت الفاتورة» بالذات (مش «اتحفظت أوفلاين»): لو السيرفر وقع
// الاختبار يقع، ما يعدّيش على الطابور الأوفلاين.
import { expect } from "e2e";
import { test } from "@e2e-dev/web";
import { DEMO, loginAs } from "./helpers";

test("الكاشير بيبيع صنف كاش والفاتورة بتتسجل", async ({ app, screen }) => {
  await loginAs(app, screen, DEMO.cashier.code, DEMO.cashier.pin);
  await expect(screen.getByRole("heading", "الكاشير")).toBeVisible();

  // البذرة ممكن تبقى ورديتها مقفولة (يوم الزرع عدى): الكاشير بيفتح
  // ورديته بنفسه الأول، زي أول اليوم الحقيقي.
  if (await screen.getByText("مفيش وردية مفتوحة").isVisible()) {
    await screen.getByRole("button", "الورديات والقفل").click();
    await expect(screen.getByRole("heading", "فتح وردية")).toBeVisible();
    await screen.getByLabel("عهدة الدرج (ج)").fill("500");
    await screen.getByRole("button", "افتح الوردية").click();
    await screen.getByRole("button", "الكاشير").click();
    await expect(screen.getByRole("heading", "الكاشير")).toBeVisible();
  }
  await expect(screen.getByText("الوردية مفتوحة")).toBeVisible();

  // أول بلاطة صنف فيها مخزون («باقي …») — مش مربوطة باسم صنف بعينه.
  await screen
    .getByRole("button")
    .filter({ hasText: "باقي" })
    .first()
    .click();

  const pay = screen.getByRole("button", "إتمام البيع", {
    exact: true,
    visible: true,
  });
  await expect(pay).toBeEnabled();
  await pay.click();

  await expect(screen.getByText("اتسجلت الفاتورة")).toBeVisible();
  await expect(
    screen.getByRole("button", "فاتورة جديدة", { exact: true }),
  ).toBeVisible();
});
