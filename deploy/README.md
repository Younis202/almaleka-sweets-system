# نشر الملكة المركزي — Postgres
- `docker compose up -d --build` من مجلد deploy، و`.env` فيه `POSTGRES_PASSWORD` قوية (بره git).
- التطبيق بيطبق migrations Postgres (`prisma/migrations-postgres`) قبل ما يشتغل. Postgres مش معروض للإنترنت؛ التطبيق على 127.0.0.1:3000 وحط Caddy/Nginx HTTPS قدامه.
- أول مالك مرة واحدة بس، من جوه حاوية التطبيق:
  `BOOTSTRAP_OWNER_NAME="…" BOOTSTRAP_OWNER_CODE=owner BOOTSTRAP_OWNER_PIN=… BOOTSTRAP_BRANCHES="ميدان المطافي,سيراميك الجارحي,مسجد الشيخ عبد العليم" npm run db:bootstrap`
  الرقم مؤقت وبيتغير أول دخول. بذرة العرض ممنوعة في الإنتاج.
- نسخ مشفر: `BACKUP_PASSPHRASE=… DATABASE_URL=postgresql://… sh scripts/backup.sh` (pg_dump + gzip + AES) يوميًا، نسخة بره السيرفر، واختبار استرجاع شهري فعلي.
- بايلوت فرع واحد من غير Postgres: `docker-compose.sqlite.yml` (SQLite على volume).
- لا `ALMALEKA_DEMO_MODE` في الإنتاج.
