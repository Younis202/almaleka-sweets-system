import { defineConfig } from "prisma/config";
// إنتاج Postgres المركزي. مفيش بيانات دخول افتراضية: من غير DATABASE_URL
// الـmigrate بيقع بصوت عالي بدل ما يكلّم قاعدة محلية بكلمة سر معروفة.
// (generate بس بيعدّي بالرابط الوهمي ده لأنه مش بيتصل.)
export default defineConfig({
  schema: "prisma/schema.postgres.prisma",
  migrations: { path: "prisma/migrations-postgres" },
  datasource: { url: process.env.DATABASE_URL ?? "postgresql://invalid.invalid:5432/almaleka" },
});
