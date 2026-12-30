// Shared authenticated-encryption helpers for backup/restore.
// Format: magic "ALM1" | salt(16) | iv(12) | AES-256-GCM ciphertext | tag(16)
// Key: scrypt(passphrase, salt). GCM tag = authenticated encryption, so a
// wrong passphrase or any tampering fails verification before restore.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";

export const MAGIC = Buffer.from("ALM1");
export function requirePassphrase() {
  const p = process.env.BACKUP_PASSPHRASE ?? "";
  if (p.length < 16) throw new Error("BACKUP_PASSPHRASE مطلوبة و١٦ حرف على الأقل — من غيرها مفيش نسخة");
  return p;
}
const keyFor = (pass, salt) => scryptSync(pass, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

export async function encryptFile(src, dst, pass) {
  const salt = randomBytes(16), iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(pass, salt), iv);
  const out = createWriteStream(dst, { mode: 0o600, flags: "wx" });
  out.write(Buffer.concat([MAGIC, salt, iv]));
  try {
    await pipeline(createReadStream(src), cipher, out, { end: false });
  } catch (e) { out.destroy(); throw e; }
  out.end(cipher.getAuthTag());
  await new Promise((res, rej) => { out.on("finish", res); out.on("error", rej); });
}

export async function decryptFile(src, dst, pass) {
  const size = (await stat(src)).size;
  if (size < MAGIC.length + 16 + 12 + 16 + 1) throw new Error("ملف النسخة صغير/تالف");
  const head = Buffer.alloc(MAGIC.length + 16 + 12);
  const tag = Buffer.alloc(16);
  const fh = await (await import("node:fs/promises")).open(src, "r");
  try {
    await fh.read(head, 0, head.length, 0);
    await fh.read(tag, 0, 16, size - 16);
  } finally { await fh.close(); }
  if (!head.subarray(0, 4).equals(MAGIC)) throw new Error("مش نسخة الملكة المشفرة (ALM1) — النسخ القديمة .enc بـopenssl محتاجة فك يدوي موثّق");
  const decipher = createDecipheriv("aes-256-gcm", keyFor(pass, head.subarray(4, 20)), head.subarray(20, 32));
  decipher.setAuthTag(tag);
  let bytes = 0;
  const counter = new Transform({ transform(c, _e, cb) { bytes += c.length; cb(null, c); } });
  // pipeline rejects on tag mismatch at final(); caller must delete dst then.
  await pipeline(
    createReadStream(src, { start: 32, end: size - 17 }),
    decipher, counter,
    createWriteStream(dst, { mode: 0o600, flags: "wx" }),
  );
  if (bytes === 0) throw new Error("النسخة فكّت لفاضي — مرفوضة");
  return bytes;
}

