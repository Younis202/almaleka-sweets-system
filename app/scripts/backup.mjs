#!/usr/bin/env node
// Encrypted, verified backup. Fails loud on ANY stage (no silent-empty):
// snapshot -> gzip -> AES-256-GCM encrypt -> decrypt-verify -> atomic rename.
// Env: BACKUP_PASSPHRASE (>=16, required), DATABASE_URL (required),
//      BACKUP_DIR (default ./backups — mount a volume here in deploy),
//      BACKUP_RETENTION_DAYS (default 30, 0 = keep all),
//      BACKUP_ATTEMPTS (default 3, transient failures only).
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, openSync, readSync, closeSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { createGzip, createGunzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { decryptFile, encryptFile, isPostgresUrl, pgConnection, requirePassphrase, sqlitePathFromUrl } from "./backup-lib.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let pass;
try { pass = requirePassphrase(); }
catch (e) { console.error("backup FAILED:", e instanceof Error ? e.message : e); process.exit(1); }
if (!process.env.DATABASE_URL && process.env.POSTGRES_PASSWORD) {
  const u = encodeURIComponent;
  process.env.DATABASE_URL = `postgresql://${u(process.env.POSTGRES_USER ?? "almaleka")}:${u(process.env.POSTGRES_PASSWORD)}@${process.env.POSTGRES_HOST ?? "db"}:${process.env.POSTGRES_PORT ?? "5432"}/${u(process.env.POSTGRES_DB ?? "almaleka")}`;
}
const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL ناقص — النسخ ما بيخمنش قاعدة"); process.exit(1); }

const dir = path.resolve(process.env.BACKUP_DIR ?? path.join(appDir, "backups"));
mkdirSync(dir, { recursive: true, mode: 0o700 });
const retention = Number(process.env.BACKUP_RETENTION_DAYS ?? 30);
if (!Number.isInteger(retention) || retention < 0) {
  console.error("backup FAILED: BACKUP_RETENTION_DAYS لازم عدد صحيح صفر أو أكتر");
  process.exit(1);
}
const attempts = Number(process.env.BACKUP_ATTEMPTS ?? 3);
if (!Number.isInteger(attempts) || attempts < 1 || attempts > 5) {
  console.error("backup FAILED: BACKUP_ATTEMPTS لازم عدد صحيح من ١ لـ٥");
  process.exit(1);
}

// بقايا محاولات ماتت (kill/قطع كهربا): بس نمط tmp بتاعنا وبس القديم
// (>٦ ساعات) — tmp طازة ممكن يكون نسخ شغال دلوقتي ما يتلمسش.
const OWN_TMP = /^\.tmp-(\d+-[0-9a-f]{8}\.plain(\.gz|\.verify(\.out)?)?(-wal|-shm|-journal)?|almaleka-\d{8}-\d{6}-[0-9a-f]{6}\.(db|pgdump)\.gz\.enc)$/;
function cleanStaleTmp() {
  const cutoff = Date.now() - 6 * 3600_000;
  for (const f of readdirSync(dir)) {
    if (!OWN_TMP.test(f)) continue;
    try {
      const st = lstatSync(path.join(dir, f));
      if (st.isFile() && st.mtimeMs < cutoff) rmSync(path.join(dir, f), { force: true });
    } catch { /* اختفى لوحده */ }
  }
}
// الاحتفاظ: بس نسخنا بالاسم الدقيق وعلامة ALM1 جوه الملف — ملف مستخدم
// اسمه شبهنا أو symlink ما يتمسحش أبدًا، والنسخة الجديدة ما تتمسحش.
const OWN_BACKUP = /^almaleka-\d{8}-\d{6}-[0-9a-f]{6}\.(db|pgdump)\.gz\.enc$/;
function hasAlm1Marker(file) {
  let fd;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.alloc(4);
    return readSync(fd, buf, 0, 4, 0) === 4 && buf.toString("ascii") === "ALM1";
  } catch { return false; } finally { if (fd !== undefined) closeSync(fd); }
}
function applyRetention(keepName) {
  if (retention === 0) return;
  const cutoff = Date.now() - retention * 86400_000;
  for (const f of readdirSync(dir)) {
    if (f === keepName || !OWN_BACKUP.test(f)) continue;
    const full = path.join(dir, f);
    try {
      const st = lstatSync(full);
      if (st.isFile() && !st.isSymbolicLink() && st.mtimeMs < cutoff && hasAlm1Marker(full))
        rmSync(full, { force: true });
    } catch { /* اختفى لوحده */ }
  }
}

let activeCleanup = () => {};
process.on("SIGINT", () => { activeCleanup(); process.exit(130); });
process.on("SIGTERM", () => { activeCleanup(); process.exit(143); });



