#!/usr/bin/env node
// Restore a verified encrypted backup. Never guesses the target:
//   node scripts/restore.mjs <file.enc> --verify-only
//   node scripts/restore.mjs <file.enc> --to /data/almaleka.db [--force]
//   RESTORE_DATABASE_URL=postgres://… node scripts/restore.mjs <file.enc> --confirm-restore
// Plaintext lives only in a 0600 temp file and is deleted on every path.
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, mkdtempSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createGunzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { decryptFile, isPostgresUrl, parseRestoreArgs, pgConnection, requirePassphrase, RESTORE_USAGE } from "./backup-lib.mjs";

// Flags first, passphrase second: a malformed command line fails as usage
// (exit 2) before any secret is read or any byte is decrypted.
let parsed;
try { parsed = parseRestoreArgs(process.argv.slice(2)); }
catch (e) { console.error(e instanceof Error ? e.message : e); process.exit(2); }
const { file, isPg, verifyOnly, force, to } = parsed;
if (!existsSync(file)) { console.error(`${RESTORE_USAGE}\nملف النسخة مش موجود: ${file}`); process.exit(2); }
let pass;
try { pass = requirePassphrase(); }
catch (e) { console.error("restore FAILED:", e instanceof Error ? e.message : e); process.exit(1); }
const work = mkdtempSync(path.join(tmpdir(), "almaleka-restore-"));
const gz = path.join(work, "backup.gz"), plain = path.join(work, "backup.plain");
let staged = null;
const cleanup = () => {
  rmSync(work, { recursive: true, force: true });
  // ملف الـstaging ما يفضلش جنب الهدف لو الاسترجاع وقع في النص
  if (staged) for (const suffix of ["", "-wal", "-shm", "-journal"])
    rmSync(`${staged}${suffix}`, { force: true });
};
process.on("SIGINT", () => { cleanup(); process.exit(130); });
process.on("SIGTERM", () => { cleanup(); process.exit(143); });

function run(cmd, args, extraEnv) {
  return new Promise((resolve, reject) => {
    // Password (if any) arrives via extraEnv.PGPASSWORD — never in argv.
    const env = { ...process.env, ...extraEnv };
    if (!extraEnv?.PGPASSWORD) delete env.PGPASSWORD;
    const c = spawn(cmd, args, { stdio: "inherit", env });
    c.on("error", reject);
    c.on("close", (code) => code === 0 ? resolve() : reject(new Error(`${cmd} خرج بكود ${code}`)));
  });
}
async function verifySqlite(p) {
  const Database = (await import("better-sqlite3")).default;
  const db = new Database(p, { readonly: true, fileMustExist: true });
  try {
    const integrity = db.pragma("integrity_check", { simple: true });
    const fk = db.pragma("foreign_key_check");
    const tables = db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table'").get().n;
    if (integrity !== "ok" || fk.length || tables === 0)
      throw new Error(`فحص الاسترجاع وقع: integrity=${integrity} fk=${fk.length} tables=${tables}`);
    return tables;
  } finally { db.close(); }
}

/** الهدف مقفول/شغال؟ WAL/SHM موجودين = اتصال مفتوح، وBEGIN EXCLUSIVE
 *  بيقع لو في كتابة شغالة. الاسترجاع فوق تطبيق شغال بيبدّل ملف من تحت
 *  اتصاله — مرفوض حتى مع --force، وقّف التطبيق الأول. */
async function assertSqliteTargetUnlocked(to) {
  if (!existsSync(to)) return;
  for (const suffix of ["-wal", "-shm"]) {
    if (existsSync(`${to}${suffix}`))
      throw new Error(`${to} شغالة دلوقتي (${suffix} موجود) — وقّف التطبيق الأول وبعدين استرجع`);
  }
  const Database = (await import("better-sqlite3")).default;
  let db;
  try {
    db = new Database(to, { timeout: 0 });
    db.exec("BEGIN EXCLUSIVE");
    db.exec("ROLLBACK");
  } catch (e) {
    if (/busy|locked/i.test(String(e?.message ?? e)))
      throw new Error(`${to} مقفولة بكتابة شغالة — وقّف التطبيق الأول وبعدين استرجع`);
    throw e;
  } finally { try { db?.close(); } catch {} }
  // الفحص نفسه ممكن يسيب wal/shm لو القاعدة WAL — دول بتوعنا، نمسحهم
  // بس لو فاضيين/صغيرين؟ لا: وجودهم بعد قفل نضيف معناه checkpoint خلص،
  // فبنعيد الفحص: لو ظهروا من فحصنا بس ما نرفضش الاسترجاع بسببه.
}

try {
  await decryptFile(path.resolve(file), gz, pass); // GCM tag verified here
  await pipeline(createReadStream(gz), createGunzip(),
    createWriteStream(plain, { mode: 0o600, flags: "wx" }));
  if (statSync(plain).size === 0) throw new Error("النسخة فاضية بعد الفك");
  if (verifyOnly) {
    if (isPg) await run("pg_restore", ["--list", plain]);
    else console.log(`sqlite ok: ${await verifySqlite(plain)} tables`);
    console.log("backup verified (decrypt + integrity) — ما اتكتبش حاجة");
  } else if (isPg) {
    const target = process.env.RESTORE_DATABASE_URL;
    if (!isPostgresUrl(target))
      throw new Error("استرجاع Postgres محتاج RESTORE_DATABASE_URL صريح + --confirm-restore (مش DATABASE_URL بالغلط)");
    const conn = pgConnection(target); // password -> PGPASSWORD env, not argv
    await run("pg_restore", ["--list", plain]);
    await run("pg_restore", ["--clean", "--if-exists", "--single-transaction", "--no-owner", "--no-privileges", ...conn.args, plain], conn.env);
    console.log("postgres restore ok");
  } else {
    if (existsSync(to) && statSync(to).isDirectory())
      throw new Error(`--to بيشاور على مجلد مش ملف: ${to}`);
    const parent = path.dirname(path.resolve(to));
    if (!existsSync(parent)) throw new Error(`مجلد الهدف مش موجود: ${parent}`);
    if (existsSync(to) && !force)
      throw new Error(`${to} موجود أصلًا — وقّف التطبيق وخد نسخة منه، وبعدين --force لو متأكد`);
    await assertSqliteTargetUnlocked(to);
    console.log(`sqlite ok: ${await verifySqlite(plain)} tables`);
    staged = `${to}.restore-${process.pid}-${Date.now()}`;
    await pipeline(createReadStream(plain), createWriteStream(staged, { mode: 0o600, flags: "wx" }));
    await verifySqlite(staged);
    // إعادة فحص القفل قبل التبديل بلحظة: تطبيق اشتغل أثناء التجهيز يوقفنا
    await assertSqliteTargetUnlocked(to);
    renameSync(staged, to);
    const doneStaged = staged; staged = null;
    for (const suffix of ["-wal", "-shm", "-journal"]) rmSync(`${doneStaged}${suffix}`, { force: true });
    for (const suffix of ["-wal", "-shm", "-journal"]) rmSync(`${to}${suffix}`, { force: true });
    console.log(`sqlite restore ok -> ${to} (شغّل التطبيق واتأكد من الدخول قبل ما تعتمدها)`);
  }
} catch (e) {
  console.error("restore FAILED:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally { cleanup(); }
