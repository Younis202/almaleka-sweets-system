import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { generateKeyPairSync, sign } from "node:crypto";
import { canonicalSale, queueHashOf } from "./offline";
import { assertPinPepper, pinPepperWeak, validateDbEnv } from "./db";
import { loginDelayMs, messageVisibleTo } from "./auth";
import * as svc from "./services";

/** إصلاحات تدقيق ٩٧: أوفلاين/pepper/رسايل/تقدم/قفل دخول. */
const DB_PATH = `${process.env.TMPDIR ?? "/tmp"}/almaleka-audit97-test-${process.pid}.db`;
let db: PrismaClient;
let branchId = "", productId = "", keyId = "";
let priv: ReturnType<typeof generateKeyPairSync>["privateKey"];
const owner = { id: "", role: "OWNER", branchId: null as string | null };
const cashier = { id: "", role: "CASHIER", branchId: "" };

const signedSale = (idempotencyKey: string, prevHash: string,
  clientCreatedAt = new Date().toISOString()) => {
  const raw = { idempotencyKey, branchId, paymentMethod: "CASH", paidPiasters: 999999,
    clientCreatedAt, lines: [{ productId, qtyMilli: 500 }],
    deviceKeyId: keyId, prevHash };
  const signature = sign("sha256", Buffer.from(canonicalSale(raw)),
    { key: priv, dsaEncoding: "ieee-p1363" }).toString("base64");
  return { ...raw, signature, queueHash: queueHashOf({ ...raw, signature }) };
};
const head = async () =>
  (await db.deviceKey.findUniqueOrThrow({ where: { id: keyId } })).lastQueueHash;

beforeAll(async () => {
  for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true });
  execSync(`"${process.execPath}" node_modules/prisma/build/index.js db push`,
    { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: `file:${DB_PATH}`, CHECKPOINT_DISABLE: "1" }, stdio: "pipe" });
  const { makeClient } = await import("./db");
  db = makeClient(`file:${DB_PATH}`);
  const branch = await db.branch.create({ data: { code: "matafi", name: "ميدان المطافي" } });
  branchId = branch.id;
  const o = await db.user.create({ data: { name: "المالك", role: "OWNER", pinHash: "x" } });
  const c = await db.user.create({ data: { name: "كاشير", role: "CASHIER", branchId, pinHash: "x" } });
  owner.id = o.id; cashier.id = c.id; cashier.branchId = branchId;
  const cat = await db.category.create({ data: { name: "شرقي" } });
  const product = await db.product.create({ data: { code: "basbousa", name: "بسبوسة",
    categoryId: cat.id, sellBy: "WEIGHT", pricePiasters: 20000, shelfLifeDays: 4 } });
  productId = product.id;
  await db.inventoryBatch.create({ data: { branchId, productId, qtyMilli: 100000,
    unitCostPiasters: 12000, expiresAt: new Date(Date.now() + 86400_000) } });
  const kp = generateKeyPairSync("ec", { namedCurve: "P-256" });
  priv = kp.privateKey;
  const key = await db.deviceKey.create({ data: { userId: cashier.id,
    publicJwk: JSON.stringify(kp.publicKey.export({ format: "jwk" })) } });
  keyId = key.id;
  await svc.openShift(db, cashier, { branchId, openingCashPiasters: 0 });
});
afterAll(async () => {
  await db.$disconnect();
  for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true });
});

