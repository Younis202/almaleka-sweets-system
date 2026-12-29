import { createHash } from "node:crypto";

/** دومين النمو — حسابات نقية: مرتبات وحضور، توصيل، ولاء، ومستندات ETA.
 *  الفلوس قرش صحيح. مفيش هنا أي ادعاء إرسال لـETA: الـpayload والـhash
 *  بيتحضّروا ويتتحقق منهم محليًا، والإرسال الفعلي محتاج بيانات اعتماد
 *  وشهادة توقيع مش مربوطة لسه. */

/* ---------------- مرتبات وحضور ---------------- */
export const ATTENDANCE_STATUSES = ["PRESENT", "ABSENT", "LATE", "LEAVE"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

/** أيام العمل المجدولة في شهر: كل الأيام ما عدا يوم الراحة الأسبوعي. */
export function scheduledDaysInMonth(periodKey: string, restWeekday: number): number {
  const [y, m] = periodKey.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) throw new Error("فترة المرتب مش سليمة");
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let count = 0;
  for (let d = 1; d <= days; d++)
    if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() !== restWeekday) count++;
  return count;
}

export interface PayrollInput {
  monthlyPiasters: number;
  /** أيام مدفوعة لحد دلوقتي: حاضر + متأخر + إجازة مدفوعة */
  paidDays: number;
  absentDays: number;
  lateMinutes: number;
  overtimeMinutes: number;
  advancesPiasters: number;
  scheduledDays: number; // أيام عمل الشهر كله (من غير الراحة الأسبوعية)
}
export interface PayrollResult {
  earnedPiasters: number;
  lateDeductionPiasters: number;
  overtimePiasters: number;
  netPiasters: number;
}
/** الصافي المستحق لحد دلوقتي في الفترة:
 *  الأساسي بنسبة الأيام المدفوعة من أيام عمل الشهر، ناقص خصم التأخير
 *  (بسعر الدقيقة من أجر ٣٠ يوم × ٨ ساعات)، زائد الإضافي بساعة ونص،
 *  ناقص السلف. الغياب بيقلل النسبة نفسها — مفيش خصم مزدوج. */
export function payrollNet(i: PayrollInput): PayrollResult {
  if (!Number.isInteger(i.monthlyPiasters) || i.monthlyPiasters < 0)
    throw new Error("المرتب الأساسي مش سليم");
  const scheduled = Math.max(1, i.scheduledDays);
  const paidDays = Math.min(Math.max(0, i.paidDays), scheduled);
  const earnedPiasters = Math.round((i.monthlyPiasters * paidDays) / scheduled);
  const minuteRate = i.monthlyPiasters / (30 * 8 * 60);
  const lateDeductionPiasters = Math.round(Math.max(0, i.lateMinutes) * minuteRate);
  const overtimePiasters = Math.round(Math.max(0, i.overtimeMinutes) * minuteRate * 1.5);
  const netPiasters = Math.max(
    0, earnedPiasters - lateDeductionPiasters + overtimePiasters - Math.max(0, i.advancesPiasters));
  return { earnedPiasters, lateDeductionPiasters, overtimePiasters, netPiasters };
}

/** جزء السلفة اللي بيتقفل مع دفعة مرتب: كله لو الدفعة بتكمل الصافي،
 *  ونسبة منها لو جزئية — عشان مصروف المرتبات يطابق الكاش الخارج كله. */
export function advanceClearFor(amountPiasters: number, remainingPiasters: number, advancesPiasters: number): number {
  if (amountPiasters <= 0 || advancesPiasters <= 0) return 0;
  if (remainingPiasters <= 0 || amountPiasters >= remainingPiasters) return advancesPiasters;
  return Math.round((advancesPiasters * amountPiasters) / remainingPiasters);
}

