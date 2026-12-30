// qa:e2e — بوابة e2e الحتمية (لوكيترز بس، من غير موديل/مفتاح/تيليمتري).
//
// الأمان قبل أي حاجة: بيع الكاشير في الاختبارات بيكتب في القاعدة، فالتشغيل
// الافتراضي بينسخ التطبيق + قاعدة الديمو لنسخة مؤقتة بره الشجرة، ويشغّل
// سيرفره عليها بورت فاضي، وبيمسحها بعد ما يخلص. قاعدة prisma/dev.db
// الأصلية ما بتتلمسش (بتتقرا بس بآلية backup بتاعة SQLite)، والديمو الشغال
// على 3123 ما بيتأثرش. توجيه الاختبارات لسيرفر جاهز (E2E_BASE) محتاج
// E2E_ALLOW_MUTATING_BASE=1 صراحة، لأن البيع هيكتب في قاعدة السيرفر ده.
//
// التيليمتري بتاعة e2e شغالة افتراضيًا؛ هنا مقفولة بمتغيرين، ومفاتيح
// الموديلات بتتشال من بيئة التشغيل عشان «من غير موديل» تبقى حقيقة مش وعد.
// التفاصيل والمقارنة مع Playwright: docs/e2e-framework.md
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const passthrough = process.argv.slice(2);

const AI_KEYS = [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "AI_GATEWAY_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "GEMINI_API_KEY",
  "XAI_API_KEY",
  "OPENROUTER_API_KEY",
];
function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const k of AI_KEYS) delete env[k];
  env.E2E_TELEMETRY_DISABLED = "1";
  env.DO_NOT_TRACK = "1";
  return env;
}

function runE2e(base) {
  const bin = path.join(appDir, "node_modules", "e2e", "dist", "cli", "bin.js");
  if (!existsSync(bin)) {
    console.error("e2e مش متثبت — شغّل npm ci الأول");
    return Promise.resolve(1);
  }
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [bin, "run", "--strict-cache", ...passthrough],
      { cwd: appDir, stdio: "inherit", env: cleanEnv({ E2E_BASE: base }) },
    );
    child.on("error", (e) => {
      console.error(`تشغيل e2e وقع: ${e.message}`);
      resolve(1);
    });
    child.on("exit", (code, signal) => resolve(signal ? 1 : code ?? 1));
  });
}

// وضع السيرفر الجاهز: بيع الكاشير هيكتب في قاعدته، فمش من غير تأكيد.
if (process.env.E2E_BASE) {
  if (process.env.E2E_ALLOW_MUTATING_BASE !== "1") {
    console.error(
      "E2E_BASE متوجّه لسيرفر جاهز واختبار البيع بيكتب في قاعدته.\n" +
        "لو السيرفر ده على قاعدة مؤقتة/ديمو تقدر تضحي بيها، أكّد صراحة:\n" +
        "  E2E_ALLOW_MUTATING_BASE=1 E2E_BASE=<url> npm run qa:e2e\n" +
        "ومن غير E2E_BASE خالص، qa:e2e بيعمل نسخته المؤقتة بنفسه.",
    );
    process.exit(1);
  }
  process.exit(await runE2e(process.env.E2E_BASE));
}

const demoDb = path.join(appDir, "prisma", "dev.db");
if (!existsSync(demoDb)) {
  console.error("prisma/dev.db مش موجودة — شغّل npm run db:setup الأول");
  process.exit(1);
}

// النسخة لازم تبقى ديمو موسومة؛ قاعدة حقيقية ما تتنسخش ولا تتجرب عليها
// أكواد تجريبية. القراءة بس، قبل أي نسخ.
const Database = (await import("better-sqlite3")).default;
{
  const db = new Database(demoDb, { readonly: true, fileMustExist: true });
  try {
    const flag = db
      .prepare('SELECT value FROM "Setting" WHERE key = ?')
      .get("demoData")?.value;
    if (flag !== "1") {
      console.error(
        "prisma/dev.db مش موسومة بيانات تجريبية (demoData=1) — رفض. qa:e2e بيشتغل على الديمو بس.",
      );
      process.exit(1);
    }
  } finally {
    db.close();
  }
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
const port = process.env.E2E_PORT ? Number(process.env.E2E_PORT) : await freePort();
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("E2E_PORT غلط");
  process.exit(1);
}
const base = `http://127.0.0.1:${port}`;

// النسخة المؤقتة بره شجرة التطبيق (سيرفر الديمو الشغال بيراقب الشجرة،
// ونسخة جواها بتعمل حلقة إعادة ترجمة بتخنق الاتنين)، بس على نفس نظام
// الملفات عشان node_modules تتربط hardlink (تحت) — فمش /tmp اللي ممكن
// يبقى tmpfs. E2E_TMP_ROOT بيغيّر المكان لو لزم.
const tmpRoot =
  process.env.E2E_TMP_ROOT ?? path.join(os.homedir(), ".cache", "almaleka-e2e");
