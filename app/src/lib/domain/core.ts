/** دومين الملكة — حسابات نقية قابلة للاختبار.
 *  الفلوس قرش صحيح، الكميات qtyMilli (ألف من وحدة البيع/الأساس). */

/** SHA-256 نقي (من غير node:crypto) عشان core يفضل صالح للمتصفح:
 *  الواجهة بتحسب بصمة موافقة المدير بنفس الدالة اللي الخادم بيصرف
 *  بيها التوكن، وسلسلة التدقيق بنفس البصمة — نتيجة مطابقة لبصمة
 *  Node القياسية على نفس النص UTF-8 بالحرف (مثبتة باختبار ضد
 *  node:crypto في core.test.ts). */
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 4, bitLen >>> 0);
  view.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000));
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let block = 0; block < padded.length; block += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(block + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + s1 + ch + SHA256_K[i] + w[i]) | 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}

export type Role = "OWNER" | "ADMIN" | "FACTORY" | "CASHIER";
export const ROLES: Role[] = ["OWNER", "ADMIN", "FACTORY", "CASHIER"];
export const ROLE_LABEL: Record<Role, string> = {
  OWNER: "المالك", ADMIN: "مدير", FACTORY: "المصنع", CASHIER: "كاشير",
};

export type Permission =
  | "sale.create" | "production.create" | "transfer.create" | "transfer.approve"
  | "transfer.receive" | "cake.create" | "cake.advance" | "cake.collect"
  | "shift.open" | "shift.close" | "inventory.adjust" | "inventory.waste"
  | "settings.manage" | "users.manage" | "reports.view" | "expense.create"
  | "purchase.create" | "product.manage" | "sale.discount" | "sale.return" | "invoice.hold" | "cake.cancel" | "supplier.pay"
  | "attendance.mark" | "payroll.pay" | "delivery.create" | "delivery.advance" | "loyalty.redeem" | "eta.manage"
  | "delivery.cancel" | "employee.manage" | "payroll.advance" | "ingredient.manage" | "customer.create";

const MATRIX: Record<Role, Permission[] | "*"> = {
  OWNER: "*",
  ADMIN: [
    "sale.create", "production.create", "transfer.create", "transfer.approve",
    "transfer.receive", "cake.create", "cake.advance", "cake.collect",
    "shift.open", "shift.close", "inventory.adjust", "inventory.waste",
    "settings.manage", "users.manage", "reports.view", "expense.create", "purchase.create", "product.manage", "sale.discount", "sale.return", "invoice.hold", "cake.cancel", "supplier.pay",
    "attendance.mark", "payroll.pay", "delivery.create", "delivery.advance", "loyalty.redeem", "eta.manage",
    "delivery.cancel", "employee.manage", "payroll.advance", "ingredient.manage", "customer.create",
  ],
  FACTORY: ["production.create", "transfer.create", "transfer.receive", "inventory.waste", "inventory.adjust", "cake.advance", "purchase.create", "expense.create"],
  CASHIER: ["sale.create", "cake.create", "cake.advance", "cake.collect", "cake.cancel", "shift.open", "shift.close", "transfer.create", "transfer.receive", "inventory.waste", "expense.create", "sale.discount", "sale.return", "invoice.hold", "delivery.create", "delivery.advance", "loyalty.redeem", "delivery.cancel", "customer.create"],
};

export function can(role: string, perm: Permission): boolean {
  const m = MATRIX[role as Role];
  if (!m) return false;
  return m === "*" || m.includes(perm);
}
/** المدير يدير الموظفين اللي تحته بس (كاشير/مصنع) — المالك والمديرين من المالك بس. */
export function canManageUser(actorRole: string, targetRole: string): boolean {
  if (actorRole === "OWNER") return true;
  if (actorRole === "ADMIN") return targetRole === "CASHIER" || targetRole === "FACTORY";
  return false;
}
export function assertCan(role: string, perm: Permission): void {
  if (!can(role, perm)) throw new Error("العملية دي مش من صلاحياتك");
}

/** بوابة الرقم المؤقت: شغالة في الإنتاج، وبتتلغي بس بوضع تجريبي صريح. */
export function pinGateRequired(env: { [k: string]: string | undefined }, mustChangePin: boolean): boolean {
  if (!mustChangePin) return false;
  return env.ALMALEKA_DEMO_MODE !== "1";
}

