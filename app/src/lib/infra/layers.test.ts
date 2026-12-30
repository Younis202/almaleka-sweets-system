import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { generateKeyPairSync, sign } from "node:crypto";
import { canonicalSale, queueHashOf } from "./offline";

/** طبقات: dead-letter أوفلاين + أقسام snapshot بصفحات + bootstrap. */
const DB_PATH = `${process.env.TMPDIR ?? process.env.TEMP ?? "/tmp"}/almaleka-layers-test-${process.pid}.db`;
process.env.DATABASE_URL = `file:${DB_PATH}`;
let db: PrismaClient;
let svc: typeof import("./services");
let queries: typeof import("./queries");
let branchId = "", productId = "", keyId = "";
let priv: ReturnType<typeof generateKeyPairSync>["privateKey"];
const owner = { id: "", role: "OWNER", branchId: null as string | null };
const cashier = { id: "", role: "CASHIER", branchId: "" };

const signedSale = (idempotencyKey: string, prevHash: string, qtyMilli: number,
  unitPricePiasters?: number, customerId?: string) => {
  const raw = { idempotencyKey, branchId, paymentMethod: "CASH", paidPiasters: 99999999,
    clientCreatedAt: new Date().toISOString(),
    ...(customerId ? { customerId } : {}),
    lines: [{ productId, qtyMilli, ...(unitPricePiasters ? { unitPricePiasters } : {}) }],
    deviceKeyId: keyId, prevHash };
  const signature = sign("sha256", Buffer.from(canonicalSale(raw)),
    { key: priv, dsaEncoding: "ieee-p1363" }).toString("base64");
  return { ...raw, signature, queueHash: queueHashOf({ ...raw, signature }) };
};

beforeAll(async () => {
  for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true });
  execSync(`"${process.execPath}" node_modules/prisma/build/index.js db push`, { cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: `file:${DB_PATH}`, CHECKPOINT_DISABLE: "1" }, stdio: "pipe" });
  const { makeClient } = await import("./db");
  db = makeClient(`file:${DB_PATH}`);
  svc = await import("./services");
  queries = await import("./queries");
  const branch = await db.branch.create({ data: { code: "matafi", name: "ميدان المطافي" } });
  branchId = branch.id;
  const o = await db.user.create({ data: { name: "المالك", role: "OWNER", pinHash: "x" } });
  const c = await db.user.create({ data: { name: "كاشير", role: "CASHIER", branchId, pinHash: "x" } });
  owner.id = o.id; cashier.id = c.id; cashier.branchId = branchId;
  const cat = await db.category.create({ data: { name: "شرقي" } });
  const product = await db.product.create({ data: { code: "basbousa", name: "بسبوسة",
    categoryId: cat.id, sellBy: "WEIGHT", pricePiasters: 22000, shelfLifeDays: 4 } });
  productId = product.id;
  await db.inventoryBatch.create({ data: { branchId, productId, qtyMilli: 20000,
    unitCostPiasters: 14000, expiresAt: new Date(Date.now() + 86400_000) } });
  const kp = generateKeyPairSync("ec", { namedCurve: "P-256" });
  priv = kp.privateKey;
  const key = await db.deviceKey.create({ data: { userId: cashier.id,
    publicJwk: JSON.stringify(kp.publicKey.export({ format: "jwk" })) } });
  keyId = key.id;
  await svc.openShift(db, cashier, { branchId, openingCashPiasters: 0 });
});
afterAll(async () => { await db.$disconnect(); for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true }); });

