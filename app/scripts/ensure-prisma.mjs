// توليد Prisma clients (SQLite + Postgres) — لازم قبل أي seed/dev على
// نسخة نضيفة، لأن src/generated/ مش موجودة في الريبو (gitignored).
// بيشتغل على ويندوز ولينكس وماك: Prisma CLI بـNode نفسه، من غير npx.
//   node scripts/ensure-prisma.mjs             → توليد دايمًا
//   node scripts/ensure-prisma.mjs --if-schema → تخطي لو المخطط مش موجود
//   node scripts/ensure-prisma.mjs --if-missing → توليد لو ناقص أو أقدم من المخطط
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const newer = (a, b) => existsSync(a) && existsSync(b) && statSync(a).mtimeMs > statSync(b).mtimeMs;

export function ensurePrismaClients({ ifSchema = false, ifMissing = false } = {}) {
  const schema = path.join(appDir, "prisma", "schema.prisma");
  if (ifSchema && !existsSync(schema)) return;
  const clients = [
    path.join(appDir, "src", "generated", "prisma", "client.ts"),
    path.join(appDir, "src", "generated", "prisma-pg", "client.ts"),
  ];
  const schemas = [schema, path.join(appDir, "prisma", "schema.postgres.prisma"),
    path.join(appDir, "prisma.config.ts"), path.join(appDir, "prisma.config.postgres.ts")];
  if (ifMissing && clients.every((c) => existsSync(c)) &&
      !schemas.some((s) => clients.some((c) => newer(s, c)))) return;
  const require = createRequire(import.meta.url);
  const prismaBin = require.resolve("prisma/build/index.js");
  for (const args of [["generate"], ["generate", "--config", "prisma.config.postgres.ts"]]) {
    const result = spawnSync(process.execPath, [prismaBin, ...args], { cwd: appDir, stdio: "inherit" });
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensurePrismaClients({
    ifSchema: process.argv.includes("--if-schema"),
    ifMissing: process.argv.includes("--if-missing"),
  });
}