describe("أوفلاين ٩٧", () => {
  it("ترتيب السلسلة بيغلب ساعة جهاز مقلوبة، والتقدم جوه بيعها", async () => {
    const a = signedSale("a97-a", "GENESIS", new Date(Date.now() - 3600_000).toISOString());
    // ساعة الجهاز رجعت لورا: b أقدم بالساعة لكنها بعد a في السلسلة
    const b = signedSale("a97-b", a.queueHash, new Date(Date.now() - 7200_000).toISOString());
    const res = await svc.syncOfflineSales(db, cashier, [b, a] as never);
    expect(res.map((r) => r.ok)).toEqual([true, true]);
    expect(await head()).toBe(b.queueHash);
    // إعادة نفس الدفعة: مكررة آمنة والسلسلة ثابتة عند الرأس
    const again = await svc.syncOfflineSales(db, cashier, [a, b] as never);
    expect(again.every((r) => r.ok && r.duplicate)).toBe(true);
    expect(await head()).toBe(b.queueHash);
  });
  it("قمامة من غير توقيع: رفض من غير dead-letter ولا تقدم سلسلة", async () => {
    const before = await head();
    const garbage = { idempotencyKey: "a97-garbage", branchId, paymentMethod: "CASH",
      paidPiasters: 1000, clientCreatedAt: new Date().toISOString(),
      lines: [{ productId, qtyMilli: 500 }] };
    const res = await svc.syncOfflineSales(db, cashier, [garbage] as never);
    expect(res[0].ok).toBe(false);
    expect(res[0].deadLetter).toBeUndefined();
    expect(await db.syncDeadLetter.findUnique({ where: { idempotencyKey: "a97-garbage" } })).toBeNull();
    expect(await head()).toBe(before);
  });
  it("خطأ خام ما بيتسربش للجهاز", () => {
    expect(svc.safeSyncError(new Error("PrismaClientKnownRequestError: Unique constraint failed")))
      .not.toMatch(/Prisma|constraint/);
    expect(svc.safeSyncError(new Error("المخزون مش كفاية"))).toBe("المخزون مش كفاية");
  });
  it("orderByChain مستقر وبيحترم الروابط", () => {
    const q = [
      { deviceKeyId: "k", prevHash: "h2", queueHash: "h3" },
      { deviceKeyId: "k", prevHash: "GENESIS", queueHash: "h1" },
      { deviceKeyId: "k", prevHash: "h1", queueHash: "h2" },
    ];
    expect(svc.orderByChain(q).map((x) => x.queueHash)).toEqual(["h1", "h2", "h3"]);
  });
});

describe("pepper ٩٧", () => {
  const prod = (extra: Record<string, string>) =>
    ({ NODE_ENV: "production", DATABASE_URL: "file:/tmp/x.db", ...extra }) as NodeJS.ProcessEnv;
  it("إنتاج بـpepper ناقص/افتراضي/ضعيف = فشل صريح", () => {
    expect(() => validateDbEnv(prod({}))).toThrow(/PIN_PEPPER/);
    expect(() => validateDbEnv(prod({ ALMALEKA_PIN_PEPPER: "almaleka-local-pepper-set-env-in-prod" }))).toThrow(/PIN_PEPPER/);
    expect(() => validateDbEnv(prod({ ALMALEKA_PIN_PEPPER: "aaaaaaaaaaaaaaaaaaaa" }))).toThrow(/PIN_PEPPER/);
    expect(() => assertPinPepper(prod({ ALMALEKA_PIN_PEPPER: "short" }))).toThrow(/PIN_PEPPER/);
  });
  it("pepper قوي يعدي، وdev/demo/بناء ما يتكسروش", () => {
    expect(() => validateDbEnv(prod({ ALMALEKA_PIN_PEPPER: "x9f2-random-secret-42-chars-long!!" }))).not.toThrow();
    expect(() => validateDbEnv({ NODE_ENV: "development" } as NodeJS.ProcessEnv)).not.toThrow();
    expect(() => validateDbEnv(prod({ ALMALEKA_DEMO_MODE: "1" }))).not.toThrow();
    expect(() => validateDbEnv(prod({ NEXT_PHASE: "phase-production-build" }))).not.toThrow();
    expect(pinPepperWeak(undefined)).toBe(true);
  });
});

