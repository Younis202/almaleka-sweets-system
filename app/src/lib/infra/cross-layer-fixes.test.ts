import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { buildEtaPayload, cairoDateKey, etaItemCode, validateEtaDocument } from "@/lib/domain/growth";
import { balanced, supplierRefundJournal } from "@/lib/domain/accounting";

/** إصلاحات متقاطعة الطبقات: موظفين بصفحات/بحث، حضور يوم فاتت من
 *  الخادم، أكواد ETA صادقة، توكن خصم ما يتحرقش على فشل، استرداد
 *  مورد بعد مرتجع مدفوع، ومرتب أخير لمنتهي الخدمة. */
const DB_PATH = `${process.env.TMPDIR ?? process.env.TEMP ?? "/tmp"}/almaleka-cross-test-${process.pid}.db`;
process.env.DATABASE_URL = `file:${DB_PATH}`;
let db: PrismaClient;
let svc: typeof import("./services");
let queries: typeof import("./queries");
let auth: typeof import("./auth");
let branchId = "", productId = "", ingredientId = "", supplierId = "";
const owner = { id: "", role: "OWNER", branchId: null as string | null };
const manager = { id: "", role: "ADMIN", branchId: null as string | null };
const cashier = { id: "", role: "CASHIER", branchId: "" };
const empPage = async (...args: Parameters<typeof queries.loadSnapshotSection>) =>
  await queries.loadSnapshotSection(...args) as unknown as {
    items: import("@/lib/types").GrowthPayrollEmployeeDTO[];
    nextCursor: string | null; total: number };
const ownerUser = () => ({ id: owner.id, name: "المالك", role: "OWNER" as const,
  branchId: null, mustChangePin: false });

beforeAll(async () => {
  for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true });
  execSync(`"${process.execPath}" node_modules/prisma/build/index.js db push`, { cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: `file:${DB_PATH}`, CHECKPOINT_DISABLE: "1" }, stdio: "pipe" });
  const { makeClient } = await import("./db");
  db = makeClient(`file:${DB_PATH}`);
  svc = await import("./services");
  queries = await import("./queries");
  auth = await import("./auth");
  const branch = await db.branch.create({ data: { code: "matafi", name: "ميدان المطافي" } });
  branchId = branch.id;
  const o = await db.user.create({ data: { name: "المالك", role: "OWNER", pinHash: "x" } });
  const m = await db.user.create({ data: { name: "مدير", role: "ADMIN", pinHash: "x" } });
  const c = await db.user.create({ data: { name: "كاشير", role: "CASHIER", branchId, pinHash: "x" } });
  owner.id = o.id; manager.id = m.id; cashier.id = c.id; cashier.branchId = branchId;
  const cat = await db.category.create({ data: { name: "شرقي" } });
  const product = await db.product.create({ data: { code: "basbousa", name: "بسبوسة",
    categoryId: cat.id, sellBy: "WEIGHT", pricePiasters: 24000, shelfLifeDays: 4 } });
  productId = product.id;
  await db.inventoryBatch.create({ data: { branchId, productId, qtyMilli: 5000,
    unitCostPiasters: 14000, expiresAt: new Date(Date.now() + 3 * 86400_000) } });
  const ing = await db.ingredient.create({ data: { code: "sugar", name: "سكر",
    baseUnit: "KG", costPiastersPerUnit: 10000 } });
  ingredientId = ing.id;
  const supplier = await db.supplier.create({ data: { name: "مورد السكر" } });
  supplierId = supplier.id;
  await svc.openShift(db, cashier, { branchId, openingCashPiasters: 0 });
});
afterAll(async () => { await db.$disconnect(); for (const suf of ["", "-wal", "-shm"]) rmSync(DB_PATH + suf, { force: true }); });

describe("١) موظفين/مرتبات: صفحات وبحث من الخادم فوق سقف ١٠٠", () => {
  it("القسم بيوصل للباقي بالـcursor والبحث، والكاشير ممنوع", async () => {
    await db.employee.createMany({ data: Array.from({ length: 105 }, (_, i) => ({
      code: `bulk-${i + 1}`, name: i === 104 ? "زكي النادر" : `موظف ${i + 1}`,
      role: "عامل", branchId, monthlyPiasters: 600000, restWeekday: 5 })) });
    const first = await empPage(ownerUser(), "employees", null, 100);
    expect(first.items).toHaveLength(100);
    expect(first.total).toBe(105);
    expect(first.nextCursor).toBeTruthy();
    const rest = await empPage(ownerUser(), "employees", first.nextCursor, 100);
    expect(rest.items).toHaveLength(5);
    expect(rest.nextCursor).toBeNull();
    const ids = new Set([...first.items, ...rest.items].map((x) => x.id));
    expect(ids.size).toBe(105);
    const found = await empPage(ownerUser(), "employees", null, 100,
      { q: "النادر" });
    expect(found.total).toBe(1);
    expect(found.items[0].name).toBe("زكي النادر");
    await expect(queries.loadSnapshotSection(
      { id: cashier.id, name: "كاشير", role: "CASHIER", branchId, mustChangePin: false },
      "employees")).rejects.toThrow("للإدارة");
  });
});

