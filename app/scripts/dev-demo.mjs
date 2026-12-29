// تشغيل وضع العرض التجريبي على أي نظام (ويندوز/لينكس/ماك) بأمر واحد:
//   npm run dev:demo   →   http://localhost:3123
// بيضبط ALMALEKA_DEMO_MODE=1 بنفسه، فمش محتاج صيغة متغيرات الشيل
// (اللي بتختلف بين cmd وPowerShell وباش).
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensurePrismaClients } from "./ensure-prisma.mjs";

// نسخة نضيفة: src/generated/ مش في الريبو، فولّدها قبل ما Next يبدأ.
ensurePrismaClients({ ifMissing: true });

// قاعدة الديمو المحلية ممكن تكون أقدم من المخطط بعد git pull — زامِنها
// قبل التشغيل عشان ما يقعش السيستم بعمود ناقص. ديمو بس، مش إنتاج.
const appDir0 = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const prismaBin = path.join(appDir0, "node_modules", "prisma", "build", "index.js");
spawnSync(process.execPath, [prismaBin, "db", "push"], { cwd: appDir0, stdio: "inherit" });

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const nextBin = require.resolve("next/dist/bin/next");

const child = spawn(
  process.execPath,
  [nextBin, "dev", "-p", process.env.PORT ?? "3123"],
  {
    cwd: appDir,
    stdio: "inherit",
    env: { ...process.env, ALMALEKA_DEMO_MODE: "1" },
  },
);

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
