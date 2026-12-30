// اسأل السيستم (RAG): المالك يسأل عن وصفة في البسيط فيرجع بمصدر،
// والكاشير يسأل نفس السؤال بالصوت فيترد — الوصفة مش من نطاقه.
import { expect } from "e2e";
import { test } from "@e2e-dev/web";
import { DEMO, loginAs } from "./helpers";

test("المالك: سؤال وصفة في البسيط بإجابة ومصدر", async ({ app, screen }) => {
  await loginAs(app, screen, DEMO.owner.code, DEMO.owner.pin);
  await screen.getByRole("button", "ادخل بالبسيط").click();
  await screen.getByLabel("سؤالك للسيستم").fill("وصفة البسبوسة فيها إيه؟");
  await screen.getByRole("button", "جاوبني").click();
  await expect(screen.getByText(/سميد/)).toBeVisible();
  await expect(screen.getByText(/الوصفات —/)).toBeVisible();
});

test("الكاشير: سؤال الوصفة بالصوت بيترد من غير مكونات", async ({ app, screen }) => {
  await loginAs(app, screen, DEMO.cashier.code, DEMO.cashier.pin);
  await screen.getByRole("button", "اتكلم").click();
  await screen.getByLabel("اكتب الأمر").fill("وصفة البسبوسة فيها إيه؟");
  await screen.getByRole("button", "نفذ").click();
  await expect(
    screen.getByText(/مش بتتقال والزبون واقف|مش من نطاق الكاشير/),
  ).toBeVisible();
});
