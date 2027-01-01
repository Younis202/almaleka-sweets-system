// وضع العرض التجريبي بأمر واحد على ويندوز/لينكس/ماك:
//   npm run dev:demo   →   http://localhost:3123
// أمان الفصل: قاعدة الديمو مثبّتة هنا (prisma/dev.db) وبتتجاهل أي
// DATABASE_URL جاي من بره — الديمو عمره ما يلمس قاعدة حقيقية/Postgres،
// ولو dev.db عليها بيانات حقيقية (demoData=0) أو زرع ناقص بيرفض يشتغل.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensurePrismaClients } from "./ensure-prisma.mjs";
import { ensureIcons } from "./ensure-icons.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const demoDb = path.join(appDir, "prisma", "dev.db");
const env = { ...process.env, ALMALEKA_DEMO_MODE: "1", DATABASE_URL: "file:./prisma/dev.db" };
delete env.ALMALEKA_ALLOW_DEMO_PROD;
const port = process.env.PORT ?? "3123";
if (!/^\d+$/.test(port) || +port < 1 || +port > 65535) { console.error("PORT غلط"); process.exit(1); }

ensurePrismaClients({ ifMissing: true }); // regenerates when schema is newer
ensureIcons(); // PWA icons (PNGs travel as base64, see ensure-icons.mjs)

// حالة القاعدة: فاضية → ازرع؛ ديمو كامل → شغّل؛ غير كده ارفض.
// الفحص قبل db push مش بعده: push بيعدّل مخطط الملف، فلو dev.db دي قاعدة
// حقيقية بالغلط لازم نرفض قبل ما نلمسها، مش نعدّلها وبعدين نرفض.
const Database = (await import("better-sqlite3")).default;
function readDemoState() {
  if (!existsSync(demoDb)) return { users: 0, demoFlag: null, inProgress: null };
  let db;
  try {
    db = new Database(demoDb, { readonly: true, fileMustExist: true });
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
    const get = (k) => tables.has("Setting")
      ? db.prepare('SELECT value FROM "Setting" WHERE key=?').get(k)?.value ?? null : null;
    return {
      users: tables.has("User") ? db.prepare('SELECT COUNT(*) n FROM "User"').get().n : 0,
      demoFlag: get("demoData"), inProgress: get("seedInProgress"),
    };
  } catch (e) {
    console.error(`prisma/dev.db مش قابلة للقراءة كقاعدة SQLite (${e instanceof Error ? e.message : e}) — رفض قبل أي تعديل. انقلها لو مش ديمو.`);
    process.exit(1);
  } finally { db?.close(); }
}
function refuseIfNotDemo({ users, demoFlag, inProgress }) {
  if (inProgress) { console.error("زرع الديمو وقع في النص قبل كده — أعد الزرع: npm run db:seed -- --force --confirm-force=dev.db"); process.exit(1); }
  if (demoFlag === "0" || (users > 0 && demoFlag !== "1")) {
    console.error("prisma/dev.db عليها بيانات مش موسومة ديمو — رفض تشغيل وضع الديمو عليها قبل أي تعديل. انقلها أو شغّل الإنتاج بـbootstrap.");
    process.exit(1);
  }
}
refuseIfNotDemo(readDemoState()); // قبل push: ما نلمسش قاعدة حقيقية أصلًا

const prismaBin = path.join(appDir, "node_modules", "prisma", "build", "index.js");
// --accept-data-loss هنا بس: القاعدة اتتحقق فوق إنها ديمو موسومة
// (أو فاضية)، وترقية مخطط الديمو (unique على عمود جديد مثلًا) كانت
// بتوقع التشغيل بتحذير Prisma رغم إن مفيش بيانات حقيقية تتمسح.
// قاعدة حقيقية بتترفض قبل السطر ده أصلًا.
const push = spawnSync(process.execPath,
  [prismaBin, "db", "push", "--accept-data-loss"], { cwd: appDir, env, stdio: "inherit" });
if (push.status !== 0) { console.error("db push على قاعدة الديمو وقع — مش هنشغّل على مخطط ناقص"); process.exit(push.status ?? 1); }

const { users } = (() => { const st = readDemoState(); refuseIfNotDemo(st); return st; })();
if (users === 0) {
  console.log("قاعدة الديمو فاضية — بزرع بيانات العرض الأول…");
  const tsxBin = path.join(appDir, "node_modules", "tsx", "dist", "cli.mjs");
  const seed = spawnSync(process.execPath, [tsxBin, "prisma/seed.ts"], { cwd: appDir, env, stdio: "inherit" });
  if (seed.status !== 0) { console.error("زرع الديمو وقع"); process.exit(seed.status ?? 1); }
}
const require = createRequire(import.meta.url);
const nextBin = require.resolve("next/dist/bin/next");
const child = spawn(process.execPath, [nextBin, "dev", "-H", "127.0.0.1", "-p", port],
  { cwd: appDir, stdio: "inherit", env });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code, signal) => signal ? process.kill(process.pid, signal) : process.exit(code ?? 0));
