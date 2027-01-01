import path from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaClient as PrismaClientPg } from "@/generated/prisma-pg/client";
import { normalizeName } from "@/lib/domain/core";

/** طبقة قاعدة البيانات:
 *  - DATABASE_URL=postgres(ql)://… → Postgres (إنتاج).
 *  - DATABASE_URL=file:… → SQLite ملف واحد (بايلوت فرع واحد).
 *  - من غير DATABASE_URL: تطوير/عرض بس على prisma/dev.db — في الإنتاج
 *    خطأ صريح بدل ما يشتغل على قاعدة عرض بالغلط.
 *  نفس الموديلات في الحالتين (prisma/schema.postgres.prisma توأم schema.prisma). */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient; prismaReady?: Promise<void> };

export const isPostgresUrl = (url?: string | null) =>
  !!url && (url.startsWith("postgres://") || url.startsWith("postgresql://"));
export const isPostgres = () => isPostgresUrl(process.env.DATABASE_URL);

/** تحقق بيئة وقت التشغيل — نفس قواعد scripts/env-check.mjs، بس جوه
 *  التطبيق نفسه عشان أي تشغيل من غير start-prod ما يعدّيش غلط. */
const KNOWN_WEAK_PEPPERS = new Set([
  "almaleka-local-pepper-set-env-in-prod", "changeme", "change-me",
  "secret", "pepper", "password", "almaleka", "default-pepper",
]);
/** Pepper ضعيف/افتراضي معروف: أقصر من ١٦، أو قيمة شائعة، أو حرف مكرر. */
export function pinPepperWeak(pepper: string | undefined | null): boolean {
  const v = pepper ?? "";
  return v.length < 16 || KNOWN_WEAK_PEPPERS.has(v.toLowerCase())
    || /^(.)\1+$/.test(v);
}
/** إنتاج (مش بناء، ومش demo محلي) بـpepper ضعيف = فشل إقلاع صريح —
 *  التحذير القديم كان بيعدي وبصمات PIN على قيمة معروفة من الكود. */
export function assertPinPepper(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== "production") return;
  if (env.NEXT_PHASE === "phase-production-build") return;
  if (env.ALMALEKA_DEMO_MODE === "1") return; // demo محلي ببيانات عرض
  if (pinPepperWeak(env.ALMALEKA_PIN_PEPPER))
    throw new Error("ALMALEKA_PIN_PEPPER ناقص أو ضعيف في الإنتاج — اضبط سرًا ثابتًا ١٦+ حرف قبل التشغيل (تغييره بعدين بيبطل مطابقة بصمات الأرقام القديمة)");
}

export function validateDbEnv(env: NodeJS.ProcessEnv = process.env): void {
  const url = env.DATABASE_URL ?? "";
  // وقت البناء بس مفيش قاعدة — الفشل الصريح عند التشغيل الفعلي
  if (env.NODE_ENV === "production" && env.NEXT_PHASE !== "phase-production-build" && !url)
    throw new Error("DATABASE_URL ناقص في الإنتاج — مفيش قاعدة افتراضية");
  if (url && !/^(file:|postgres(ql)?:\/\/)/.test(url))
    throw new Error("DATABASE_URL لازم يبدأ file: أو postgres://");
  assertPinPepper(env);
  if (env.PG_POOL_MAX !== undefined) {
    const n = Number(env.PG_POOL_MAX);
    if (!Number.isInteger(n) || n < 1 || n > 50)
      throw new Error("PG_POOL_MAX لازم عدد صحيح ١–٥٠");
  }
}
export function pgPoolMax(env: NodeJS.ProcessEnv = process.env): number {
  validateDbEnv(env);
  return env.PG_POOL_MAX === undefined ? 10 : Number(env.PG_POOL_MAX);
}

