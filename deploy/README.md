# نشر الملكة المركزي — قاعدة بياناتنا
- Postgres 17 مركزي (٤ مواقع حقيقة واحدة) + كاشير أوفلاين يزامن.
- قبل الإنتاج: غيّر provider في schema.prisma إلى postgresql وadapter إلى @prisma/adapter-pg، ثم migrate deploy. المخطط portable أصلًا (فلوس قرش، كميات milli، enums نصوص).
- HTTPS: حط Caddy/Nginx قدام 127.0.0.1:3000 بشهادة، ولا تعرّض Postgres للإنترنت أبدًا.
- نسخ: خدمة backup يومية gzip واحتفاظ ٣٠ يوم + نسخة بره السيرفر (3-2-1) واختبار استرجاع شهري فعلي.
- أسرار في .env بره git. لا ALMALEKA_DEMO_MODE في الإنتاج.
