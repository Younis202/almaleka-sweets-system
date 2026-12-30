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
  restWorkedDays?: number; // شغل في يوم الراحة: بيتحسب بيوم ونص
}
export interface PayrollResult {
  earnedPiasters: number;
  lateDeductionPiasters: number;
  overtimePiasters: number;
  /** المستحق قبل السلف — أساس تسوية السلفة حتى لو الصافي صفر */
  grossPiasters: number;
  /** جزء السلفة اللي عدّى المستحق وبيترحل للفترة الجاية، مش بيتمسح */
  advanceExcessPiasters: number;
  netPiasters: number;
}
/** الصافي المستحق لحد دلوقتي في الفترة:
 *  الأساسي بنسبة الأيام المدفوعة من أيام عمل الشهر، ناقص خصم التأخير
 *  (بسعر الدقيقة من أجر ٣٠ يوم × ٨ ساعات)، زائد الإضافي بساعة ونص،
 *  ناقص السلف. الغياب بيقلل النسبة نفسها — مفيش خصم مزدوج. */
export function payrollNet(i: PayrollInput): PayrollResult {
  if (!Number.isInteger(i.monthlyPiasters) || i.monthlyPiasters < 0 || i.monthlyPiasters > 1_000_000_000)
    throw new Error("المرتب الأساسي مش سليم");
  for (const v of [i.paidDays, i.absentDays, i.lateMinutes, i.overtimeMinutes, i.advancesPiasters])
    if (!Number.isFinite(v) || v < 0) throw new Error("مدخلات المرتب مش سليمة");
  const scheduled = Math.max(1, i.scheduledDays);
  const paidDays = Math.min(Math.max(0, i.paidDays), scheduled);
  const restWorked = Math.min(Math.max(0, i.restWorkedDays ?? 0), 10);
  const earnedPiasters = Math.round((i.monthlyPiasters * paidDays) / scheduled)
    + Math.round((i.monthlyPiasters / scheduled) * restWorked * 1.5);
  const minuteRate = i.monthlyPiasters / (30 * 8 * 60);
  const lateDeductionPiasters = Math.round(Math.max(0, i.lateMinutes) * minuteRate);
  const overtimePiasters = Math.round(Math.max(0, i.overtimeMinutes) * minuteRate * 1.5);
  const grossPiasters = Math.max(0, earnedPiasters - lateDeductionPiasters + overtimePiasters);
  const advances = Math.max(0, i.advancesPiasters);
  return { earnedPiasters, lateDeductionPiasters, overtimePiasters, grossPiasters,
    advanceExcessPiasters: Math.max(0, advances - grossPiasters),
    netPiasters: Math.max(0, grossPiasters - advances) };
}

export interface AttendanceDay {
  date: string; status: string; lateMinutes: number; overtimeMinutes: number;
}
/** حساب مرتب من سجلات الحضور — مصدر واحد لشاشة النمو ولصرف المرتب،
 *  عشان زر «اصرف» ما يعرضش مستحق والخادم يصرف رقم تاني.
 *  يوم الراحة: الشغل فيه (حاضر/متأخر) بيوم ونص، والإجازة المدفوعة
 *  فيه ما بتزودش حاجة (الراحة مدفوعة أصلًا في الأساسي)، والغياب
 *  فيه ما بيخصمش. */
export function payrollFromRecords(input: {
  monthlyPiasters: number; restWeekday: number; periodKey: string;
  records: AttendanceDay[]; advancesPiasters: number;
}) {
  const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
  const isRest = (r: AttendanceDay) => weekdayOf(r.date) === input.restWeekday;
  const worked = (r: AttendanceDay) => r.status === "PRESENT" || r.status === "LATE";
  const presentDays = input.records.filter((r) => worked(r) && !isRest(r)).length;
  const leaveDays = input.records.filter((r) => r.status === "LEAVE" && !isRest(r)).length;
  const restWorkedDays = input.records.filter((r) => worked(r) && isRest(r)).length;
  const absentDays = input.records.filter((r) => r.status === "ABSENT" && !isRest(r)).length;
  const lateMinutes = input.records.filter((r) => r.status === "LATE")
    .reduce((a, r) => a + r.lateMinutes, 0);
  const overtimeMinutes = input.records.filter(worked)
    .reduce((a, r) => a + r.overtimeMinutes, 0);
  const net = payrollNet({
    monthlyPiasters: input.monthlyPiasters,
    paidDays: presentDays + leaveDays, absentDays, lateMinutes, overtimeMinutes,
    advancesPiasters: input.advancesPiasters, restWorkedDays,
    scheduledDays: scheduledDaysInMonth(input.periodKey, input.restWeekday),
  });
  return { presentDays, leaveDays, restWorkedDays, absentDays, lateMinutes,
    overtimeMinutes, ...net };
}

/** جزء السلفة اللي بيتقفل مع دفعة مرتب: كله لو الدفعة بتكمل الصافي،
 *  ونسبة منها لو جزئية — عشان مصروف المرتبات يطابق الكاش الخارج كله. */
/** ترحيل السلف: فائض كل فترة سابقة فوق مستحقها الإجمالي بيخصم من
 *  الفترة الحالية — الغياب/التأخير اللي قلّل المستحق تحت السلفة ما
 *  بيحوّلش الفرق لمنحة صامتة. الفترة اللي مستحقها غطى سلفتها ولسه
 *  ما اتسوّتش بتتقال لوحدها (unsettled) مش بتتخصم مرتين. */
