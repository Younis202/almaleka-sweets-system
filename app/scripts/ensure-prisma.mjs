// توليد Prisma clients (SQLite + Postgres) — لازم قبل أي seed/dev على
// نسخة نضيفة، لأن src/generated/ مش موجودة في الريبو (gitignored).
// بيشتغل على ويندوز ولينكس وماك بنفس الطريقة: بيشغّل Prisma CLI
// بـNode نفسه، من غير npx ولا صيغ شيل مختلفة.
//
//   node scripts/ensure-prisma.mjs             → توليد دايمًا
//   node scripts/ensure-prisma.mjs --if-schema → تخطي لو المخطط مش موجود
//                                                (مرحلة Docker الأولى بتنسخ
//                                                package.json بس قبل الكود)
//   node scripts/ensure-prisma.mjs --if-missing → توليد لو العميل ناقص بس
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export function ensurePrismaClients({ ifSchema = false, ifMissing = false } = {}) {
  const schema = path.join(appDir, "prisma", "schema.prisma");
  if (ifSchema && !existsSync(schema)) return;
  if (
    ifMissing &&
    existsSync(path.join(appDir, "src", "generated", "prisma", "client.ts")) &&
    existsSync(path.join(appDir, "src", "generated", "prisma-pg", "client.ts"))
  ) {
    return;
  }
  const require = createRequire(import.meta.url);
  const prismaBin = require.resolve("prisma/build/index.js");
  for (const args of [
    ["generate"],
    ["generate", "--config", "prisma.config.postgres.ts"],
  ]) {
    const result = spawnSync(process.execPath, [prismaBin, ...args], {
      cwd: appDir,
      stdio: "inherit",
    });
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensurePrismaClients({
    ifSchema: process.argv.includes("--if-schema"),
    ifMissing: process.argv.includes("--if-missing"),
  });
}