function run(cmd, args, stdoutTo, extraEnv) {
  return new Promise((resolve, reject) => {
    // Password (if any) arrives via extraEnv.PGPASSWORD — never in argv.
    const env = { ...process.env, ...extraEnv };
    if (!extraEnv?.PGPASSWORD) delete env.PGPASSWORD;
    const child = spawn(cmd, args, { stdio: ["ignore", stdoutTo ? "pipe" : "inherit", "inherit"], env });
    let outDone = Promise.resolve();
    if (stdoutTo) outDone = pipeline(child.stdout, createWriteStream(stdoutTo, { mode: 0o600, flags: "wx" }));
    child.on("error", reject);
    child.on("close", async (code) => {
      try { await outDone; } catch (e) { return reject(e); }
      code === 0 ? resolve() : reject(new Error(`${cmd} خرج بكود ${code}`));
    });
  });
}

async function attemptOnce() {
  const ts = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
  const kind = isPostgresUrl(url) ? "pgdump" : "db";
  const finalName = `almaleka-${ts}-${randomBytes(3).toString("hex")}.${kind}.gz.enc`;
  const tmpPlain = path.join(dir, `.tmp-${process.pid}-${randomBytes(4).toString("hex")}.plain`);
  const tmpGz = `${tmpPlain}.gz`, tmpEnc = path.join(dir, `.tmp-${finalName}`), tmpVerify = `${tmpPlain}.verify`;
  const cleanup = () => { for (const f of [tmpPlain, tmpGz, tmpEnc, tmpVerify, `${tmpVerify}.out`])
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(f + suffix, { force: true }); };
  activeCleanup = cleanup;
  try {
    if (isPostgresUrl(url)) {
      // Custom format: pg_restore can list/verify it before any restore.
      // Discrete -h/-p/-U/-d + PGPASSWORD env: the URL (with password) never
      // appears in argv where `ps` would show it to every user on the box.
      const conn = pgConnection(url);
      await run("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", ...conn.args], tmpPlain, conn.env);
    } else {
      const dbFile = sqlitePathFromUrl(url, appDir);
      if (!dbFile || !existsSync(dbFile)) {
        const e = new Error(`ملف SQLite مش موجود: ${dbFile}`); e.fatal = true; throw e;
      }
      const Database = (await import("better-sqlite3")).default;
      const db = new Database(dbFile, { readonly: true, fileMustExist: true, timeout: 10000 });
      try { await db.backup(tmpPlain); } finally { db.close(); }
      const check = new Database(tmpPlain, { readonly: true });
      const integrity = check.pragma("integrity_check", { simple: true });
      const fk = check.pragma("foreign_key_check");
      check.close();
      if (integrity !== "ok" || fk.length) throw new Error(`فحص النسخة وقع: integrity=${integrity} fk=${fk.length}`);
    }
    if (!existsSync(tmpPlain) || statSync(tmpPlain).size === 0) throw new Error("النسخة طلعت فاضية — مرفوضة");
    await pipeline(createReadStream(tmpPlain), createGzip({ level: 9 }),
      createWriteStream(tmpGz, { mode: 0o600, flags: "wx" }));
    await encryptFile(tmpGz, tmpEnc, pass);
    // Verify: decrypt + gunzip fully; sizes must match the plaintext snapshot.
    await decryptFile(tmpEnc, tmpVerify, pass);
    let gunzipped = 0;
    await pipeline(createReadStream(tmpVerify), createGunzip(),
      async function* (src) { for await (const c of src) { gunzipped += c.length; yield c; } },
      createWriteStream(`${tmpVerify}.out`, { mode: 0o600, flags: "wx" }));
    rmSync(`${tmpVerify}.out`, { force: true });
    if (gunzipped !== statSync(tmpPlain).size) throw new Error("تحقق النسخة وقع: الحجم بعد الفك مش مطابق");
    renameSync(tmpEnc, path.join(dir, finalName));
    return finalName;
  } finally { cleanup(); activeCleanup = () => {}; }
}

cleanStaleTmp();
let lastError;
for (let i = 1; i <= attempts; i++) {
  try {
    const finalName = await attemptOnce();
    applyRetention(finalName);
    console.log(`encrypted backup ok ${finalName} (${statSync(path.join(dir, finalName)).size} bytes, verified${i > 1 ? `, attempt ${i}` : ""})`);
    lastError = null;
    break;
  } catch (e) {
    lastError = e;
    // خطأ إعداد/ملف ناقص ما بيتصلحش بإعادة — الباقي (قفل لحظي، pg_dump
    // وقع، قرص اتهز) يتعاد بمهلة قصيرة وtmp جديد كل مرة
    if (e?.fatal || i === attempts) break;
    console.error(`backup attempt ${i} failed: ${e instanceof Error ? e.message : e} — retrying`);
    await new Promise((r) => setTimeout(r, 1000 * i));
  }
}
if (lastError) {
  console.error("backup FAILED:", lastError instanceof Error ? lastError.message : lastError);
  process.exitCode = 1;
}
