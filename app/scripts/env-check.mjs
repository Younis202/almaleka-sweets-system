// Fail-fast environment validation, shared by start-prod/bootstrap/backup.
// The app layer (src/lib/infra/db.ts) defaults quietly; production must not.
import path from "node:path";
import { fileURLToPath } from "node:url";
export function checkEnv(env = process.env, { production = env.NODE_ENV === "production" } = {}) {
  const errors = [];
  const url = env.DATABASE_URL ?? "";
  if (production && !url) errors.push("DATABASE_URL ناقص في الإنتاج — مفيش قاعدة افتراضية");
  if (url && !/^(file:|postgres(ql)?:\/\/)/.test(url))
    errors.push("DATABASE_URL لازم يبدأ file: أو postgres:// أو postgresql://");
  if (/^postgres(ql)?:\/\//.test(url)) {
    try {
      const u = new URL(url);
      if (!u.hostname || !u.pathname || u.pathname === "/") errors.push("DATABASE_URL بتاع Postgres ناقص host/اسم قاعدة");
      if (!u.password) errors.push("DATABASE_URL بتاع Postgres من غير كلمة سر");
    } catch { errors.push("DATABASE_URL بتاع Postgres مش URL صالح (كلمة سر فيها رموز؟ لازم URL-encode — أو استعمل POSTGRES_* وstart-prod بيبنّيها)"); }
  }
  if (env.PG_POOL_MAX !== undefined) {
    const n = Number(env.PG_POOL_MAX);
    if (!Number.isInteger(n) || n < 1 || n > 50) errors.push("PG_POOL_MAX لازم عدد صحيح ١–٥٠");
  }
  if (production && env.ALMALEKA_DEMO_MODE === "1" && env.ALMALEKA_ALLOW_DEMO_PROD !== "1")
    errors.push("ALMALEKA_DEMO_MODE ممنوع في الإنتاج");
  if (production && env.ALMALEKA_ALLOW_DEMO_SEED === "1")
    errors.push("ALMALEKA_ALLOW_DEMO_SEED ممنوع في الإنتاج — بذرة العرض ما تدخلش قاعدة حقيقية");
  if (env.PORT !== undefined && (!/^\d+$/.test(env.PORT) || +env.PORT < 1 || +env.PORT > 65535))
    errors.push("PORT لازم رقم ١–٦٥٥٣٥");
  if (production && (env.ALMALEKA_PIN_PEPPER ?? "").length < 16)
    console.warn("تحذير: ALMALEKA_PIN_PEPPER مش مضبوط (١٦+ حرف) — بصمات الأرقام على قيمة افتراضية معروفة. اضبطه مرة واحدة وثبّته؛ تغييره بعدين بيبطل مطابقة البصمات القديمة.");
  if (errors.length) throw new Error(errors.join("\n"));
  return true;
}
/**
 * True only when this file is the process entry point. Comparing resolved
 * filesystem paths (not URL suffixes) is what makes it work on Windows,
 * where argv[1] uses backslashes: the old split("/") guard never matched
 * there, so `npm run env:check` silently checked nothing and exited 0.
 */
export function isMainModule(argv1 = process.argv[1], metaUrl = import.meta.url) {
  return !!argv1 && path.resolve(argv1) === fileURLToPath(metaUrl);
}
if (isMainModule())
  try { checkEnv(); console.log("env ok"); } catch (e) { console.error(e.message); process.exit(1); }
