// الناس والتوصيل (النمو): التبويبات الأربعة بتفتح وبتتعلّم صح.
import { expect } from "e2e";
import { test } from "@e2e-dev/web";
import { DEMO, loginAs } from "./helpers";

test("المالك بيعدّي على تبويبات الناس والتوصيل الأربعة", async ({
  app,
  screen,
}) => {
  await loginAs(app, screen, DEMO.owner.code, DEMO.owner.pin);
  await screen.getByRole("button", "ادخل بكل حاجة").click();
  // ناف ٧٣: الناس والتوصيل في «المزيد» على مقاس الريل ده
  await screen.getByRole("button", /المزيد/).click();
  await screen.getByRole("button", "الناس والتوصيل").click();
  await expect(screen.getByRole("heading", "الناس والتوصيل")).toBeVisible();

  // اسم التبويب ممكن يبقى وراه عدّاد («· ٣») فالمطابقة جزئية عمدًا.
  for (const label of [
    "الناس والمرتبات",
    "التوصيل",
    "الزباين والولاء",
    "الفاتورة الإلكترونية",
  ]) {
    const tab = screen.getByRole("tab", label, { exact: false });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(screen.getByRole("tabpanel")).toBeVisible();
  }

  await screen.getByRole("tab", "الناس والمرتبات", { exact: false }).click();
  await expect(screen.getByText("حاضرين النهاردة")).toBeVisible();
});
