#!/usr/bin/env node
// Encrypted, verified backup. Fails loud on ANY stage (no silent-empty):
// snapshot -> gzip -> AES-256-GCM encrypt -> decrypt-verify -> atomic rename.
// Env: BACKUP_PASSPHRASE (>=16, required), DATABASE_URL (required),
//      BACKUP_DIR (default ./backups — mount a volume here in deploy),
//      BACKUP_RETENTION_DAYS (default 30, 0 = keep all).
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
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
const ts = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
const kind = isPostgresUrl(url) ? "pgdump" : "db";
const finalName = `almaleka-${ts}-${randomBytes(3).toString("hex")}.${kind}.gz.enc`;
const tmpPlain = path.join(dir, `.tmp-${process.pid}-${randomBytes(4).toString("hex")}.plain`);
const tmpGz = `${tmpPlain}.gz`, tmpEnc = path.join(dir, `.tmp-${finalName}`), tmpVerify = `${tmpPlain}.verify`;
const cleanup = () => { for (const f of [tmpPlain, tmpGz, tmpEnc, tmpVerify, `${tmpVerify}.out`])
  for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(f + suffix, { force: true }); };
process.on("SIGINT", () => { cleanup(); process.exit(130); });
process.on("SIGTERM", () => { cleanup(); process.exit(143); });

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

try {
  if (isPostgresUrl(url)) {
    // Custom format: pg_restore can list/verify it before any restore.
    // Discrete -h/-p/-U/-d + PGPASSWORD env: the URL (with password) never
    // appears in argv where `ps` would show it to every user on the box.
    const conn = pgConnection(url);
    await run("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", ...conn.args], tmpPlain, conn.env);
  } else {
    const dbFile = sqlitePathFromUrl(url, appDir);
    if (!dbFile || !existsSync(dbFile)) throw new Error(`ملف SQLite مش موجود: ${dbFile}`);
    const Database = (await import("better-sqlite3")).default;
    const db = new Database(dbFile, { readonly: true, fileMustExist: true });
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
  const { renameSync } = await import("node:fs");
  renameSync(tmpEnc, path.join(dir, finalName));
  const retention = Number(process.env.BACKUP_RETENTION_DAYS ?? 30);
  if (!Number.isInteger(retention) || retention < 0)
    throw new Error("BACKUP_RETENTION_DAYS لازم عدد صحيح صفر أو أكتر — النسخة اتعملت ومفيش حاجة اتمسحت");
  if (retention > 0) {
    const cutoff = Date.now() - retention * 86400_000;
    for (const f of readdirSync(dir))
      if (/^almaleka-.*\.enc$/.test(f) && statSync(path.join(dir, f)).mtimeMs < cutoff)
        rmSync(path.join(dir, f), { force: true });
  }
  console.log(`encrypted backup ok ${finalName} (${statSync(path.join(dir, finalName)).size} bytes, verified)`);
} catch (e) {
  console.error("backup FAILED:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally { cleanup(); }
