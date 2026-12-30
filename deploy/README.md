# نشر الملكة — Postgres مركزي أو بايلوت SQLite

## Postgres (الإنتاج المركزي)
1. في مجلد deploy اعمل `.env` (بره git) فيه `POSTGRES_PASSWORD` قوية
   (أي رموز مسموحة — الرابط بيتبني بتشفير URL صح) و`ALMALEKA_PIN_PEPPER`
   (١٦+ حرف عشوائي — يتحط مرة واحدة قبل أول تشغيل ويتثبّت؛ تغييره بعد
   ما اتعملت بصمات أرقام سرية بيبطل مطابقتها وبيحتاج تصفير أرقام، فلو
   في تشغيل قائم أصلًا من غيره ما تخترعش واحد جديد فجأة) و`BACKUP_PASSPHRASE`
   (١٦+ حرف) واختياري `PG_POOL_MAX` و`ALMALEKA_HTTPS=1` لو في HTTPS قدامك.
   من غير أي سر من التلاتة الـcompose بيقع بصوت عالي قبل ما يشتغل.
2. `docker compose up -d --build` — التطبيق بيتحقق من البيئة، بيطبّق
   migrations Postgres، وبعدين يشتغل. Postgres مش معروض بره؛ التطبيق
   على 127.0.0.1:3000 وحط Caddy/Nginx HTTPS قدامه وفعّل ALMALEKA_HTTPS=1
   (HSTS + كوكي Secure تلقائي في الإنتاج). على http محلي سيبها 0.
3. أول مالك مرة واحدة بس من جوه حاوية التطبيق:
   `docker compose exec -e BOOTSTRAP_OWNER_NAME="…" -e BOOTSTRAP_OWNER_CODE=owner -e BOOTSTRAP_OWNER_PIN=… -e BOOTSTRAP_BRANCHES="ميدان المطافي,سيراميك الجارحي,مسجد الشيخ عبد العليم" app npm run db:bootstrap`
   الرقم مؤقت وبيتغير أول دخول. بيرفض لو في مستخدمين/فروع/ديمو أصلًا.
   بذرة العرض مش موجودة في صورة الإنتاج أصلًا.
4. نسخ يومي: `docker compose --profile backup up -d backup` — نسخة
   AES-256-GCM متحقق منها (فك + فحص قبل الاعتماد) على volume `almaleka-backups`.
   الفشل العابر بيُعاد تلقائيًا (`BACKUP_ATTEMPTS`، الافتراضي ٣)، وبقايا
   tmp القديمة بتتنضف، والاحتفاظ (`BACKUP_RETENTION_DAYS`) بيمسح بس نسخ
   الملكة الدقيقة الاسم اللي جواها علامة ALM1 — أي ملف تاني ما يتلمسش.
   خد نسخة من الـvolume بره السيرفر دوريًا؛ نسخة على نفس القرص مش حماية.

## استرجاع (اتدرب عليه شهريًا على قاعدة تجريبية)
الاسترجاع بيشتغل من خدمة `backup` مش `app`: هي اللي معاها
`BACKUP_PASSPHRASE` وvolume النسخ، والتطبيق الشغال ما بيحملش سر النسخ
أصلًا. `--entrypoint node` بيبدّل حلقة النسخ اليومي بأمر الاسترجاع:
- تحقق بس (ما بيكتبش حاجة):
  `docker compose --profile backup run --rm --no-deps --entrypoint node backup scripts/restore.mjs /backups/<file>.db.gz.enc --verify-only`
  (لنسخة Postgres الاسم بينتهي `.pgdump.gz.enc` ونفس الأمر.)
- Postgres: الهدف صريح ومختلف قصدًا عن DATABASE_URL، وبيتبعت وقتها بس:
  `docker compose --profile backup run --rm --no-deps -e RESTORE_DATABASE_URL=postgresql://… --entrypoint node backup scripts/restore.mjs /backups/<file>.pgdump.gz.enc --confirm-restore`
- SQLite (بملف الـcompose بتاع SQLite): وقّف التطبيق الأول وخد نسخة من
  الحالي (الاسترجاع نفسه بيرفض لو القاعدة شغالة/مقفولة — WAL موجود أو
  كتابة جارية — حتى مع `--force`)، وبعدين
  `docker compose -f docker-compose.sqlite.yml --profile backup run --rm --no-deps --entrypoint node backup scripts/restore.mjs /backups/<file>.db.gz.enc --to /data/almaleka.db --force`
  (من غير `--force` بيرفض يكتب فوق موجود.)

## بايلوت SQLite (خادم/فرع واحد)
نفس `.env` (من غير POSTGRES_PASSWORD) فيها `ALMALEKA_PIN_PEPPER` و
`BACKUP_PASSPHRASE`، وبعدين
`docker compose -f docker-compose.sqlite.yml up -d --build` وبعده نفس
bootstrap والنسخ (`--profile backup`). migrations بس — مفيش db push في
الإنتاج. البيانات على volume `almaleka-data` والنسخ على `almaleka-backups`.

## ممنوعات
- لا `ALMALEKA_DEMO_MODE` ولا بذرة ديمو في أي إنتاج (start-prod بيمسحها).
- لا كلمات سر افتراضية: من غير POSTGRES_PASSWORD أو ALMALEKA_PIN_PEPPER أو BACKUP_PASSPHRASE الـcompose بيقع بصوت عالي.