describe("dead-letter: المسمومة ما تقفلش السلسلة", () => {
  it("سعر ملعوب فيه يروح مراجعة، واللي بعدها يعدّي، والإعادة بعد إصلاح السعر تنجح", async () => {
    const poison = signedSale("dl-poison", "GENESIS", 500, 1); // سعر قرش
    const good = signedSale("dl-good", poison.queueHash, 500);
    const res = await svc.syncOfflineSales(db, cashier, [poison, good]);
    expect(res[0]).toMatchObject({ ok: false, deadLetter: true });
    expect(res[1]).toMatchObject({ ok: true }); // السلسلة ما اتقفلتش
    const dl = await db.syncDeadLetter.findUnique({ where: { idempotencyKey: "dl-poison" } });
    expect(dl?.status).toBe("OPEN");
    // إعادة وهي لسه مسمومة بتفشل وبتفضل مفتوحة بمحاولة زيادة
    await expect(svc.retryDeadLetter(db, owner, dl!.id)).rejects.toThrow();
    expect((await db.syncDeadLetter.findUnique({ where: { id: dl!.id } }))?.attempts).toBe(2);
    // الكاشير ما يراجعش بنفسه
    await expect(svc.discardDeadLetter(db, cashier, dl!.id)).rejects.toThrow();
    await svc.discardDeadLetter(db, owner, dl!.id, "سعر غلط من الجهاز");
    expect((await db.syncDeadLetter.findUnique({ where: { id: dl!.id } }))?.status).toBe("DISCARDED");
  });
  it("نقص مخزون يروح مراجعة وبعد التموين الإعادة تسجّل باسم الكاشير", async () => {
    const head = (await db.deviceKey.findUnique({ where: { id: keyId } }))!.lastQueueHash;
    const big = signedSale("dl-big", head, 999000);
    const res = await svc.syncOfflineSales(db, cashier, [big]);
    expect(res[0]).toMatchObject({ ok: false, deadLetter: true });
    const dl = await db.syncDeadLetter.findUnique({ where: { idempotencyKey: "dl-big" } });
    await db.inventoryBatch.create({ data: { branchId, productId, qtyMilli: 999000,
      unitCostPiasters: 14000, expiresAt: new Date(Date.now() + 86400_000) } });
    const r = await svc.retryDeadLetter(db, owner, dl!.id);
    expect(r.sale.userId).toBe(cashier.id);
    expect((await db.syncDeadLetter.findUnique({ where: { id: dl!.id } }))?.status).toBe("RESOLVED");
  });
  it("إعادة dead-letter بتحتفظ بالعميل الموقّع v2 ونقاطه", async () => {
    const cust = await db.customer.create({ data: { name: "عميل أوفلاين",
      phone: "01077770001", branchId } });
    const head = (await db.deviceKey.findUnique({ where: { id: keyId } }))!.lastQueueHash;
    const big = signedSale("dl-customer", head, 999000, undefined, cust.id);
    const res = await svc.syncOfflineSales(db, cashier, [big]);
    expect(res[0]).toMatchObject({ ok: false, deadLetter: true });
    const dl = await db.syncDeadLetter.findUnique({ where: { idempotencyKey: "dl-customer" } });
    await db.inventoryBatch.create({ data: { branchId, productId, qtyMilli: 999000,
      unitCostPiasters: 14000, expiresAt: new Date(Date.now() + 86400_000) } });
    const r = await svc.retryDeadLetter(db, owner, dl!.id);
    expect(r.sale.customerId).toBe(cust.id);
    const after = await db.customer.findUniqueOrThrow({ where: { id: cust.id } });
    expect(after.visits).toBe(1);
    expect(after.points).toBeGreaterThan(0);
    expect(after.spentPiasters).toBe(r.sale.totalPiasters);
  });
});

describe("أقسام snapshot بصفحات ونطاق دور", () => {
  it("sales بصفحات cursor من غير تكرار، وaudit للإدارة بس", async () => {
    const cashierUser = { id: cashier.id, name: "كاشير", role: "CASHIER" as const, branchId, mustChangePin: false };
    const ownerUser = { id: owner.id, name: "المالك", role: "OWNER" as const, branchId: null, mustChangePin: false };
    const p1 = await queries.loadSnapshotSection(cashierUser, "sales", null, 1);
    expect(p1.items).toHaveLength(1);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = await queries.loadSnapshotSection(cashierUser, "sales", p1.nextCursor, 10);
    const ids = [...p1.items, ...p2.items].map((x) => (x as { id: string }).id);
    expect(new Set(ids).size).toBe(ids.length);
    await expect(queries.loadSnapshotSection(cashierUser, "audit")).rejects.toThrow();
    const audit = await queries.loadSnapshotSection(ownerUser, "audit", null, 5);
    expect(audit.items.length).toBeGreaterThan(0);
    const snap = await queries.loadSnapshot(ownerUser);
    expect(snap.meta.caps.inventory).toBe(400);
    expect(snap.deadLetters).toEqual([]);
  });
});

describe("bootstrap أول مالك", () => {
  it("بيعمل مالك وفروع مرة واحدة وبيرفض التانية والرقم الضعيف", () => {
    const path = `${process.env.TMPDIR ?? process.env.TEMP ?? "/tmp"}/almaleka-bootstrap-test-${process.pid}.db`;
    rmSync(path, { force: true });
    const env = { ...process.env, DATABASE_URL: `file:${path}`, CHECKPOINT_DISABLE: "1" };
    execSync(`"${process.execPath}" node_modules/prisma/build/index.js db push`, { cwd: process.cwd(), env, stdio: "pipe" });
    const run = (pin: string) => execSync(`"${process.execPath}" node_modules/tsx/dist/cli.mjs scripts/bootstrap-owner.ts`, {
      cwd: process.cwd(), stdio: "pipe",
      env: { ...env, BOOTSTRAP_OWNER_NAME: "المالك", BOOTSTRAP_OWNER_CODE: "owner",
        BOOTSTRAP_OWNER_PIN: pin, BOOTSTRAP_BRANCHES: "ميدان المطافي,سيراميك الجارحي" } });
    expect(() => run("123456")).toThrow(); // ضعيف/معروف
    expect(run("481516").toString()).toContain("owner");
    expect(() => run("481516")).toThrow(); // مرة واحدة بس
    rmSync(path, { force: true });
  });
});
