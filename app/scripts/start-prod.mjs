#!/usr/bin/env node
// Production entrypoint (Docker CMD): validate env, build DATABASE_URL from
// POSTGRES_* with proper URL-encoding when given, apply migrations (never
// db push), then exec Next. Usage: node scripts/start-prod.mjs [--sqlite]
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkEnv } from "./env-check.mjs";

// fileURLToPath, not URL.pathname: the latter yields /C:/... on Windows and
// %-encodes spaces/Arabic in the install path, breaking prisma/next lookup.
const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const env = { ...process.env, NODE_ENV: "production" };
delete env.ALMALEKA_DEMO_MODE; delete env.ALMALEKA_ALLOW_DEMO_SEED;

if (!env.DATABASE_URL && env.POSTGRES_PASSWORD) {
  const user = encodeURIComponent(env.POSTGRES_USER ?? "almaleka");
  const pass = encodeURIComponent(env.POSTGRES_PASSWORD);
  const host = env.POSTGRES_HOST ?? "db";
  const port = env.POSTGRES_PORT ?? "5432";
  const db = encodeURIComponent(env.POSTGRES_DB ?? "almaleka");
  env.DATABASE_URL = `postgresql://${user}:${pass}@${host}:${port}/${db}`;
}
checkEnv(env, { production: true });
const isPg = /^postgres(ql)?:\/\//.test(env.DATABASE_URL);
if (!isPg) {
  const raw = env.DATABASE_URL.replace(/^file:/, "");
  if (path.isAbsolute(raw)) mkdirSync(path.dirname(raw), { recursive: true });
}
const prismaBin = path.join(appDir, "node_modules", "prisma", "build", "index.js");
const migrate = spawnSync(process.execPath,
  [prismaBin, "migrate", "deploy", ...(isPg ? ["--config", "prisma.config.postgres.ts"] : [])],
  { cwd: appDir, env, stdio: "inherit" });
if (migrate.status !== 0) { console.error("migrate deploy وقع — التطبيق مش هيشتغل على مخطط ناقص"); process.exit(migrate.status ?? 1); }

const nextBin = path.join(appDir, "node_modules", "next", "dist", "bin", "next");
const child = spawn(process.execPath,
  [nextBin, "start", "-H", "0.0.0.0", "-p", env.PORT ?? "3000"],
  { cwd: appDir, env, stdio: "inherit" });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code, signal) => signal ? process.kill(process.pid, signal) : process.exit(code ?? 0));