describe("٢) حضور يوم فاتت: الحالة الحقيقية من الخادم", () => {
  it("القسم بيرجع حالة اليوم المطلوب ودقائقه، مش فاضي", async () => {
    const emp = await db.employee.create({ data: { code: "past-1", name: "حضور قديم",
      role: "شيف", branchId, monthlyPiasters: 900000, restWeekday: 5,
      hiredAt: new Date(Date.now() - 10 * 86400_000) } });
    const past = cairoDateKey(new Date(Date.now() - 2 * 86400_000));
    await svc.markAttendance(db, owner,
      { employeeId: emp.id, status: "LATE", date: past, lateMinutes: 25, overtimeMinutes: 40 });
    const page = await empPage(ownerUser(), "employees", null, 100,
      { q: "حضور قديم", date: past });
    expect(page.items[0].attendanceStatus).toBe("LATE");
    expect(page.items[0].attendanceLateMinutes).toBe(25);
    expect(page.items[0].attendanceOvertimeMinutes).toBe(40);
    await expect(empPage(ownerUser(), "employees", null, 100,
      { date: "2999-01-01" })).rejects.toThrow("المستقبل");
  });
});

describe("٣) ETA: الكود الداخلي مش GS1", () => {
  const cfg = { taxId: "123456789", branchCode: "0", activityCode: "1071",
    certificateReady: true, governate: "Fayoum", regionCity: "Ibsheway" };
  const doc = { kind: "RECEIPT", internalId: "فاتورة-١", issuedAt: new Date(),
    totalPiasters: 26500, deliveryFeePiasters: 2500,
    lines: [{ description: "بسبوسة", itemCode: "basbousa", unitType: "KGM",
      qtyMilli: 1000, unitPricePiasters: 24000, lineTotalPiasters: 24000 }] };
  it("داخلي بيتركب EGS، وGTIN حقيقي بس هو GS1، والتوصيل EGS", () => {
    expect(etaItemCode(cfg, "basbousa"))
      .toEqual({ itemType: "EGS", itemCode: "EG-123456789-basbousa" });
    expect(etaItemCode(cfg, "5901234123457"))
      .toEqual({ itemType: "GS1", itemCode: "5901234123457" });
    expect(etaItemCode(cfg, "1234567890123").itemType).toBe("EGS"); // رقم تحقق بايظ
    const payload = buildEtaPayload(cfg, doc) as { invoiceLines: { itemType: string; itemCode: string }[] };
    expect(payload.invoiceLines.map((l) => l.itemType)).toEqual(["EGS", "EGS"]);
    expect(payload.invoiceLines[1].itemCode).toBe("EG-123456789-delivery-fee");
  });
  it("من غير اعتماد أكواد على البوابة: QUEUED مش READY", () => {
    const v = validateEtaDocument(cfg, doc);
    expect(v.status).toBe("QUEUED");
    expect(v.error).toContain("اعتماد أكواد الأصناف");
    expect(validateEtaDocument({ ...cfg, itemCodesRegistered: true }, doc).status)
      .toBe("READY");
  });
});

describe("٤) توكن خصم المدير: بيُستهلك بنجاح البيع بس", () => {
  it("فشل مخزون ما بيحرقش الموافقة، والنجاح بيستهلكها مرة واحدة", async () => {
    const payloadHash = "a".repeat(64);
    const token = await auth.createStepUpGrant(cashier.id, "sale-discount",
      manager.id, { payloadHash });
    const grant = await auth.peekStepUpGrant(cashier.id, "sale-discount", token, { payloadHash });
    expect(grant?.approverId).toBe(manager.id);
    const base = { branchId, paymentMethod: "CASH", paidPiasters: 500000,
      clientCreatedAt: new Date().toISOString(), discountBps: 1000,
      discountApproved: true, discountManagerId: manager.id,
      discountGrantId: grant!.grantId };
    await expect(svc.createSale(db, cashier, { ...base, idempotencyKey: "disc-fail",
      lines: [{ productId, qtyMilli: 999000 }] })).rejects.toThrow("المخزون");
    expect((await db.stepUpGrant.findUniqueOrThrow({ where: { id: grant!.grantId } })).usedAt)
      .toBeNull();
    const ok = await svc.createSale(db, cashier, { ...base, idempotencyKey: "disc-ok",
      lines: [{ productId, qtyMilli: 1000 }] });
    expect(ok.sale.discountPiasters).toBeGreaterThan(0);
    expect((await db.stepUpGrant.findUniqueOrThrow({ where: { id: grant!.grantId } })).usedAt)
      .not.toBeNull();
    await expect(svc.createSale(db, cashier, { ...base, idempotencyKey: "disc-again",
      lines: [{ productId, qtyMilli: 1000 }] })).rejects.toThrow("موافقة المدير انتهت");
    expect(await db.sale.count({ where: { idempotencyKey: "disc-again" } })).toBe(0);
  });
});