/* ---------------- توصيل وأونلاين ---------------- */
export const DELIVERY_STATUSES = ["NEW", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"] as const;
export const DELIVERY_NEXT: Record<string, string | null> = {
  NEW: "PREPARING", PREPARING: "OUT_FOR_DELIVERY", OUT_FOR_DELIVERY: "DELIVERED",
  DELIVERED: null, CANCELLED: null,
};
export const DELIVERY_OPEN = ["NEW", "PREPARING", "OUT_FOR_DELIVERY"] as const;

/* ---------------- ولاء ---------------- */
/** نقطة لكل ١٠ جنيهات شراء، والنقطة بـ٥٠ قرش عند الاستبدال (٥٪ رجوع). */
export const LOYALTY_EARN_PER_PIASTERS = 1000;
export const LOYALTY_POINT_VALUE_PIASTERS = 50;
export const pointsForSpend = (totalPiasters: number) =>
  Math.max(0, Math.floor(totalPiasters / LOYALTY_EARN_PER_PIASTERS));
export const pointsValuePiasters = (points: number) =>
  Math.max(0, Math.floor(points)) * LOYALTY_POINT_VALUE_PIASTERS;

/* ---------------- ETA: payload وحhash وتحقق محلي ---------------- */
export interface EtaConfig {
  taxId: string | null;
  branchCode: string | null;
  activityCode: string | null;
  certificateReady: boolean;
}
export interface EtaLineInput {
  description: string;
  itemCode: string;
  unitType: string; // EA قطعة | KGM كيلو | ...
  qtyMilli: number;
  unitPricePiasters: number;
  lineTotalPiasters: number;
}
export interface EtaDocumentInput {
  kind: string; // RECEIPT | INVOICE | CREDIT_NOTE
  internalId: string;
  issuedAt: Date;
  totalPiasters: number;
  discountPiasters?: number;
  deliveryFeePiasters?: number;
  receiverName?: string | null;
  receiverTaxId?: string | null;
  lines: EtaLineInput[];
}
const egp = (piasters: number) => Math.round(piasters) / 100;

/** جسم مستند ETA (فاتورة/إيصال إلكتروني) من بيانات البيع الحقيقية.
 *  ده تحضير محلي بصيغة المصلحة — مش إرسال ومش اعتماد. */
export function buildEtaPayload(cfg: EtaConfig, doc: EtaDocumentInput) {
  const isReceipt = doc.kind === "RECEIPT";
  const lines = doc.lines.map((l) => ({
    description: l.description,
    itemType: "GS1",
    itemCode: l.itemCode,
    unitType: l.unitType,
    quantity: l.qtyMilli / 1000,
    unitValue: { currencySold: "EGP", amountEGP: egp(l.unitPricePiasters) },
    salesTotal: egp(l.lineTotalPiasters),
    total: egp(l.lineTotalPiasters),
    valueDifference: 0,
    totalTaxableFees: 0,
    netTotal: egp(l.lineTotalPiasters),
    itemsDiscount: 0,
    taxableItems: [],
  }));
  if ((doc.deliveryFeePiasters ?? 0) > 0)
    lines.push({
      description: "رسوم توصيل", itemType: "GS1", itemCode: "delivery-fee", unitType: "EA",
      quantity: 1,
      unitValue: { currencySold: "EGP", amountEGP: egp(doc.deliveryFeePiasters!) },
      salesTotal: egp(doc.deliveryFeePiasters!), total: egp(doc.deliveryFeePiasters!),
      valueDifference: 0, totalTaxableFees: 0, netTotal: egp(doc.deliveryFeePiasters!),
      itemsDiscount: 0, taxableItems: [],
    });
  const gross = doc.lines.reduce((a, l) => a + l.lineTotalPiasters, 0) + (doc.deliveryFeePiasters ?? 0);
  return {
    issuer: {
      type: "B",
      id: cfg.taxId ?? "",
      name: "حلواني الملكة",
      address: { branchID: cfg.branchCode ?? "", country: "EG", governate: "Fayoum", regionCity: "Ibsheway" },
    },
    receiver: {
      type: doc.receiverTaxId ? "B" : "P",
      id: doc.receiverTaxId ?? "",
      name: doc.receiverName ?? "عميل نقدي",
      address: { country: "EG" },
    },
    documentType: isReceipt ? "R" : doc.kind === "CREDIT_NOTE" ? "C" : "I",
    documentTypeVersion: "1.0",
    dateTimeIssued: doc.issuedAt.toISOString().replace(/\.\d{3}Z$/, "Z"),
    taxpayerActivityCode: cfg.activityCode ?? "",
    internalID: doc.internalId,
    purchaseOrderReference: "",
    salesOrderReference: "",
    proformaInvoiceNumber: "",
    payment: { bankName: "", bankAddress: "", bankAccountNo: "", bankAccountIBAN: "", swiftCode: "", terms: "" },
    delivery: { approach: "", packaging: "", dateValidity: "", exportPort: "", countryOfOrigin: "EG", grossWeight: 0, netWeight: 0, terms: "" },
    invoiceLines: lines,
    totalDiscountAmount: egp(doc.discountPiasters ?? 0),
    totalSalesAmount: egp(gross),
    netAmount: egp(gross - (doc.discountPiasters ?? 0)),
    taxTotals: [],
    totalAmount: egp(doc.totalPiasters),
    extraDiscountAmount: 0,
    totalItemsDiscountAmount: 0,
    signatures: [],
  };
}

export const etaPayloadHash = (payload: unknown) =>
  createHash("sha256").update(JSON.stringify(payload)).digest("hex");

export interface EtaValidation { status: "QUEUED" | "READY" | "FAILED"; error: string | null }
/** حالة المستند بصدق:
 *  FAILED = المستند نفسه ناقص/غير مطابق ولازم يتصلح،
 *  QUEUED = سليم لكن بيانات تسجيل ETA ناقصة فمستني،
 *  READY = سليم والبيانات كاملة — جاهز للإرسال أول ما الاعتماد يتربط،
 *  ومش SUBMITTED أبدًا من غير إرسال فعلي. */
export function validateEtaDocument(cfg: EtaConfig, doc: EtaDocumentInput): EtaValidation {
  if (!["RECEIPT", "INVOICE", "CREDIT_NOTE"].includes(doc.kind))
    return { status: "FAILED", error: "نوع المستند مش معروف" };
  if (!doc.lines.length)
    return { status: "FAILED", error: "المستند من غير سطور" };
  const gross = doc.lines.reduce((a, l) => a + l.lineTotalPiasters, 0) + (doc.deliveryFeePiasters ?? 0);
  if (gross - (doc.discountPiasters ?? 0) !== doc.totalPiasters)
    return { status: "FAILED", error: "إجمالي المستند مش مطابق لمجموع سطوره" };
  if (doc.kind === "INVOICE" && !/^\d{9}$/.test(doc.receiverTaxId ?? ""))
    return { status: "FAILED", error: "فاتورة شركة من غير رقم تسجيل ضريبي سليم للمستلم" };
  const missing: string[] = [];
  if (!cfg.taxId) missing.push("رقم التسجيل الضريبي");
  if (!cfg.branchCode) missing.push("كود الفرع");
  if (!cfg.activityCode) missing.push("كود النشاط");
  if (!cfg.certificateReady) missing.push("شهادة التوقيع");
  if (missing.length)
    return { status: "QUEUED", error: `مستني بيانات ETA: ${missing.join("، ")}` };
  return { status: "READY", error: null };
}

/* ---------------- فترة القاهرة ---------------- */
const cairoYmd = (d: Date) => Object.fromEntries(
  new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(d).map((p) => [p.type, p.value]));
/** YYYY-MM-DD بتوقيت القاهرة — مفتاح يوم الحضور. */
export const cairoDateKey = (d: Date) => { const p = cairoYmd(d); return `${p.year}-${p.month}-${p.day}`; };
/** YYYY-MM بتوقيت القاهرة — مفتاح فترة المرتب. */
export const cairoPeriodKey = (d: Date) => cairoDateKey(d).slice(0, 7);
