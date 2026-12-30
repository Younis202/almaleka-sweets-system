import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseRestoreArgs, pgConnection } from "../../../scripts/backup-lib.mjs";
import { isMainModule } from "../../../scripts/env-check.mjs";
import { isDemoSeedBase, parseSeedArgs } from "../../../scripts/seed-guard.mjs";

const appDir = process.cwd();
const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Database = require("better-sqlite3") as any;
const PASS = "test-passphrase-123456";

function runNode(args: string[], env: Record<string, string | undefined> = {}, cwd = appDir) {
  const clean = { ...process.env, ...env };
  for (const k of Object.keys(clean)) if (clean[k] === undefined) delete clean[k];
  return spawnSync(process.execPath, args, { cwd, env: clean, encoding: "utf8" });
}
function tmp() { return mkdtempSync(path.join(tmpdir(), "almaleka-deploy-test-")); }

describe("deploy/backup/restore/Windows script guards", () => {
  it("pgConnection keeps the password out of argv (PGPASSWORD env only)", () => {
    const url = "postgresql://shop:p%40ss%3Aw%2Frd@dbhost:5433/almaleka?sslmode=require";
    const conn = pgConnection(url);
    expect(conn.args.join(" ")).not.toContain("p@ss");
    expect(conn.args.join(" ")).not.toContain("p%40ss");
    expect(conn.args).toEqual(["-h", "dbhost", "-p", "5433", "-U", "shop", "-d", "almaleka"]);
    expect(conn.env.PGPASSWORD).toBe("p@ss:w/rd");
    expect((conn.env as unknown as Record<string, string>).PGSSLMODE).toBe("require");
    expect(() => pgConnection("postgresql://u:p@h/db?bogus=1")).toThrow(/غير مدعوم/);
    expect(() => pgConnection("postgresql://u:p@h/")).toThrow(/اسم قاعدة/);
  });

  it("restore flags are validated strictly, before anything else", () => {
    expect(parseRestoreArgs(["x.db.gz.enc", "--verify-only"]).verifyOnly).toBe(true);
    expect(parseRestoreArgs(["x.db.gz.enc", "--to", "/data/a.db", "--force"]).to).toBe("/data/a.db");
    expect(parseRestoreArgs(["x.pgdump.gz.enc", "--confirm-restore"]).isPg).toBe(true);
    for (const bad of [
      ["x.db.gz.enc"],                                   // no mode at all
      ["x.db.gz.enc", "--verify-only", "--force"],       // verify + destructive
      ["x.db.gz.enc", "--to"],                           // missing value
      ["x.db.gz.enc", "--to", "--force"],                // flag as value
      ["x.db.gz.enc", "--to", "/a.db", "--to", "/b.db"], // duplicate
      ["x.db.gz.enc", "--confirm-restore"],              // pg flag on sqlite
      ["x.pgdump.gz.enc", "--to", "/a.db"],              // sqlite flag on pg
      ["x.pgdump.gz.enc"],                               // pg without confirm
      ["x.enc", "--verify-only"],                        // unknown kind, not guessed
      ["x.db.gz.enc", "--bogus"],                        // typo'd flag
      ["--verify-only", "x.db.gz.enc"],                  // file must be first
    ]) expect(() => parseRestoreArgs(bad), bad.join(" ")).toThrow(/usage/);
  });

  it("seed target must be a whole dev/demo/test token, flags strict", () => {
    for (const ok of ["dev.db", "demo-2026.db", "test_x.sqlite", "shop.demo.db"])
      expect(isDemoSeedBase(ok), ok).toBe(true);
    for (const bad of ["latest.db", "contest.db", "development-prod.db", "almaleka.db", "dev.txt", "dev.db-wal"])
      expect(isDemoSeedBase(bad), bad).toBe(false);
    expect(parseSeedArgs(["--force", "--confirm-force=dev.db"])).toEqual({ force: true, confirm: "dev.db" });
    expect(() => parseSeedArgs(["--forcee"])).toThrow(/غير معروف/);
    expect(() => parseSeedArgs(["--confirm-force=dev.db"])).toThrow(/من غير --force/);
  });

  it("env-check actually runs as main (Windows-safe guard) and fails loud", () => {
    expect(isMainModule("scripts/env-check.mjs")).toBe(true);
    expect(isMainModule(path.join(appDir, "scripts", "env-check.mjs"))).toBe(true);
    expect(isMainModule("scripts/backup.mjs")).toBe(false);
    const bad = runNode(["scripts/env-check.mjs"], { NODE_ENV: "production", DATABASE_URL: "mysql://x" });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("DATABASE_URL");
    const good = runNode(["scripts/env-check.mjs"], {
      NODE_ENV: "production", DATABASE_URL: "file:/data/almaleka.db",
      ALMALEKA_PIN_PEPPER: "x".repeat(20),
    });
    expect(good.status).toBe(0);
    expect(good.stdout).toContain("env ok");
  });

  it("compose forwards a required PIN_PEPPER to app; passphrase stays off app", () => {
    for (const f of ["docker-compose.yml", "docker-compose.sqlite.yml"]) {
      const yml = readFileSync(path.join(appDir, "..", "deploy", f), "utf8");
      expect(yml, f).toContain("ALMALEKA_PIN_PEPPER: ${ALMALEKA_PIN_PEPPER:?");
      // Exactly one BACKUP_PASSPHRASE wiring: the backup service, not app.
      expect(yml.match(/BACKUP_PASSPHRASE: \$\{/g), f).toHaveLength(1);
    }
    for (const f of ["backup.mjs", "start-prod.mjs"]) {
      const src = readFileSync(path.join(appDir, "scripts", f), "utf8");
      expect(src, f).toContain("fileURLToPath(import.meta.url)");
      expect(src, f).not.toContain("new URL(import.meta.url).pathname");
    }
  });

  it("sqlite backup -> verify -> restore roundtrip; flag/passphrase errors clean", () => {
    const dir = tmp();
    try {
      const dbFile = path.join(dir, "shop.db");
      const db = new Database(dbFile);
      db.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('hello')");
      db.close();
      const backups = path.join(dir, "backups");
      const env = { BACKUP_PASSPHRASE: PASS, DATABASE_URL: `file:${dbFile}`, BACKUP_DIR: backups };
      const bak = runNode(["scripts/backup.mjs"], env);
      expect(bak.status, bak.stderr).toBe(0);
      const file = path.join(backups, readdirSync(backups).find((f) => f.endsWith(".db.gz.enc"))!);
      expect(file).toBeTruthy();

      // Bad flag: usage (exit 2) even with no passphrase set — flags first.
      const badFlag = runNode(["scripts/restore.mjs", file, "--bogus"], { BACKUP_PASSPHRASE: undefined });
      expect(badFlag.status).toBe(2);
      expect(badFlag.stderr).toContain("usage");
      // Missing passphrase: clean one-line failure, no stack trace.
      const noPass = runNode(["scripts/restore.mjs", file, "--verify-only"], { BACKUP_PASSPHRASE: undefined });
      expect(noPass.status).toBe(1);
      expect(noPass.stderr).toContain("BACKUP_PASSPHRASE");
      expect(noPass.stderr).not.toMatch(/\n\s+at /);

      const verify = runNode(["scripts/restore.mjs", file, "--verify-only"], env);
      expect(verify.status, verify.stderr).toBe(0);
      const target = path.join(dir, "restored.db");
      const restore = runNode(["scripts/restore.mjs", file, "--to", target], env);
      expect(restore.status, restore.stderr).toBe(0);
      const check = new Database(target, { readonly: true });
      expect(check.prepare("SELECT v FROM t").get().v).toBe("hello");
      check.close();
      // Existing target without --force refuses; wrong passphrase refuses.
      expect(runNode(["scripts/restore.mjs", file, "--to", target], env).status).toBe(1);
      expect(runNode(["scripts/restore.mjs", file, "--verify-only"],
        { ...env, BACKUP_PASSPHRASE: "wrong-passphrase-1234" }).status).toBe(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("pg_dump/pg_restore never receive the password in argv", () => {
    const dir = tmp();
    try {
      const bin = path.join(dir, "bin"); mkdirSync(bin);
      const record = path.join(dir, "record.txt");
      for (const tool of ["pg_dump", "pg_restore"]) {
        writeFileSync(path.join(bin, tool),
          `#!/bin/sh\nprintf '%s|%s|%s\\n' "${tool}" "$*" "$PGPASSWORD" >> "${record}"\n` +
          (tool === "pg_dump" ? "printf 'FAKE-DUMP-BYTES'\n" : ""));
        chmodSync(path.join(bin, tool), 0o755);
      }
      const env = {
        PATH: `${bin}:${process.env.PATH}`, BACKUP_PASSPHRASE: PASS, BACKUP_DIR: path.join(dir, "backups"),
        DATABASE_URL: "postgresql://shop:d%40mp-pass@dbhost:5433/almaleka",
      };
      const bak = runNode(["scripts/backup.mjs"], env);
      expect(bak.status, bak.stderr).toBe(0);
      const file = path.join(env.BACKUP_DIR, readdirSync(env.BACKUP_DIR).find((f) => f.endsWith(".pgdump.gz.enc"))!);
      const restore = runNode(["scripts/restore.mjs", file, "--confirm-restore"], {
        ...env, RESTORE_DATABASE_URL: "postgresql://shop:r%40store-pass@otherhost/almaleka2",
      });
      expect(restore.status, restore.stderr).toBe(0);
      const lines = readFileSync(record, "utf8").trim().split("\n");
      const dump = lines.find((l) => l.startsWith("pg_dump|"))!;
      const rest = lines.filter((l) => l.startsWith("pg_restore|") && l.includes("--clean"))[0];
      expect(dump.split("|")[1]).not.toContain("mp-pass");       // argv clean
      expect(dump.split("|")[2]).toBe("d@mp-pass");               // env carries it
      expect(rest.split("|")[1]).not.toContain("store-pass");
      expect(rest.split("|")[1]).toContain("-d almaleka2");
      expect(rest.split("|")[2]).toBe("r@store-pass");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("dev:demo refuses a real/incomplete dev.db BEFORE db push touches it", () => {
    for (const [demoFlag, inProgress] of [["0", null], ["1", "2026-01-01"]] as const) {
      const dir = tmp();
      try {
        mkdirSync(path.join(dir, "scripts")); mkdirSync(path.join(dir, "prisma"));
        copyFileSync(path.join(appDir, "scripts", "dev-demo.mjs"), path.join(dir, "scripts", "dev-demo.mjs"));
        writeFileSync(path.join(dir, "scripts", "ensure-prisma.mjs"),
          "export function ensurePrismaClients() {}\n");
        symlinkSync(path.join(appDir, "node_modules"), path.join(dir, "node_modules"), "dir");
        const db = new Database(path.join(dir, "prisma", "dev.db"));
        db.exec('CREATE TABLE "User" (id TEXT); CREATE TABLE "Setting" (key TEXT, value TEXT); CREATE TABLE sentinel (v TEXT)');
        db.prepare('INSERT INTO "User" VALUES (?)').run("u1");
        db.prepare('INSERT INTO "Setting" VALUES (?,?)').run("demoData", demoFlag);
        if (inProgress) db.prepare('INSERT INTO "Setting" VALUES (?,?)').run("seedInProgress", inProgress);
        db.close();
        const r = runNode([path.join(dir, "scripts", "dev-demo.mjs")], {}, dir);
        expect(r.status).toBe(1);
        expect(r.stderr).not.toContain("db push");
        const check = new Database(path.join(dir, "prisma", "dev.db"), { readonly: true });
        const tables = check.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
          .all().map((t: { name: string }) => t.name);
        check.close();
        // push would have created the full schema (Branch, Product, …)
        expect(tables).toEqual(["Setting", "User", "sentinel"]);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  });

  it("seed refuses latest.db by name without creating it", () => {
    const dir = tmp();
    try {
      const target = path.join(dir, "latest.db");
      const tsx = path.join(appDir, "node_modules", "tsx", "dist", "cli.mjs");
      const r = runNode([tsx, "prisma/seed.ts"], {
        NODE_ENV: "development", DATABASE_URL: `file:${target}`,
      });
      expect(r.status).not.toBe(0);
      expect(r.stderr + r.stdout).toContain("مش باين إنه ديمو");
      expect(existsSync(target)).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
