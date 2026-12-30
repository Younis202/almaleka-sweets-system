# ٦٦ — التانل + PWA ملء الشاشة (2026-12-30)

يونس جرّب على تاب عبر VS Code devtunnels: الدخول وقع بـ«Invalid Server Actions request»
وشريط المتصفح بياكل الشاشة والكيباد مقصوص من تحت.

## السبب والإصلاح
- التانل بيبعت Origin بتاع `*.devtunnels.ms` وx-forwarded-host بتاع localhost،
  فـNext بيرفض الـServer Action كـCSRF. الإصلاح في `next.config.ts`:
  `allowedDevOrigins` + `experimental.serverActions.allowedOrigins` لأصول
  devtunnels في التطوير بس؛ الإنتاج صارم إلا لو المشغّل حط
  `ALMALEKA_ALLOWED_ORIGINS` (hosts مفصولة بفواصل) لبروكسي حقيقي.
- PWA كاملة: `src/app/manifest.ts` بـdisplay fullscreen وdisplay_override
  (fullscreen/standalone/minimal-ui)، أيقونات PNG 192/512/maskable في
  `public/icons`، service worker شبكي بس (`public/sw.js` — ممنوع كاش لبيانات
  المحل) عشان التثبيت، viewport-fit cover + safe-area padding،
  appleWebApp capable.
- زر ملء شاشة/تثبيت (`src/components/fullscreen.tsx`) في الدخول والبوابة
  والبسيط والريل: لو التثبيت متاح يعرضه، غير كده Fullscreen API، وبيختفي
  لو شغال مثبّت أصلًا. مترجم EN.
- الدخول ما بيقصش: شيل `lg:h-screen lg:overflow-hidden` وتضغيط مسافات على
  الشاشات القصيرة (max-height 820) — الكيباد كامل على تاب 1024×768 و1280×800.

## تحقق
- محاكاة شكل التانل الحقيقي (forwarded-host=localhost، origin=devtunnels):
  عدّى فحص الأصل (الخطأ بقى action-id وهمي بس)؛ أصل شرير لسه مرفوض.
- manifest/sw/icons بيردوا 200، زر ملء الشاشة ظاهر، صفر سكرول دخول على
  1280×800 و1024×768 و390×844 (صور qa-out/login-tablet-*).
- اختبارات 429/429، TypeScript وdesign:check نضاف، build أخضر
  (/manifest.webmanifest static).

## حدود صريحة
- المتصفح ما بيفتحش fullscreen لوحده من غير لمسة/تثبيت (قاعدة متصفحات) —
  الحل الدائم: ثبّت من الزر أو من قائمة المتصفح «تثبيت التطبيق/إضافة للشاشة
  الرئيسية»، وبعدها بيفتح fullscreen من غير شريط عنوان على طول.
- لازم `git pull` وإعادة تشغيل `npm run dev:demo` على جهاز يونس عشان
  إعداد الأصول يتلقط (config ما بيتلقطش hot).