/* ---------------- تكلفة الوصفة والتشغيلة ---------------- */
export interface RecipeCostInput {
  lines: { qtyMilli: number; costPiastersPerUnit: number }[];
  labourPiasters: number; packagingPiasters: number; overheadPiasters: number;
  yieldQtyMilli: number;
}
export function lineCostPiasters(qtyMilli: number, costPerUnitPiasters: number): number {
  return Math.round((qtyMilli / 1000) * costPerUnitPiasters);
}
export function recipeBatchCost(r: RecipeCostInput) {
  const ingredientCost = r.lines.reduce((a, l) => a + lineCostPiasters(l.qtyMilli, l.costPiastersPerUnit), 0);
  const total = ingredientCost + r.labourPiasters + r.packagingPiasters + r.overheadPiasters;
  const unitCost = r.yieldQtyMilli > 0 ? Math.round((total * 1000) / r.yieldQtyMilli) : 0;
  return { ingredientCost, total, unitCost };
}
export function marginPct(pricePiasters: number, unitCostPiasters: number): number {
  if (pricePiasters <= 0) return 0;
  return ((pricePiasters - unitCostPiasters) / pricePiasters) * 100;
}
/** نتيجة تشغيلة فعلية: هالك٪ وتكلفة الوحدة بعد الهالك (الفعلي هو المقام). */
export function productionResult(input: {
  expectedQtyMilli: number; actualQtyMilli: number; totalCostPiasters: number;
}) {
  const wasteQtyMilli = Math.max(0, input.expectedQtyMilli - input.actualQtyMilli);
  const wastePct = input.expectedQtyMilli > 0 ? (wasteQtyMilli / input.expectedQtyMilli) * 100 : 0;
  const unitCostPiasters = input.actualQtyMilli > 0
    ? Math.round((input.totalCostPiasters * 1000) / input.actualQtyMilli) : 0;
  return { wasteQtyMilli, wastePct, unitCostPiasters };
}

/* ---------------- FEFO ---------------- */
export interface FefoBatch { id: string; qtyMilli: number; expiresAt: Date | null; unitCostPiasters: number }
export interface FefoAllocation { batchId: string; qtyMilli: number; costPiasters: number }
/** خصم الأقرب انتهاءً أولًا. بيرمي لو المخزون مش كفاية — البيع ما بيخترعش مخزون. */
export function allocateFefo(batches: FefoBatch[], needQtyMilli: number): FefoAllocation[] {
  if (needQtyMilli <= 0) throw new Error("الكمية لازم تكون أكبر من صفر");
  const sorted = [...batches]
    .filter((b) => b.qtyMilli > 0)
    .sort((a, b) => {
      const ea = a.expiresAt ? a.expiresAt.getTime() : Number.POSITIVE_INFINITY;
      const eb = b.expiresAt ? b.expiresAt.getTime() : Number.POSITIVE_INFINITY;
      return ea - eb;
    });
  const available = sorted.reduce((a, b) => a + b.qtyMilli, 0);
  if (available < needQtyMilli) throw new Error("المخزون مش كفاية للكمية دي");
  const out: FefoAllocation[] = [];
  let left = needQtyMilli;
  for (const b of sorted) {
    if (left <= 0) break;
    const take = Math.min(b.qtyMilli, left);
    out.push({ batchId: b.id, qtyMilli: take, costPiasters: lineCostPiasters(take, b.unitCostPiasters) });
    left -= take;
  }
  return out;
}

/* ---------------- البيع ---------------- */
export interface SaleLineInput { productId: string; qtyMilli: number; unitPricePiasters: number }
export function saleTotals(lines: SaleLineInput[], paidPiasters: number) {
  const computed = lines.map((l) => ({
    ...l,
    lineTotalPiasters: Math.round((l.qtyMilli / 1000) * l.unitPricePiasters),
  }));
  const totalPiasters = computed.reduce((a, l) => a + l.lineTotalPiasters, 0);
  return {
    lines: computed,
    totalPiasters,
    changePiasters: Math.max(0, paidPiasters - totalPiasters),
    underpaid: paidPiasters > 0 && paidPiasters < totalPiasters,
  };
}

/* ---------------- عربون التورتة: التزام مش إيراد ---------------- */
export function cakeMoney(input: { totalPiasters: number; depositPiasters: number; collectedPiasters: number; status: string }) {
  const balancePiasters = Math.max(0, input.totalPiasters - input.depositPiasters - input.collectedPiasters);
  const open = input.status !== "DELIVERED" && input.status !== "CANCELLED";
  return {
    balancePiasters,
    // العربون التزام على المحل لحد ما التورتة تتسلم؛ بعد التسليم بيبقى إيراد.
    depositLiabilityPiasters: open ? input.depositPiasters : 0,
    recognizedRevenuePiasters: input.status === "DELIVERED"
      ? input.depositPiasters + input.collectedPiasters : 0,
  };
}