describe("٥) مورد: مرتجع بعد الدفع = لينا عنده وبيتسترد", () => {
  it("المستحق السالب بيبان receivable وبيتقفل بالاسترداد بقيد متوازن", async () => {
    const purchase = await svc.createPurchase(db, owner, { supplierId, branchId,
      lines: [{ ingredientId, qtyMilli: 10000, unitCostPiasters: 10000 }] });
    await svc.paySupplier(db, owner, { supplierId, amountPiasters: 100000, method: "BANK" });
    await svc.returnPurchase(db, owner, { purchaseId: purchase.id,
      lines: [{ ingredientId, qtyMilli: 3000 }] });
    const snap = await queries.loadSnapshot(ownerUser());
    const bal = snap.ops.supplierBalances.find((b) => b.supplierId === supplierId);
    expect(bal?.duePiasters).toBe(-30000);
    expect(bal?.receivablePiasters).toBe(30000);
    await expect(svc.paySupplier(db, owner,
      { supplierId, amountPiasters: 1000, method: "BANK" })).rejects.toThrow("لينا عنده");
    await expect(svc.refundSupplier(db, owner,
      { supplierId, amountPiasters: 30001, method: "BANK" })).rejects.toThrow("أكبر من اللي لينا");
    const refund = await svc.refundSupplier(db, owner,
      { supplierId, amountPiasters: 20000, method: "BANK", idempotencyKey: "sup-ref-1" });
    const dup = await svc.refundSupplier(db, owner,
      { supplierId, amountPiasters: 20000, method: "BANK", idempotencyKey: "sup-ref-1" });
    expect(dup.id).toBe(refund.id);
    await svc.refundSupplier(db, owner,
      { supplierId, amountPiasters: 10000, method: "BANK", idempotencyKey: "sup-ref-2" });
    const after = await queries.loadSnapshot(ownerUser());
    expect(after.ops.supplierBalances.find((b) => b.supplierId === supplierId)?.duePiasters)
      .toBe(0);
    const journals = await db.journalEntry.findMany(
      { where: { source: "supplier-refund" }, include: { lines: true } });
    expect(journals).toHaveLength(2);
    for (const j of journals)
      expect(j.lines.reduce((a, l) => a + l.debitPiasters - l.creditPiasters, 0)).toBe(0);
    expect(balanced(supplierRefundJournal(1000, "CASH"))).toBe(true);
  });
});

describe("٦) منتهي الخدمة: المرتب الأخير بيبان وبيتصرف", () => {
  it("إنهاء الخدمة بيوقف الحضور/السلف بس، والمستحق بيتصرف ويختفي", async () => {
    const emp = await db.employee.create({ data: { code: "term-1", name: "سايب الشغل",
      role: "سائق", branchId, monthlyPiasters: 900000, restWeekday: 5 } });
    await svc.markAttendance(db, owner,
      { employeeId: emp.id, status: "PRESENT", date: cairoDateKey(new Date()) });
    await svc.terminateEmployee(db, owner, emp.id);
    const snap = await queries.loadSnapshot(ownerUser());
    const row = snap.growth.payroll.employees.find((e) => e.id === emp.id);
    expect(row?.active).toBe(false);
    expect((row?.netPiasters ?? 0) - (row?.paidPiasters ?? 0)).toBeGreaterThan(0);
    expect(snap.growth.payroll.totalDuePiasters)
      .toBeGreaterThanOrEqual((row?.netPiasters ?? 0) - (row?.paidPiasters ?? 0));
    await expect(svc.markAttendance(db, owner, { employeeId: emp.id, status: "PRESENT" }))
      .rejects.toThrow("متوقف");
    await expect(svc.createPayrollAdvance(db, owner,
      { employeeId: emp.id, amountPiasters: 1000 })).rejects.toThrow("متوقف");
    const paid = await svc.payPayroll(db, owner, { employeeId: emp.id, method: "BANK" });
    expect(paid.remainingPiasters).toBe(0);
    const after = await queries.loadSnapshot(ownerUser());
    expect(after.growth.payroll.employees.find((e) => e.id === emp.id)).toBeUndefined();
    const found = await empPage(ownerUser(), "employees", null, 100,
      { q: "سايب الشغل" });
    expect(found.items[0].active).toBe(false);
  });
});