export function sqlitePathFromUrl(url, cwd) {
  if (!url) return null;
  if (/^postgres(ql)?:\/\//.test(url)) return null;
  const raw = url.startsWith("file:") ? url.slice(5) : url;
  const clean = decodeURIComponent(raw.split("?")[0]);
  return clean.startsWith("/") || /^[A-Za-z]:[\\/]/.test(clean)
    ? clean : `${cwd}/${clean.replace(/^\.\//, "")}`;
}
export const isPostgresUrl = (url) => !!url && /^postgres(ql)?:\/\//.test(url);

/**
 * Discrete libpq connection pieces for pg_dump/pg_restore. The password
 * travels ONLY in the child env (PGPASSWORD), never in argv — a URL or
 * `-d <url>` argument is visible to every user on the box via `ps`.
 * Unknown query params throw instead of being silently dropped.
 */
const PG_QUERY_ENV = {
  sslmode: "PGSSLMODE", sslcert: "PGSSLCERT", sslkey: "PGSSLKEY",
  sslrootcert: "PGSSLROOTCERT", sslcrl: "PGSSLCRL",
  connect_timeout: "PGCONNECT_TIMEOUT", application_name: "PGAPPNAME",
  options: "PGOPTIONS", channel_binding: "PGCHANNELBINDING",
  target_session_attrs: "PGTARGETSESSIONATTRS", load_balance_mode: "PGLOADBALANCEMODE",
};
export function pgConnection(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error("رابط Postgres مش URL صالح — كلمة السر اللي فيها رموز لازم URL-encode"); }
  const dbname = decodeURIComponent(u.pathname.replace(/^\//, ""));
  if (!dbname) throw new Error("رابط Postgres ناقص اسم قاعدة");
  const env = {};
  const args = [];
  const host = u.searchParams.get("host") ?? u.hostname;
  if (host) args.push("-h", host);
  if (u.port) args.push("-p", u.port);
  if (u.username) args.push("-U", decodeURIComponent(u.username));
  args.push("-d", dbname);
  if (u.password) env.PGPASSWORD = decodeURIComponent(u.password);
  for (const [key, value] of u.searchParams) {
    if (key === "host") continue;
    const envName = PG_QUERY_ENV[key];
    if (!envName) throw new Error(`باراميتر Postgres غير مدعوم في النسخ/الاسترجاع: ${key} — شيله أو ضيفه صراحة في backup-lib`);
    env[envName] = value;
  }
  return { args, env };
}

export const RESTORE_USAGE =
  "usage: restore.mjs <backup.db.gz.enc|backup.pgdump.gz.enc> --verify-only | --to <sqlite-path> [--force] | --confirm-restore (postgres)";

/**
 * Strict restore CLI parsing — validated BEFORE the passphrase is read or
 * anything is decrypted, so a typo'd/extra flag can never be silently
 * ignored on a destructive restore. Throws Error(RESTORE_USAGE + reason).
 */
export function parseRestoreArgs(argv) {
  const fail = (why) => { throw new Error(`${RESTORE_USAGE}\n${why}`); };
  const [file, ...flags] = argv;
  if (!file || file.startsWith("--")) fail("ملف النسخة لازم يكون أول وسيط");
  const isPg = file.endsWith(".pgdump.gz.enc");
  if (!isPg && !file.endsWith(".db.gz.enc"))
    fail("الملف مش نسخة الملكة (.db.gz.enc أو .pgdump.gz.enc) — النوع بيتعرف من الاسم ومش بيتخمن");
  let verifyOnly = false, force = false, confirmRestore = false, to = null;
  for (let i = 0; i < flags.length; i++) {
    const f = flags[i];
    if (f === "--verify-only" || f === "--force" || f === "--confirm-restore") {
      if ((f === "--verify-only" && verifyOnly) || (f === "--force" && force) ||
          (f === "--confirm-restore" && confirmRestore)) fail(`علم مكرر: ${f}`);
      if (f === "--verify-only") verifyOnly = true;
      else if (f === "--force") force = true;
      else confirmRestore = true;
    } else if (f === "--to" || f.startsWith("--to=")) {
      if (to !== null) fail("--to مكررة");
      to = f === "--to" ? flags[++i] : f.slice("--to=".length);
      if (!to || to.startsWith("--")) fail("--to محتاجة مسار صريح بعدها");
    } else fail(`وسيط غير معروف: ${f}`);
  }
  if (verifyOnly && (to !== null || force || confirmRestore))
    fail("--verify-only لوحده — ما ينفعش مع --to/--force/--confirm-restore");
  if (isPg) {
    if (to !== null || force) fail("نسخة Postgres ما بتتسترجعش بـ--to/--force — دي أعلام SQLite");
    if (!verifyOnly && !confirmRestore) fail("استرجاع Postgres محتاج --confirm-restore صريح");
  } else {
    if (confirmRestore) fail("--confirm-restore لنسخ Postgres بس — SQLite بـ--to");
    if (!verifyOnly && to === null) fail("استرجاع SQLite محتاج --to <path> صريح");
    if (force && to === null) fail("--force من غير --to ملهاش معنى");
  }
  return { file, isPg, verifyOnly, force, confirmRestore, to };
}
