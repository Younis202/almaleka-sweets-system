import path from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaClient as PrismaClientPg } from "@/generated/prisma-pg/client";

/** طبقة قاعدة البيانات:
 *  - DATABASE_URL=postgres(ql)://… → Postgres مركزي (إنتاج متعدد الفروع).
 *  - غير كده → SQLite ملف واحد (تطوير/عرض/بايلوت فرع واحد).
 *  نفس الموديلات في الحالتين (prisma/schema.postgres.prisma توأم schema.prisma). */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient; prismaReady?: Promise<void> };

export const isPostgresUrl = (url?: string | null) =>
  !!url && (url.startsWith("postgres://") || url.startsWith("postgresql://"));
export const isPostgres = () => isPostgresUrl(process.env.DATABASE_URL);

export function databasePath(): string {
  const env = process.env.DATABASE_URL;
  if (env && !isPostgresUrl(env)) {
    const raw = env.startsWith("file:") ? env.slice("file:".length) : env;
    return path.isAbsolute(raw) ? raw : path.join(/*turbopackIgnore: true*/ process.cwd(), raw.replace(/^\.\//, ""));
  }
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "prisma", "dev.db");
}

export function makeClient(url?: string): PrismaClient {
  const target = url ?? process.env.DATABASE_URL;
  if (isPostgresUrl(target)) {
    // عميل مولّد من مخطط Postgres (نفس الموديلات) — النوع واحد للخدمات.
    return new PrismaClientPg({
      adapter: new PrismaPg({
        connectionString: target,
        max: Number(process.env.PG_POOL_MAX ?? 10),
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 30_000,
      }),
    }) as unknown as PrismaClient;
  }
  return new PrismaClient({
    adapter: new PrismaBetterSqlite3({ url: target ?? "file:" + databasePath(), timeout: 5000 }),
  });
}

export const db: PrismaClient = globalForPrisma.prisma ?? makeClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;

export function dbReady(): Promise<void> {
  globalForPrisma.prismaReady ??= (async () => {
    if (isPostgres()) { await db.$queryRawUnsafe("SELECT 1"); return; }
    await db.$queryRawUnsafe("PRAGMA journal_mode=WAL");
    await db.$executeRawUnsafe("PRAGMA synchronous=FULL");
    await db.$executeRawUnsafe("PRAGMA foreign_keys=ON");
    await db.$executeRawUnsafe("PRAGMA busy_timeout=5000");
  })();
  return globalForPrisma.prismaReady;
}
