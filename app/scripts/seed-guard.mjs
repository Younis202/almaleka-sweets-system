// Demo-seed target guard, split out of prisma/seed.ts so it is unit-testable
// without running the seed. The old inline check was a substring regex
// (/(dev|demo|test)/i), which happily accepted latest.db, contest.db and
// development-prod.db — i.e. real databases whose names merely contain the
// letters. Now dev/demo/test must be a whole name token and the extension
// must be a SQLite one.

const DEMO_TOKENS = new Set(["dev", "demo", "test"]);
const SQLITE_EXT = /\.(db|sqlite|sqlite3)$/i;

export function isDemoSeedBase(base) {
  if (!base || !SQLITE_EXT.test(base)) return false;
  const stem = base.replace(SQLITE_EXT, "");
  return stem.split(/[^a-z0-9]+/i).some((t) => DEMO_TOKENS.has(t.toLowerCase()));
}

/** Strict seed flags: only --force and --confirm-force=<file>. A typo'd flag
 *  must fail loud instead of being ignored next to a destructive wipe. */
export function parseSeedArgs(argv) {
  let force = false, confirm = null;
  for (const a of argv) {
    if (a === "--force") {
      if (force) throw new Error("--force مكررة");
      force = true;
    } else if (a.startsWith("--confirm-force=")) {
      if (confirm !== null) throw new Error("--confirm-force مكررة");
      confirm = a.slice("--confirm-force=".length);
      if (!confirm) throw new Error("--confirm-force محتاجة اسم ملف القاعدة");
    } else {
      throw new Error(`وسيط بذرة غير معروف: ${a} — المسموح --force --confirm-force=<file> بس`);
    }
  }
  if (confirm !== null && !force)
    throw new Error("--confirm-force من غير --force ملهاش معنى — شيلها أو ضيف --force قصدًا");
  return { force, confirm };
}
