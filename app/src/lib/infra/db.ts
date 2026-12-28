import path from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/generated/prisma/client";

// تطوير/عرض: ملف SQLite واحد. الإنتاج: Postgres مركزي (نفس المخطط،
// تغيير provider + adapter) لأن ٣ فروع + مصنع ما ينفعش كل واحد بملف لوحده —
// الكاشير بيشتغل أوفلاين وبيزامن، مش بيملك قاعدة منفصلة. research/06.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient; prismaReady?: Promise<void> };

export function databasePath(): string {
  const env = process.env.DATABASE_URL;
  if (env) {
    const raw = env.startsWith("file:") ? env.slice("file:".length) : env;
    return path.isAbsolute(raw) ? raw : path.join(/*turbopackIgnore: true*/ process.cwd(), raw.replace(/^\.\//, ""));
  }
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "prisma", "dev.db");
}

export function makeClient(url?: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaBetterSqlite3({ url: url ?? "file:" + databasePath(), timeout: 5000 }),
  });
}

export const db: PrismaClient = globalForPrisma.prisma ?? makeClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;

export function dbReady(): Promise<void> {
  globalForPrisma.prismaReady ??= (async () => {
    await db.$queryRawUnsafe("PRAGMA journal_mode=WAL");
    await db.$executeRawUnsafe("PRAGMA synchronous=FULL");
    await db.$executeRawUnsafe("PRAGMA foreign_keys=ON");
    await db.$executeRawUnsafe("PRAGMA busy_timeout=5000");
  })();
  return globalForPrisma.prismaReady;
}