/* ---------------- الوردية: عدّ أعمى وفرق ---------------- */
export function shiftVariance(input: {
  openingCashPiasters: number; cashSalesPiasters: number; cashCollectedPiasters?: number;
  countedCashPiasters: number;
}) {
  const expectedCashPiasters =
    input.openingCashPiasters + input.cashSalesPiasters + (input.cashCollectedPiasters ?? 0);
  return {
    expectedCashPiasters,
    variancePiasters: input.countedCashPiasters - expectedCashPiasters,
  };
}

/* ---------------- سلسلة التدقيق ---------------- */
export interface AuditHashInput {
  seq: number; prevHash: string; actorId: string | null; action: string;
  entity: string; entityId: string | null; summary: string; createdAt: Date;
}
export function auditHash(i: AuditHashInput): string {
  const payload = JSON.stringify([
    1, i.seq, i.prevHash, i.actorId ?? "", i.action, i.entity,
    i.entityId ?? "", i.summary, i.createdAt.toISOString(),
  ]);
  return sha256Hex(payload);
}
export interface AuditRow extends AuditHashInput { hash: string }
export function verifyAuditChain(events: AuditRow[]) {
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const expectedPrev = i === 0 ? "GENESIS" : events[i - 1].hash;
    if (ev.prevHash !== expectedPrev || ev.seq !== i + 1 || auditHash(ev) !== ev.hash) {
      return { ok: false, verified: i, firstBadIndex: i as number | null };
    }
  }
  return { ok: true, verified: events.length, firstBadIndex: null as number | null };
}

/* ---------------- طابور الأوفلاين ---------------- */
export interface QueuedSale {
  idempotencyKey: string; branchId: string; paymentMethod: string;
  paidPiasters: number; clientCreatedAt: string;
  discountBps?: number; discountApproved?: boolean; discountManagerId?: string;
  markdownBps?: number; markdownReason?: string;
  customerId?: string; heldInvoiceId?: string;
  payments?: { method: string; amountPiasters: number }[];
  lines: { productId: string; qtyMilli: number; unitPricePiasters?: number }[];
  deviceKeyId?: string; prevHash?: string; queueHash?: string; signature?: string; queuedBy?: string;
}
/** النص القانوني v2 لتوقيع فاتورة الأوفلاين — مصدر واحد للجهاز والخادم.
 *  بيغطي كل حقل مؤثر (عميل، معلقة، خصم وموافقه، جهاز، مين عملها)
 *  عشان تعديل أي حقل في الطابور يكسر التوقيع والبصمة. */
export function canonicalSaleText(s: QueuedSale): string {
  const lines = [...s.lines]
    .sort((a, b) => a.productId.localeCompare(b.productId) || a.qtyMilli - b.qtyMilli)
    .map((l) => `${l.productId}:${l.qtyMilli}:${l.unitPricePiasters ?? ""}`).join(",");
  const payments = [...(s.payments ?? [])].sort((a, b) => a.method.localeCompare(b.method))
    .map((x) => `${x.method}:${x.amountPiasters}`).join(",");
  return ["v2", s.idempotencyKey, s.branchId, s.paymentMethod, s.paidPiasters,
    s.clientCreatedAt, lines, s.prevHash ?? "GENESIS", s.discountBps ?? 0, payments,
    s.customerId ?? "", s.discountApproved ? "1" : "0", s.discountManagerId ?? "",
    s.deviceKeyId ?? "", s.queuedBy ?? "", s.heldInvoiceId ?? "",
    s.markdownBps ?? 0, s.markdownReason ?? ""].join("|");
}
/** دمج الطابور: نفس المفتاح ما يتكررش، والأقدم يتبعت الأول. */
export function enqueueSale(queue: QueuedSale[], sale: QueuedSale): QueuedSale[] {
  if (queue.some((q) => q.idempotencyKey === sale.idempotencyKey)) return queue;
  return [...queue, sale].sort((a, b) => a.clientCreatedAt.localeCompare(b.clientCreatedAt));
}
export function dequeueSales(queue: QueuedSale[], doneKeys: string[]): QueuedSale[] {
  const done = new Set(doneKeys);
  return queue.filter((q) => !done.has(q.idempotencyKey));
}

