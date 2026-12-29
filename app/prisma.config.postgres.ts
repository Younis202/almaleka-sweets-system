import { defineConfig } from "prisma/config";
// إنتاج Postgres المركزي: DATABASE_URL=postgresql://… npx prisma migrate deploy --config prisma.config.postgres.ts
export default defineConfig({
  schema: "prisma/schema.postgres.prisma",
  migrations: { path: "prisma/migrations-postgres" },
  datasource: { url: process.env.DATABASE_URL ?? "postgresql://almaleka:almaleka@localhost:5432/almaleka" },
});