mkdirSync(tmpRoot, { recursive: true });
const tmp = mkdtempSync(path.join(tmpRoot, "run-"));
let server;
try {
  const skip = new Set(["node_modules", ".next", "qa-out", "backups", ".git"]);
  // نسخ مدخل مدخل: cpSync بيرفض النسخ لفولدر جوه المصدر نفسه.
  for (const name of readdirSync(appDir)) {
    if (skip.has(name)) continue;
    cpSync(path.join(appDir, name), path.join(tmp, name), {
      recursive: true,
      filter: (src) => {
        const rel = path.relative(appDir, src);
        if (/\.db(-wal|-shm|-journal)?$/.test(rel)) return false;
        if (path.basename(rel).startsWith(".env") && !rel.endsWith(".env.example"))
          return false;
        return true;
      },
    });
  }
  // node_modules بروابط hardlink: نفس الملفات من غير نسخ ١٫١ جيجا على
  // القرص. لازم تبقى حقيقية جوه جذر النسخة — Turbopack بيرفض
  // node_modules مربوطة symlink بره الجذر («Could not find the Next.js
  // package»)، وwebpack أصلًا ما بيبنيش التطبيق ده (node:crypto scheme).
  // الكتابة في النسخة بتعمل ملفات جديدة في فولدراتها؛ .cache مستثناة.
  // لو الربط فشل (نظام ملفات تاني) بننسخ الملف نفسه كحل أخير.
  const linkTree = (src, dst) => {
    mkdirSync(dst, { recursive: true });
    for (const name of readdirSync(src)) {
      if (name === ".cache") continue;
      const s = path.join(src, name);
      const d = path.join(dst, name);
      const st = lstatSync(s);
      if (st.isSymbolicLink()) {
        symlinkSync(readlinkSync(s), d, "junction");
      } else if (st.isDirectory()) {
        linkTree(s, d);
      } else {
        try {
          linkSync(s, d);
        } catch {
          copyFileSync(s, d);
        }
      }
    }
  };
  linkTree(path.join(appDir, "node_modules"), path.join(tmp, "node_modules"));
  // نسخة القاعدة بآلية backup: لقطة سليمة حتى والديمو شغال وبيكتب WAL.
  {
    const db = new Database(demoDb, { readonly: true, fileMustExist: true });
    try {
      await db.backup(path.join(tmp, "prisma", "dev.db"));
    } finally {
      db.close();
    }
  }

  // مخطط النسخة يتلحق بالكود الحالي قبل التشغيل — نفس خطوة dev:demo
  // (prisma db push) بس على النسخة المؤقتة، عمرها ما على الأصلية.
  // من غيرها قاعدة ديمو قديمة بتوقع الشاشة الرئيسية بعمود ناقص.
  const prismaBin = path.join(
    appDir,
    "node_modules",
    "prisma",
    "build",
    "index.js",
  );
  const push = spawnSync(process.execPath, [prismaBin, "db", "push"], {
    cwd: tmp,
    encoding: "utf8",
    env: cleanEnv({
      ALMALEKA_DEMO_MODE: "1",
      DATABASE_URL: "file:./prisma/dev.db",
      CHECKPOINT_DISABLE: "1",
    }),
  });
  if (push.status !== 0) {
    console.error(
      "prisma db push على نسخة القاعدة المؤقتة وقع:\n" +
        (push.stdout ?? "") +
        (push.stderr ?? ""),
    );
    rmSync(tmp, { recursive: true, force: true });
    process.exit(1);
  }

  console.log(`qa:e2e — نسخة مؤقتة ${tmp}\nqa:e2e — سيرفر معزول ${base} (قاعدة منسوخة، الأصلية ما بتتلمسش)`);
  const nextBin = path.join(
    appDir,
    "node_modules",
    "next",
    "dist",
    "bin",
    "next",
  );
  server = spawn(
    process.execPath,
    [nextBin, "dev", "-H", "127.0.0.1", "-p", String(port)],
    {
      cwd: tmp,
      stdio: ["ignore", "pipe", "pipe"],
      env: cleanEnv({
        ALMALEKA_DEMO_MODE: "1",
        DATABASE_URL: "file:./prisma/dev.db",
      }),
    },
  );
  let serverLog = "";
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));

  const deadline = Date.now() + 180_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) break;
    try {
      const r = await fetch(`${base}/login`, {
        signal: AbortSignal.timeout(5000),
      });
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {
      // لسه بيقوم
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (!ready) {
    console.error(
      "السيرفر المؤقت ما قامش في الوقت. أول وآخر مخرجاته:\n" +
        serverLog.slice(0, 2000) +
        "\n…\n" +
        serverLog.slice(-1500),
    );
    process.exitCode = 1;
  } else {
    process.exitCode = await runE2e(base);
    if (process.exitCode !== 0) {
      console.error(
        "qa:e2e — آخر مخرجات السيرفر المؤقت (للتشخيص):\n" +
          serverLog.slice(-2500),
      );
    }
  }
} finally {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([
      new Promise((r) => server.once("exit", r)),
      new Promise((r) => setTimeout(r, 5000)),
    ]);
    if (server.exitCode === null) server.kill("SIGKILL");
  }
  if (process.env.E2E_KEEP_TMP === "1") {
    console.log(`qa:e2e — النسخة المؤقتة متسابة للفحص: ${tmp}`);
  } else {
    rmSync(tmp, { recursive: true, force: true });
  }
}