/* ---------------- خصم / دفع مقسم / مرتجع ---------------- */
export const DISCOUNT_CAP_BPS: Record<string, number> = { CASHIER: 500, ADMIN: 1500, OWNER: 5000, FACTORY: 0 };
export function discountFor(subtotalPiasters: number, discountBps = 0) {
  if (!Number.isInteger(discountBps) || discountBps < 0 || discountBps > 5000) throw new Error("نسبة الخصم مش سليمة");
  const discountPiasters = Math.round(subtotalPiasters * discountBps / 10000);
  return { discountPiasters, totalPiasters: subtotalPiasters - discountPiasters };
}
export function assertDiscountAllowed(role: string, discountBps = 0, managerApproved = false) {
  if (!discountBps) return;
  if (!can(role, "sale.discount")) throw new Error("الخصم مش من صلاحياتك");
  const cap = DISCOUNT_CAP_BPS[role] ?? 0;
  if (discountBps > cap && !managerApproved) throw new Error("الخصم ده أكبر من حدك — محتاج رقم المدير السري");
  if (discountBps > 5000) throw new Error("الخصم أكبر من المسموح");
}
export function validateSplit(totalPiasters: number, payments: {method:string;amountPiasters:number}[], paidPiasters: number) {
  const methods = new Set(["CASH","CARD","WALLET","CREDIT"]);
  if (!payments.length || payments.length > 4) throw new Error("الدفعات مش سليمة");
  const seen = new Set<string>();
  for (const p of payments) {
    if (!methods.has(p.method) || seen.has(p.method) || !Number.isInteger(p.amountPiasters) || p.amountPiasters <= 0)
      throw new Error("دفعة مش سليمة");
    seen.add(p.method);
  }
  const applied = payments.reduce((a,p)=>a+p.amountPiasters,0);
  if (applied !== totalPiasters) throw new Error("مجموع الدفعات لازم يساوي الإجمالي بالظبط");
  const cash = payments.find(p=>p.method==="CASH")?.amountPiasters ?? 0;
  if (paidPiasters < cash) throw new Error("المستلم الكاش أقل من دفعة الكاش");
  return { cashPiasters: cash, changePiasters: paidPiasters - cash };
}
/** قيمة مرتجع جزئي متناسبة مع صافي الفاتورة بعد الخصم. */
export function returnAmount(lineTotalPiasters:number, qtyMilli:number, soldQtyMilli:number, subtotalPiasters:number, discountPiasters:number) {
  const gross = Math.round(lineTotalPiasters * qtyMilli / soldQtyMilli);
  const netRatio = subtotalPiasters > 0 ? (subtotalPiasters - discountPiasters) / subtotalPiasters : 1;
  return Math.round(gross * netRatio);
}

/* ---------------- حدود الكاشير: فوقها موافقة مدير (مش هو) ---------------- */
export const CASHIER_CAPS = {
  expensePiasters: 20000,      // مصروف فوق ٢٠٠ جنيه
  wasteCostPiasters: 20000,    // هالك بتكلفة فوق ٢٠٠ جنيه
  returnTotalPiasters: 50000,  // مرتجع فوق ٥٠٠ جنيه
} as const;
export function cashierNeedsManager(role: string, amountPiasters: number, capPiasters: number): boolean {
  return role === "CASHIER" && amountPiasters > capPiasters;
}

/* ---------------- حدود وتحقق موحّدة ---------------- */
export const MAX_MONEY_PIASTERS = 1_000_000_000; // ١٠ مليون جنيه للعملية الواحدة
export const MAX_QTY_MILLI = 10_000_000; // ١٠ آلاف وحدة
export const MAX_POINTS = 10_000_000;
export function assertMoney(n: number, msg = "المبلغ مش سليم", allowZero = false): void {
  if (!Number.isInteger(n) || n < (allowZero ? 0 : 1) || n > MAX_MONEY_PIASTERS) throw new Error(msg);
}
export function assertQty(n: number, msg = "الكمية مش سليمة"): void {
  if (!Number.isInteger(n) || n <= 0 || n > MAX_QTY_MILLI) throw new Error(msg);
}
export function assertText(v: unknown, max: number, msg: string, min = 1): string {
  if (typeof v !== "string") throw new Error(msg);
  const t = v.trim();
  if (t.length < min || t.length > max) throw new Error(msg);
  return t;
}
/** قطعة/علبة/بيضة ما بتتجزأش: الكمية لازم وحدات كاملة ×١٠٠٠. */
export function assertWholeUnits(sellByOrUnit: string, qtyMilli: number, what = "الصنف"): void {
  if (["PIECE", "BOX"].includes(sellByOrUnit) && qtyMilli % 1000 !== 0)
    throw new Error(`${what} بيتباع بالقطعة/العلبة — الكمية لازم وحدات كاملة`);
}
/** تطبيع اسم عربي لكشف التكرار: همزات وتاء مربوطة وتشكيل ومسافات. */
export function normalizeName(name: string): string {
  return name.normalize("NFKC").trim().toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[إأآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/\s+/g, " ");
}
/** تاريخ حقيقي مش ٣١ فبراير: YYYY-MM-DD صالح تقويميًا. */
export function isRealDateKey(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}
export function isRealPeriodKey(s: string): boolean {
  const m = /^(\d{4})-(\d{2})$/.exec(s);
  return !!m && Number(m[1]) >= 2020 && Number(m[1]) <= 2100 && Number(m[2]) >= 1 && Number(m[2]) <= 12;
}

