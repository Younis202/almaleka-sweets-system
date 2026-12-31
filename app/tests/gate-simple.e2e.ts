// البوابة → البسيط → كل حاجة: الطريق اليومي للمالك.
import { expect } from "e2e";
import { test } from "@e2e-dev/web";
import { DEMO, loginAs } from "./helpers";

test("المالك: بوابة ثم بسيط ثم كل حاجة", async ({ app, screen }) => {
  await loginAs(app, screen, DEMO.owner.code, DEMO.owner.pin);

  await screen.getByRole("button", "ادخل بالبسيط").click();
  await expect(
    screen.getByRole("heading", /صباح الخير|مساء الخير/),
  ).toBeVisible();
  await expect(screen.getByRole("button", "شوف كل حاجة")).toBeVisible();

  await screen.getByRole("button", "شوف كل حاجة").click();
  await expect(screen.getByRole("heading", "حالة اليوم")).toBeVisible();
  await expect(screen.getByRole("button", "الكاشير")).toBeVisible();
  // ناف ٧٣: اللي ما يسعش في الريل جوه «المزيد» — الناس والتوصيل من الزيادة
  await screen.getByRole("button", /المزيد/).click();
  await expect(screen.getByRole("button", "الناس والتوصيل")).toBeVisible();
});
