// دخول حقيقي بالكود + الكيباد (مش أزرار الدخول التجريبي السريع):
// نفس الطريق اللي الموظف بيمشيه، بأكواد البذرة التجريبية بس.
import { expect, type App, type Screen } from "e2e";

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";

export async function loginAs(
  app: App,
  screen: Screen,
  code: string,
  pin: string,
): Promise<void> {
  await app.open("/login");
  await expect(screen.getByRole("heading", "تسجيل الدخول")).toBeVisible();
  await screen.getByLabel("كود الموظف").fill(code);
  for (const d of pin) {
    await screen
      .getByRole("button", AR_DIGITS[Number(d)], { exact: true })
      .click();
  }
  await screen.getByRole("button", "دخول", { exact: true }).click();
}

export const DEMO = {
  owner: { code: "owner", pin: "123456" },
  admin: { code: "admin", pin: "222222" },
  factory: { code: "factory", pin: "3333" },
  cashier: { code: "matafi1", pin: "4444" },
} as const;