/* ---------------- حدود كل دور (مش الكاشير بس) ---------------- */
export interface RoleCaps { expensePiasters: number; wasteCostPiasters: number;
  returnTotalPiasters: number; adjustValuePiasters: number; purchaseTotalPiasters: number }
export const ROLE_CAPS: Record<string, RoleCaps> = {
  CASHIER: { expensePiasters: 20000, wasteCostPiasters: 20000, returnTotalPiasters: 50000,
    adjustValuePiasters: 0, purchaseTotalPiasters: 0 },
  FACTORY: { expensePiasters: 20000, wasteCostPiasters: 50000, returnTotalPiasters: 0,
    adjustValuePiasters: 50000, purchaseTotalPiasters: 500000 },
  ADMIN: { expensePiasters: 200000, wasteCostPiasters: 200000, returnTotalPiasters: 500000,
    adjustValuePiasters: 200000, purchaseTotalPiasters: 2000000 },
  OWNER: { expensePiasters: Infinity, wasteCostPiasters: Infinity, returnTotalPiasters: Infinity,
    adjustValuePiasters: Infinity, purchaseTotalPiasters: Infinity },
};
export function roleCap(role: string, kind: keyof RoleCaps): number {
  return ROLE_CAPS[role]?.[kind] ?? 0;
}

/* ---------------- مرتجع تراكمي: التقريب ما يسرقش قرش ---------------- */
/** إجمالي اللي يرجع لحد كمية تراكمية — المرتجع الجزئي التاني بياخد
 *  الفرق بين التراكميين، فمجموع الأجزاء = الكل بالظبط. */
export function cumulativeReturnAmount(lineTotalPiasters: number, cumulativeQtyMilli: number,
  soldQtyMilli: number, subtotalPiasters: number, discountPiasters: number): number {
  if (cumulativeQtyMilli >= soldQtyMilli)
    return returnAmount(lineTotalPiasters, soldQtyMilli, soldQtyMilli, subtotalPiasters, discountPiasters);
  return returnAmount(lineTotalPiasters, cumulativeQtyMilli, soldQtyMilli, subtotalPiasters, discountPiasters);
}
export function cumulativeReturnCost(lineCostPiasters: number, cumulativeQtyMilli: number,
  soldQtyMilli: number): number {
  if (cumulativeQtyMilli >= soldQtyMilli) return lineCostPiasters;
  return Math.round((lineCostPiasters * cumulativeQtyMilli) / soldQtyMilli);
}

/* ---------------- بصمة موافقة المدير ----------------
 * موافقة المدير برقمه لازم تتربط بالعملية نفسها: نوعها ومبلغها
 * وكميتها وكل حقل مؤثر فيها — توكن اتعمل لهالك كيلو ما يتصرفش
 * على هالك عشرة، وتوكن إيداع درج ما يبقاش مسحوبات. الواجهة
 * بتحسب نفس البصمة دي وقت إدخال رقم المدير (verifyManagerPinAction)
 * والخادم بيحسبها من مدخلات العملية وقت الصرف؛ أي اختلاف = رفض.
 * الترتيب ثابت (مفاتيح مرتبة) عشان نفس المحتوى يطلع نفس البصمة. */
export type ManagerApprovalParts = Record<string, unknown>;
function stableApprovalText(v: unknown): string {
  if (v === undefined || v === null) return "null";
  if (Array.isArray(v)) return `[${v.map(stableApprovalText).join(",")}]`;
  if (typeof v === "object") {
    const entries = Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${stableApprovalText(x)}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}
export function managerApprovalHash(kind: string, parts: ManagerApprovalParts): string {
  return sha256Hex(`manager-approve:v1|${kind}|${stableApprovalText(parts)}`);
}