export function advanceCarry(periods: { periodKey: string; advancesPiasters: number;
  clearedPiasters: number; grossPiasters: number }[], currentPeriodKey: string) {
  let carriedPiasters = 0, unsettledPiasters = 0;
  for (const p of periods) {
    if (p.periodKey >= currentPeriodKey || p.advancesPiasters <= 0) continue;
    carriedPiasters += Math.max(0, p.advancesPiasters - p.grossPiasters);
    unsettledPiasters += Math.max(0,
      Math.min(p.advancesPiasters, p.grossPiasters) - p.clearedPiasters);
  }
  return { carriedPiasters, unsettledPiasters };
}

export function advanceClearFor(amountPiasters: number, remainingPiasters: number, advancesPiasters: number): number {
  if (advancesPiasters <= 0) return 0;
  // تسوية صفر كاش: السلفة غطت المستحق كله، فالقفل بيحصل من غير دفع —
  // قبل كده الصافي صفر كان بيقفل باب الدفع والسلفة تفضل معلقة للأبد.
  if (amountPiasters <= 0) return remainingPiasters <= 0 ? advancesPiasters : 0;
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
  /** أكواد الأصناف معتمدة فعلًا على بوابة المصلحة (EGS مسجلة/GS1 حقيقية) —
   *  تركيب صيغة الكود هنا ما بيخليهوش معتمد. */
  itemCodesRegistered?: boolean;
  /** عنوان المُصدر من إعدادات المحل/الفرع — عمره ما يبقى ثابت في الكود */
  governate?: string | null;
  regionCity?: string | null;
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


/** نوع كود الصنف بصدق (مواصفة ETA: itemType لازم GS1 أو EGS):
 *  GS1 = رقم GTIN حقيقي (٨/١٢/١٣/١٤ رقم برقم تحقق سليم) مطبوع على
 *  منتج مغلف، وEGS = كود مصري بصيغة EG-<رقم التسجيل>-<كود داخلي>
 *  لأي حاجة تانية (منتج بيتصنع هنا، بيع بالوزن، خدمة توصيل).
 *  الكود الداخلي بتاع المحل عمره ما يتسمى GS1 — بيتركب EGS، واعتماده
 *  على البوابة خطوة تسجيل منفصلة (itemCodesRegistered). */
export function etaItemCode(cfg: EtaConfig, internalCode: string):
  { itemType: "GS1" | "EGS"; itemCode: string } {
  const code = internalCode.trim();
  if (/^EG-\d{9}-.+$/.test(code)) return { itemType: "EGS", itemCode: code };
  if (/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(code)) {
    const digits = code.split("").map(Number);
    const check = digits.pop()!;
    const sum = digits.reverse().reduce((a, d, i) => a + d * (i % 2 === 0 ? 3 : 1), 0);
    if ((10 - (sum % 10)) % 10 === check) return { itemType: "GS1", itemCode: code };
  }
  const internal = code.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "item";
  return { itemType: "EGS",
    itemCode: cfg.taxId ? `EG-${cfg.taxId}-${internal}` : internal };
}

/** جسم مستند ETA (فاتورة/إيصال إلكتروني) من بيانات البيع الحقيقية.
 *  ده تحضير محلي بصيغة المصلحة — مش إرسال ومش اعتماد. */
export function buildEtaPayload(cfg: EtaConfig, doc: EtaDocumentInput) {
  const isReceipt = doc.kind === "RECEIPT";
  const lines = doc.lines.map((l) => ({
    description: l.description,
    ...etaItemCode(cfg, l.itemCode),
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
      description: "رسوم توصيل", ...etaItemCode(cfg, "delivery-fee"), unitType: "EA",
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
      address: { branchID: cfg.branchCode ?? "", country: "EG",
        governate: cfg.governate ?? "", regionCity: cfg.regionCity ?? "" },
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
  if (!doc.internalId || doc.internalId.length > 64)
    return { status: "FAILED", error: "رقم المستند الداخلي مش سليم" };
  if (!(doc.issuedAt instanceof Date) || Number.isNaN(doc.issuedAt.getTime())
      || doc.issuedAt.getTime() > Date.now() + 86400_000)
    return { status: "FAILED", error: "تاريخ إصدار المستند مش سليم" };
  if (!Number.isInteger(doc.totalPiasters) || doc.totalPiasters <= 0)
    return { status: "FAILED", error: "إجمالي المستند لازم يكون أكبر من صفر" };
  for (const l of doc.lines)
    if (!l.description?.trim() || !l.itemCode?.trim() || !Number.isInteger(l.qtyMilli) || l.qtyMilli <= 0
        || !Number.isInteger(l.unitPricePiasters) || l.unitPricePiasters < 0
        || !Number.isInteger(l.lineTotalPiasters) || l.lineTotalPiasters < 0)
      return { status: "FAILED", error: "سطر مستند مش سليم" };
  if (doc.receiverTaxId && !/^\d{9}$/.test(doc.receiverTaxId))
    return { status: "FAILED", error: "رقم تسجيل المستلم مش سليم" };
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
  if (!cfg.itemCodesRegistered) missing.push("اعتماد أكواد الأصناف EGS/GS1 على بوابة المصلحة");
  if (!cfg.governate) missing.push("محافظة المُصدر (إعداد ETA)");
  if (!cfg.regionCity) missing.push("مدينة/منطقة المُصدر (إعداد ETA)");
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
