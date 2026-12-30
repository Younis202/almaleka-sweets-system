// e2e (e2e.com) — بوابة انحدار حتمية باللوكيترز بس، من غير أي موديل.
// مفيش agents هنا عمدًا: أي agent.act مستقبلي محتاج تغيير مقصود في الملف ده
// + مفتاح، ومش هيشتغل بالصدفة. التشغيل الآمن (قاعدة مؤقتة + إطفاء التيليمتري)
// من scripts/qa-e2e.mjs — `npm run qa:e2e`. التفاصيل: docs/e2e-framework.md
import type { E2EConfig } from "e2e";
import { web } from "@e2e-dev/web";

export default {
  tests: ["tests/**/*.e2e.ts"],
  targets: [
    {
      name: "chromium",
      engine: web({
        browser: "chromium",
        viewport: { width: 1920, height: 1080 },
        locale: "ar-EG",
        timezoneId: "Africa/Cairo",
      }),
      // الافتراضي هو سيرفر qa-e2e المؤقت؛ E2E_BASE بيوجّه لسيرفر تاني
      // (السكربت بيرفضه من غير تأكيد صريح لأن بيع الكاشير بيكتب في القاعدة).
      app: { url: process.env.E2E_BASE ?? "http://127.0.0.1:3137" },
    },
  ],
  // قاعدة واحدة مشتركة والبيع بيغيّرها: تسلسلي دايمًا، ومن غير إعادة
  // محاولة تخفي فشل حقيقي.
  workers: 1,
  retries: 0,
  // سيرفر النسخة المؤقتة بيترجم كل شاشة أول مرة (webpack)، فالمهلات
  // واسعة لبطء أول ترجمة، مش لتذبذب السلوك.
  timeout: 180_000,
  actionTimeout: 60_000,
  assertionTimeout: 30_000,
  // مفيش خطوات agent فمفيش حاجة تتسجل/تتعاد؛ الكاش مقفول أصلًا.
  cache: "off",
  output: "qa-out/e2e",
  reporters: ["list", "junit"],
  trace: "retain-on-failure",
  video: "off",
} satisfies E2EConfig;
