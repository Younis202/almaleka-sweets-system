import { describe, expect, it } from "vitest";
import { translateText } from "./i18n";

describe("translateText — حدود كلمات، من غير فساد أسماء", () => {
  it("مفاتيح قصيرة ما تبوّظش كلمات حقيقية", () => {
    expect(translateText("جلاش باللحمة")).not.toContain("EGPلاش");
    expect(translateText("باتش جديد")).not.toContain("stale");
    expect(translateText("ممنوع")).not.toContain("mm");
    expect(translateText("للبيع")).not.toContain("per");
  });
  it("عبارات كاملة وأسماء معروفة بتترجم، والمجهول يفضل زي ما هو", () => {
    expect(translateText("المخزون بيقل في فرع الجارحي")).toContain("Stock is running low");
    expect(translateText("كنافة بالقشطة")).toContain("Kunafa");
    expect(translateText("محمد علي")).toBe("محمد علي");
    expect(translateText("تورتة عيد ميلاد أحمد")).toContain("cake");
    expect(translateText("تورتة عيد ميلاد أحمد")).not.toContain("Cakesة");
  });
  it("أرقام ووحدات وإجابات صوت إنجليزي", () => {
    expect(translateText("بيعنا النهاردة ١٠٠ ج")).toContain("100 EGP");
    expect(translateText("صافي آخر ٢٥ يوم ٥٠٠ ج")).toContain("Net");
    expect(translateText("منتهي واعزله: كنافة")).toContain("Expired");
    expect(translateText("في البيت")).not.toContain("There are");
  });
});
