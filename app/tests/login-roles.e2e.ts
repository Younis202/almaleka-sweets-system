// كل دور بيدخل وبيوصل لسطحه الصح، والشاشات اللي مش من صلاحيته مش ظاهرة.
import { expect } from "e2e";
import { test } from "@e2e-dev/web";
import { DEMO, loginAs } from "./helpers";

test("المالك بيدخل على البوابة (بسيط / كل حاجة)", async ({ app, screen }) => {
  await loginAs(app, screen, DEMO.owner.code, DEMO.owner.pin);
  await expect(screen.getByRole("button", "ادخل بالبسيط")).toBeVisible();
  await expect(screen.getByRole("button", "ادخل بكل حاجة")).toBeVisible();
});

test("المدير بيدخل على البوابة زي المالك", async ({ app, screen }) => {
  await loginAs(app, screen, DEMO.admin.code, DEMO.admin.pin);
  await expect(screen.getByRole("button", "ادخل بالبسيط")).toBeVisible();
  await expect(screen.getByRole("button", "ادخل بكل حاجة")).toBeVisible();
});

test("الكاشير بيدخل على الكاشير على طول، من غير تقارير المالك", async ({
  app,
  screen,
}) => {
  await loginAs(app, screen, DEMO.cashier.code, DEMO.cashier.pin);
  await expect(screen.getByRole("heading", "الكاشير")).toBeVisible();
  await expect(screen.getByRole("button", "تقارير المالك")).toHaveCount(0);
  await expect(screen.getByRole("button", "المحاسبة والأجهزة")).toHaveCount(0);
});

test("المصنع بيدخل على الإنتاج، من غير الكاشير", async ({ app, screen }) => {
  await loginAs(app, screen, DEMO.factory.code, DEMO.factory.pin);
  await expect(
    screen.getByRole("heading", "الإنتاج والوصفات"),
  ).toBeVisible();
  await expect(screen.getByRole("button", "الكاشير")).toHaveCount(0);
});