export function databasePath(): string {
  const env = process.env.DATABASE_URL;
  if (env && !isPostgresUrl(env)) {
    const raw = env.startsWith("file:") ? env.slice("file:".length) : env;
    return path.isAbsolute(raw) ? raw : path.join(/*turbopackIgnore: true*/ process.cwd(), raw.replace(/^\.\//, ""));
  }
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "prisma", "dev.db");
}

/** كل اتصال SQLite جديد ياخد الـpragmas قبل أول استعلام — مش بس
 *  العميل العام. foreign_keys إعداد لكل اتصال في SQLite، ولو اتصال
 *  واحد فاته تبقى القيود ورق. */
class PragmaSqliteAdapter extends PrismaBetterSqlite3 {
  override async connect() {
    const adapter = await super.connect();
    await adapter.executeScript(
      "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;" +
      " PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    return adapter;
  }
}

export function makeClient(url?: string): PrismaClient {
  validateDbEnv();
  const target = url ?? process.env.DATABASE_URL;
  if (isPostgresUrl(target)) {
    // عميل مولّد من مخطط Postgres (نفس الموديلات) — النوع واحد للخدمات.
    return new PrismaClientPg({
      adapter: new PrismaPg({
        connectionString: target,
        max: pgPoolMax(),
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 30_000,
      }),
    }) as unknown as PrismaClient;
  }
  return new PrismaClient({
    adapter: new PragmaSqliteAdapter({ url: target ?? "file:" + databasePath(), timeout: 5000 }),
  });
}

export const db: PrismaClient = globalForPrisma.prisma ?? makeClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;

/** تعبئة normalizedName للصفوف القديمة (قبل عمود التطبيع) بقاعدة
 *  normalizeName نفسها بتاعة JS — تعبيرات SQL ما بتعرفش NFKC كاملة.
 *  تعارض فريد (اسمان بيطبعوا لنفس القيمة) بيخلي الصف فاضي وبيتلوج،
 *  ما بيكسرش التشغيل ولا بيكتب فوق قيمة موجودة. */
export async function backfillNormalizedNames(client: PrismaClient): Promise<number> {
  let filled = 0;
  const models = ["branch", "user", "product", "ingredient", "supplier"] as const;
  for (const model of models) {
    const delegate = client[model] as unknown as {
      findMany: (a: unknown) => Promise<{ id: string; name: string }[]>;
      update: (a: unknown) => Promise<unknown>;
    };
    const rows = await delegate.findMany({
      where: { normalizedName: null }, select: { id: true, name: true } });
    for (const row of rows) {
      try {
        await delegate.update({ where: { id: row.id },
          data: { normalizedName: normalizeName(row.name) } });
        filled++;
      } catch {
        console.warn(`[almaleka] normalizedName backfill: تعارض اسم في ${model} (${row.id}) — اتساب فاضي للمراجعة`);
      }
    }
  }
  return filled;
}

export function dbReady(): Promise<void> {
  globalForPrisma.prismaReady ??= (async () => {
    validateDbEnv();
    if (isPostgres()) await db.$queryRawUnsafe("SELECT 1");
    else {
      await db.$queryRawUnsafe("PRAGMA journal_mode=WAL");
      await db.$executeRawUnsafe("PRAGMA synchronous=FULL");
      await db.$executeRawUnsafe("PRAGMA foreign_keys=ON");
      await db.$executeRawUnsafe("PRAGMA busy_timeout=5000");
    }
    // بيانات عرض على قاعدة إنتاج = قفل، مهما كان طريق التشغيل.
    if (process.env.NODE_ENV === "production"
        && process.env.ALMALEKA_ALLOW_DEMO_PROD !== "1") {
      const demo = await db.setting.findUnique({ where: { key: "demoData" } })
        .catch(() => null);
      if (demo?.value === "1")
        throw new Error("قاعدة البيانات دي عليها بيانات عرض — ممنوع تشغيلها في الإنتاج");
    }
    await backfillNormalizedNames(db).catch((e) =>
      console.warn("[almaleka] normalizedName backfill ما كملش:", e instanceof Error ? e.message : e));
  })();
  return globalForPrisma.prismaReady;
}