describe("رسايل ٩٧: مصدر رؤية واحد", () => {
  const mgmt = { channel: "MANAGEMENT", branchId: "b1", assigneeId: null, createdById: "someone" };
  it("كاشير الفرع ما يشوفش MANAGEMENT مربوطة بفرعه", () => {
    expect(messageVisibleTo({ id: "c1", role: "CASHIER", branchId: "b1" }, mgmt)).toBe(false);
    expect(messageVisibleTo({ id: "a1", role: "ADMIN", branchId: "b1" }, mgmt)).toBe(true);
    expect(messageVisibleTo({ id: "a2", role: "ADMIN", branchId: "b2" }, mgmt)).toBe(false);
    expect(messageVisibleTo({ id: "o1", role: "OWNER", branchId: null }, mgmt)).toBe(true);
    expect(messageVisibleTo({ id: "c1", role: "CASHIER", branchId: "b1" },
      { ...mgmt, assigneeId: "c1" })).toBe(true);
    expect(messageVisibleTo({ id: "f1", role: "FACTORY", branchId: "b1" },
      { channel: "FACTORY", branchId: null, assigneeId: null, createdById: "x" })).toBe(true);
    expect(messageVisibleTo({ id: "c1", role: "CASHIER", branchId: "b1" },
      { channel: "BRANCH", branchId: "b2", assigneeId: null, createdById: "x" })).toBe(false);
  });
});

describe("تقدم ٩٧: حالة متوقعة وعدم تكرار", () => {
  it("توصيل: دبل كليك بنفس الحالة/المفتاح ما بيقدمش خطوتين", async () => {
    const del = await svc.createDeliveryOrder(db, cashier, { branchId,
      customerName: "زبون", phone: "01000000001", address: "شارع واضح طويل",
      lines: [{ productId, qtyMilli: 1000 }], idempotencyKey: "a97-del" });
    const first = await svc.advanceDeliveryOrder(db, cashier, del.order.id,
      { expectedStatus: "NEW", idempotencyKey: "a97-adv-1" });
    expect(first.status).toBe("PREPARING");
    const dup = await svc.advanceDeliveryOrder(db, cashier, del.order.id,
      { expectedStatus: "NEW", idempotencyKey: "a97-adv-1" });
    expect(dup.status).toBe("PREPARING"); // نفس النتيجة، مش OUT
    await expect(svc.advanceDeliveryOrder(db, cashier, del.order.id,
      { expectedStatus: "NEW", idempotencyKey: "a97-adv-2" })).rejects.toThrow(/اتقدّم أصلًا/);
  });
  it("تورتة: نفس الحماية", async () => {
    const cake = await svc.createCakeOrder(db, cashier, { customerName: "زبون",
      customerPhone: "01000000002", description: "شوكولاتة", branchId,
      pickupAt: new Date(Date.now() + 86400_000), totalPiasters: 50000, depositPiasters: 10000,
      idempotencyKey: "a97-cake" });
    const first = await svc.advanceCakeOrder(db, cashier, cake.id,
      { expectedStatus: "NEW", idempotencyKey: "a97-cake-adv" });
    expect(first.status).toBe("PREP");
    const dup = await svc.advanceCakeOrder(db, cashier, cake.id,
      { expectedStatus: "NEW", idempotencyKey: "a97-cake-adv" });
    expect(dup.status).toBe("PREP");
    await expect(svc.advanceCakeOrder(db, cashier, cake.id,
      { expectedStatus: "NEW" })).rejects.toThrow(/اتقدّم أصلًا/);
  });
});

describe("قفل دخول تصاعدي ٩٧", () => {
  it("التأخير بيضاعف بسقف، ومفيش قفل صلب عند ٥", () => {
    expect(loginDelayMs(5)).toBe(0);
    expect(loginDelayMs(8)).toBe(1000);
    expect(loginDelayMs(10)).toBe(4000);
    expect(loginDelayMs(30)).toBe(15000);
  });
});
