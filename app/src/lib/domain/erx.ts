/**
 * ERX v2 — Enterprise Resource Execution / Experience / Excellence.
 * حلقة تنفيذ مغلقة: حدث → سياق → تقييم → تصريح → تنفيذ → تحقق.
 * كل إشارة من كل قسم بتتحول لفعل واحد مرتّب بالأثر × الاستعجال × الثقة،
 * ومعاه دليله وميعاده ودرجة حوكمة وشرط تحقق بعد التنفيذ:
 *  - "one-tap": تنفيذ من مكانه بضغطة (اعتماد تحويل بـPIN)
 *  - "go": يوديك لمكان التنفيذ جاهز
 *  - "human": قرار بشري ما يتأتمتش (فلوس/مرتبات/موردين)
 * مفيش تنفيذ صامت في فلوس أو مخزون. النطاق بالدور والفرع جوه المحرك،
 * والمصنع بيشوف تورت كل الفروع (بيحضّرها) من غير إيراد ولا درج.
 *
 * صدق الأثر (تدقيق ٩٧): impactPiasters رقم مقاس من بيانات الفعل
 * نفسه بس (impactBasis="measured"). لو البيانات ما فيهاش قيمة،
 * الأثر صفر وimpactBasis="estimated" — وسم تقديري بره مقارنة
 * الجنيهات، وترتيبه بالاستعجال بس، وممنوع يتعرض كجنيهات على المحك.
 * أفعال نفس الجذر (rootCause) بتتجمع في فعل واحد بأثر الأكبر مش
 * المجموع، والباقي في mergedIds وwhy. الترتيب بالدرجة مش بالـlane:
 * فرق أثر مرتبتين (١٠٠×) بيغلب فرق الاستعجال، والـlane للعرض بس.
 * رقم «تميّز التشغيل» بأوزان مخترعة اتشال: البديل erxQueueSummary
 * (عدد/مسارات/أثر مقاس/غير مقاس) وerxExcellence.score بقى null.
 */
import type { Snapshot } from "../types";
import { ar } from "../format";

export type ErxTier = "one-tap" | "go" | "human";
export type ErxLane = "now" | "today" | "plan";
/** measured = أثر بالقرش من بيانات الفعل نفسه. estimated = مفيش
 *  قيمة في البيانات: impactPiasters صفر، والفعل بره مقارنة
 *  الجنيهات (ترتيب بالاستعجال بس) وممنوع عرضه كرقم جنيهات. */
export type ErxImpactBasis = "measured" | "estimated";
export interface ErxAction {
  id: string; text: string; meta: string; screen: string; sub?: string; action: string;
  tier: ErxTier; lane: ErxLane; score: number; impactPiasters: number;
  impactBasis: ErxImpactBasis;
  /** جذر الفعل: أفعال نفس الجذر اتجمعت في الفعل ده */
  rootCause: string;
  /** أفعال نفس الجذر اللي اتدمجت هنا (أثرها مش مجموع فوق أثره) */
  mergedIds: string[];
  /** ليه الفعل ده؟ الدليل من الداتا نفسها — مش كلام عام */
  why: string;
  /** شرط التحقق: إيه اللي لازم يبقى صح بعد التنفيذ */
  verify: string;
  confidence: number; // 0..1
  dueAt: string | null;
  transferId?: string; branchId?: string | null;
}
/** ملخص الطابور الصادق بديل رقم التميّز: عدّ ومسارات وأثر مقاس
 *  مجموع على الجذور (من غير عدّ مزدوج) وعدد غير المقاس. */
export interface ErxQueueSummary {
  total: number;
  lanes: Record<ErxLane, number>;
  /** مجموع أثر الأفعال المقاسة بعد تجميع نفس الجذر — التقديري بره
   *  الرقم تمامًا. جذور مختلفة ممكن تتداخل اقتصاديًا (خطة بكرة
   *  ونقص مخزون) فده حجم على المحك مش خسارة محاسبية مضمونة الفصل. */
  measuredImpactPiasters: number;
  measuredCount: number;
  unmeasuredCount: number;
  blocked: boolean;
}
/** @deprecated رقم التميّز بأوزان مخترعة اتشال (تدقيق ٩٧).
 *  score دايمًا null، والبديل الموثق erxQueueSummary. الشكل باقي
 *  مؤقتًا عشان الواجهة تنقل للبديل من غير كسر صامت. */
export interface ErxExcellence {
  score: number | null; drivers: { label: string; delta: number }[];
  lanes: Record<ErxLane, number>;
  summary: ErxQueueSummary;
}
export interface ErxBrief {
  headline: string; top: ErxAction[]; total: number;
  lanes: Record<ErxLane, number>;
  /** @deprecated دايمًا null — البديل summary */
  excellence: number | null;
  summary: ErxQueueSummary;
}

const H = 3600_000;
const t = (s?: string | null) => (s ? new Date(s).getTime() : NaN);
/** قيمة موجبة صالحة أو صفر — السالب/NaN في بند ما يخصمش من أثر بنود سليمة. */
const pos = (v?: number | null) => (Number.isFinite(v) ? Math.max(0, v as number) : 0);
/** تكرار نفس السجل في الـsnapshot ما يضاعفش عدّ ولا أثر ولا يغطي نقص. */
const uniq = <T,>(list: T[] | null | undefined, key: (x: T) => string | null | undefined): T[] => {
  const seen = new Set<string>(); const out: T[] = [];
  for (const x of list ?? []) {
    const k = key(x);
    if (k) { if (seen.has(k)) continue; seen.add(k); }
    out.push(x);
  }
  return out;
};

/** دور مش معروف أو كاشير/مصنع من غير فرع: قفل كامل — لا طابور ولا تميّز ١٠٠ كذبًا.
 *  فرع فاضي/مسافات مش «مدير عام»: العام هو null الصريح بس، والباقي بيانات بايظة. */
const erxBlocked = (data: Snapshot) =>
  !["OWNER", "ADMIN", "CASHIER", "FACTORY"].includes(data.user.role) ||
  ((data.user.role === "CASHIER" || data.user.role === "FACTORY") && !data.user.branchId) ||
  (data.user.branchId !== null &&
    (typeof data.user.branchId !== "string" || !data.user.branchId.trim()));

export function erxActions(raw: Snapshot, now = Date.now()): ErxAction[] {
  const role = raw.user.role;
  if (erxBlocked(raw)) return [];
  const data: Snapshot = { ...raw,
    transfers: uniq(raw.transfers, x => x.id), cakes: uniq(raw.cakes, x => x.id),
    shifts: uniq(raw.shifts, x => x.id), inventory: uniq(raw.inventory, x => x.id),
    products: uniq(raw.products, x => x.id), users: uniq(raw.users, x => x.id),
    heldInvoices: uniq(raw.heldInvoices, x => x.id),
    messages: uniq(raw.messages, x => x.id),
    branchDay: uniq(raw.branchDay, x => x.branchId),
    deadLetters: uniq(raw.deadLetters, x => x.id),
    owner: { ...raw.owner, rows: uniq(raw.owner?.rows, x => x.branchId) },
    // snapshot ناقص growth (fixture/كاش قديم) ما يوقعش الطابور كله
    growth: { ...raw.growth,
      payroll: { employees: [], periodLabel: "", totalNetPiasters: 0,
        totalPaidPiasters: 0, totalEmployees: 0, presentToday: 0,
        unmarkedToday: 0, totalDuePiasters: 0, ...(raw.growth?.payroll as object | undefined) },
      delivery: { openCount: 0, todayRevenuePiasters: 0, openValuePiasters: 0,
        ...(raw.growth?.delivery as object | undefined),
        orders: uniq(raw.growth?.delivery?.orders, x => x.id) },
      loyalty: { customers: [], pointsIssued: 0, pointsRedeemed: 0,
        customerCount: 0, pointsOut: 0, ...(raw.growth?.loyalty as object | undefined) },
      eta: { queued: 0, ready: 0, failed: 0, submitted: 0,
        ...(raw.growth?.eta as object | undefined),
        documents: uniq(raw.growth?.eta?.documents, x => x.id) } },
    ops: { ...raw.ops,
      forecast: uniq(raw.ops?.forecast, x => x.productId),
      reorder: uniq(raw.ops?.reorder, x => x.ingredientId),
      supplierBalances: uniq(raw.ops?.supplierBalances, x => x.supplierId),
      expiryRisk: uniq(raw.ops?.expiryRisk,
        x => `${x.branchName}:${x.productName}`) } };
  const mgmt = role === "OWNER" || role === "ADMIN";
  const factory = role === "FACTORY";
  const cashier = role === "CASHIER";
  // مدير/كاشير مربوط بفرع: فرعه بس. المصنع: مخزون/خامات فرعه،
  // لكن التورت من كل الفروع لأنه هو اللي بيحضّرها.
  const scope = (role === "ADMIN" || cashier || factory) ? data.user.branchId : null;
  // غياب الفرع مش تصريح مرور لنطاق مربوط — المجهول بره النطاق لحد ما يثبت العكس
  const inScope = (b?: string | null) => !scope || b === scope;
  const cakeScope = (b?: string | null) => factory || inScope(b);
  // إشارات OR/الرسايل بتيجي باسم الفرع بس من غير id — النطاق بالاسم،
  // والمصنع بيراقب فروع البيع في المخزون والتحويلات المقترحة زي حد الأمان.
  const scopeName = scope ? data.branches.find(b => b.id === scope)?.name : undefined;
  // اسم فرع مكرر على فرعين: المطابقة بالاسم ما تثبتش الملكية — قفل بدل تسريب
  const scopeNameAmbiguous = !!scopeName &&
    data.branches.filter(b => b.name === scopeName).length > 1;
  const nameInScope = (name?: string | null) =>
    !scope || factory || (!!scopeName && !scopeNameAmbiguous && name === scopeName);
  const opsGlobal = !scope || factory; // خطة/إعادة طلب عامة: مالك/مدير عام/مصنع بس
  const out: ErxAction[] = [];
  const seen = new Set<string>();
  const fin = (v: number, d: number) => (Number.isFinite(v) ? v : d);
  // درجة الترتيب: أثر مقاس لوغاريتمي (٢٠ نقطة لكل مرتبة عشرية) +
  // استعجال (٤/درجة). فرق أثر ١٠٠× = ٤٠ نقطة بيغلب أقصى فرق
  // استعجال (٩×٤=٣٦) — الـlane ما بيدوسش مرتبتين أثر تاني.
  // التقديري ما بياخدش نقاط جنيهات: استعجاله بس.
  const scoreOf = (impactPiasters: number, basis: ErxImpactBasis,
    urgency: number, confidence: number) => Math.round(
    ((basis === "measured" && impactPiasters > 0
      ? 20 * Math.log10(Math.max(1, impactPiasters / 100)) : 0)
      + urgency * 4) * (0.5 + 0.5 * confidence));
  const laneRank = { now: 0, today: 1, plan: 2 } as const;
  const existingUrgency = new Map<string, number>();
  const clampUrgency = (v: number) => Math.max(1, Math.min(10, v));
  const push = (a: Omit<ErxAction, "score" | "lane" | "confidence" | "impactBasis" | "rootCause" | "mergedIds"> &
    { urgency: number; confidence?: number; lane?: ErxLane;
      impactBasis?: ErxImpactBasis; rootCause?: string }) => {
    if (seen.has(a.id)) return false; seen.add(a.id);
    const confidence = Math.max(0.2, Math.min(1, fin(a.confidence ?? 1, 0.5)));
    const urgency = clampUrgency(fin(a.urgency, 5));
    const impactBasis: ErxImpactBasis = a.impactBasis ?? "measured";
    // تقديري = صفر جنيهات مهما اتمرر رقم: الرقم المخترع ما يدخلش
    // لا العرض ولا الترتيب ولا المجموع.
    const impactPiasters = impactBasis === "measured"
      ? Math.max(0, fin(a.impactPiasters, 0)) : 0;
    const lane: ErxLane = a.lane ?? (urgency >= 8 ? "now" : urgency >= 5 ? "today" : "plan");
    const rootCause = a.rootCause ?? a.id;
    const action: ErxAction = { ...a, confidence, lane, impactPiasters,
      impactBasis, rootCause, mergedIds: [],
      score: scoreOf(impactPiasters, impactBasis, urgency, confidence) };
    // نفس الجذر = فعل واحد: الأعلى استعجالًا هو الواجهة، والباقي
    // بيبان في why وmergedIds، والأثر الأكبر مش المجموع (نفس
    // الفلوس ما تتحسبش مرتين).
    const existing = out.find((x) => x.rootCause === rootCause);
    if (existing) {
      const keepNew = urgency > existingUrgency.get(existing.id)!
        || (urgency === existingUrgency.get(existing.id)!
          && laneRank[lane] < laneRank[existing.lane]);
      const primary = keepNew ? action : existing;
      const absorbed = keepNew ? existing : action;
      const mergedImpact = Math.max(existing.impactPiasters, action.impactPiasters);
      const mergedBasis: ErxImpactBasis =
        existing.impactBasis === "measured" || action.impactBasis === "measured"
          ? "measured" : "estimated";
      const mergedUrgency = Math.max(urgency, existingUrgency.get(existing.id)!);
      const mergedConfidence = Math.min(confidence, existing.confidence);
      const merged: ErxAction = { ...primary,
        impactPiasters: mergedBasis === "measured" ? mergedImpact : 0,
        impactBasis: mergedBasis,
        lane: laneRank[existing.lane] <= laneRank[lane] ? existing.lane : lane,
        confidence: mergedConfidence,
        why: `${primary.why} — وكمان: ${absorbed.text}`,
        mergedIds: [...existing.mergedIds, absorbed.id,
          ...(keepNew ? [] : action.mergedIds)],
        score: scoreOf(mergedImpact, mergedBasis, mergedUrgency, mergedConfidence) };
      out[out.indexOf(existing)] = merged;
      existingUrgency.delete(existing.id);
      existingUrgency.set(merged.id, mergedUrgency);
      return "merged" as const;
    }
    out.push(action);
    existingUrgency.set(action.id, urgency);
    return "new" as const;
  };
  // قيمة كمية بسعر/تكلفة صنف باسمه لو الاسم فريد في المنتجات —
  // اسم مكرر أو غايب = مفيش قيمة مقاسة، مش تخمين.
  const productPriceByName = (name: string): number | null => {
    const matches = data.products.filter((p) => p.name === name);
    return matches.length === 1 && Number.isFinite(matches[0].pricePiasters)
      && matches[0].pricePiasters > 0 ? matches[0].pricePiasters : null;
  };
  const linesValue = (lines: { productName: string; qtyMilli: number }[] | undefined):
    { value: number; basis: ErxImpactBasis } => {
    if (!lines?.length) return { value: 0, basis: "estimated" };
    let value = 0;
    for (const l of lines) {
      const price = productPriceByName(l.productName);
      if (price === null || !Number.isFinite(l.qtyMilli)) return { value: 0, basis: "estimated" };
      value += pos(l.qtyMilli / 1000 * price);
    }
    return { value, basis: "measured" };
  };

  /* تحويلات */
  for (const tr of data.transfers) {
    const mine = inScope(tr.toBranchId) || inScope(tr.fromBranchId);
    if (!mine) continue;
    if (tr.status === "PENDING" && mgmt && !(t(tr.createdAt) > now)) {
      // تحويل فارغ ما يتاعتمدش بضغطة: مفيش transferId فمفيش زر تنفيذ أعمى
      const empty = !tr.lines?.length;
      const trValue = linesValue(tr.lines);
      push({ id: `tr-${tr.id}`,
        text: empty ? `تحويل ${ar(tr.code)} فارغ ومستني مراجعة` : `تحويل ${ar(tr.code)} مستني اعتمادك`,
        meta: `${tr.fromName} ← ${tr.toName}`, screen: "branches",
        action: empty ? "راجع" : "اعتمد",
        tier: empty ? "human" : "one-tap",
        ...(empty ? {} : { transferId: tr.id }), branchId: tr.toBranchId,
        why: empty ? "مفيش أصناف في التحويل أصلًا"
          : `${ar(tr.lines.length)} صنف واقف بين فرعين`,
        verify: empty ? "يتلغي أو يتعبى بأصناف قبل أي اعتماد"
          : "التحويل يبقى معتمد ومتحرك للمستلم",
        dueAt: tr.createdAt, impactPiasters: trValue.value, impactBasis: trValue.basis,
        rootCause: `transfer:${tr.id}`, urgency: 6 });
    }
    if (tr.status === "RECEIVED_DIFF" && (mgmt || factory) && !(t(tr.sentAt) > now)) {
      // أثر الفرق = قيمة |مرسل − مستلم| بسعر الصنف لو معروف
      const diffValue = linesValue((tr.lines ?? []).map((l) => ({
        productName: l.productName,
        qtyMilli: Math.abs((Number.isFinite(l.qtyMilli) ? l.qtyMilli : 0)
          - (Number.isFinite(l.receivedQtyMilli) ? l.receivedQtyMilli! : l.qtyMilli)) })));
      push({ id: `trd-${tr.id}`, text: `تحويل ${ar(tr.code)} وصل بفرق`,
        meta: `${tr.fromName} ← ${tr.toName}`, screen: "branches", action: "راجع",
        tier: "human", branchId: tr.toBranchId,
        why: "الكمية المستلمة غير المرسلة", verify: "الفرق يتقفل هالك أو تسوية بقيد",
        dueAt: tr.sentAt, impactPiasters: diffValue.value, impactBasis: diffValue.basis,
        rootCause: `transfer:${tr.id}`, urgency: 7 });
    }
    if (tr.status === "IN_TRANSIT" && t(tr.sentAt) < now - 6 * H && inScope(tr.toBranchId)) {
      const stuckValue = linesValue(tr.lines);
      push({ id: `trstuck-${tr.id}`, text: `تحويل ${ar(tr.code)} في الطريق من أكتر من ٦ ساعات`,
        meta: `${tr.fromName} ← ${tr.toName}`, screen: "branches", action: "استلم",
        tier: "go", branchId: tr.toBranchId,
        why: "معتمد ومتحرك ومحدش استلمه", verify: "الاستلام يتسجل بكمياته",
        dueAt: tr.sentAt, impactPiasters: stuckValue.value, impactBasis: stuckValue.basis,
        rootCause: `transfer:${tr.id}`, urgency: 7 });
    }
  }

  /* تورت: متأخر / قرب ومش جاهز / جاهز وباقي فلوس */
  // قائمة بيضاء: حالة مش معروفة/مرتجعة/ملغية مش طلب مفتوح
  const openCakes = data.cakes.filter(c =>
    ["NEW", "PREP", "READY"].includes(c.status) && cakeScope(c.branchId));
  const cakeRemaining = (c: typeof openCakes[number]) =>
    Math.min(pos(c.totalPiasters),
      Math.max(0, pos(c.totalPiasters) - pos(c.depositPiasters) - pos(c.collectedPiasters)));
  const byPickup = (a: typeof openCakes[number], b: typeof openCakes[number]) =>
    t(a.pickupAt) - t(b.pickupAt);
  const late = openCakes.filter(c => t(c.pickupAt) < now).sort(byPickup);
  if (late.length) push({ id: "cakes-late", text: `${ar(late.length)} طلب تورتة متأخر عن ميعاده`,
    meta: late[0].branchName, screen: "cakes", action: "افتح الطلبات", tier: "go",
    why: `أقدمها ${ar(late[0].code)} وميعاده فات`, verify: "كل متأخر يتسلّم أو يتجدول مع العميل",
    dueAt: late[0].pickupAt, impactPiasters: late.reduce((a, c) => a + pos(c.totalPiasters), 0), urgency: 10 });
  const notReady = openCakes.filter(c => c.status !== "READY" && t(c.pickupAt) >= now && t(c.pickupAt) < now + 4 * H).sort(byPickup);
  if (notReady.length) push({ id: "cakes-notready", text: `${ar(notReady.length)} تورتة تسليمها خلال ٤ ساعات ولسه ما جهزتش`,
    meta: notReady[0].branchName, screen: "cakes", action: "جهّزها", tier: "go",
    why: "الميعاد قرب والحالة لسه تحضير", verify: "الحالة تبقى جاهز قبل الميعاد",
    dueAt: notReady[0].pickupAt, impactPiasters: notReady.reduce((a, c) => a + pos(c.totalPiasters), 0), urgency: 9 });
  const readyDue = openCakes.filter(c => c.status === "READY" && t(c.pickupAt) >= now && t(c.pickupAt) < now + 4 * H).sort(byPickup);
  if (readyDue.length && !factory) push({ id: "cakes-ready", text: `${ar(readyDue.length)} تورتة جاهزة وتسليمها قرب`,
    meta: readyDue[0].branchName, screen: "cakes", action: "سلّم واقبض", tier: "go",
    why: `باقي عليها ${ar(Math.round(readyDue.reduce((a, c) => a + cakeRemaining(c), 0) / 100))} ج`,
    verify: "التسليم والباقي يتسجلوا", dueAt: readyDue[0].pickupAt,
    // الأثر = الباقي اللي هيتقبض، مش إجمالي اتدفع منه عربون وجزء خلاص
    impactPiasters: readyDue.reduce((a, c) => a + cakeRemaining(c), 0), urgency: 7 });

  // تاريخ بايظ ما يختفيش ورا تميّز ١٠٠: طلب من غير ميعاد صالح أو تشغيلة
  // صلاحيتها مش مقروءة = قرار تصحيح بيانات، مش غطا صالح ولا طلب سليم
  const undatedCakes = openCakes.filter(c => !Number.isFinite(t(c.pickupAt)));
  const undatedInv = data.inventory.filter(i => i.qtyMilli > 0 && inScope(i.branchId)
    && i.expiresAt != null && !Number.isFinite(t(i.expiresAt)));
  if (undatedCakes.length || undatedInv.length)
    push({ id: "undated", text: "سجلات بتاريخ مش مقروء مستنية تصحيح",
      meta: [undatedCakes.length ? `${ar(undatedCakes.length)} طلب تورتة` : "",
        undatedInv.length ? `${ar(undatedInv.length)} تشغيلة مخزون` : ""]
        .filter(Boolean).join("، "),
      screen: "inventory", action: "راجع البيانات", tier: "human",
      why: "من غير تاريخ صالح ما نعرفش متأخر ولا منتهي ولا صالح",
      verify: "التواريخ تتصلح والسجل يرجع يتحسب في طابوره الصح",
      dueAt: null, urgency: 8,
      impactPiasters: undatedCakes.reduce((a, c) => a + pos(c.totalPiasters), 0)
        + undatedInv.reduce((a, i) => a + pos(i.qtyMilli / 1000 * pos(i.unitCostPiasters)), 0) });

  /* مخزون وصلاحية */
  const expired = data.inventory.filter(i => t(i.expiresAt) <= now && i.qtyMilli > 0 && inScope(i.branchId))
    .sort((a, b) => t(a.expiresAt) - t(b.expiresAt));
  if (expired.length) push({ id: "expired", text: `${expired[0].itemName} — صلاحيته انتهت، اعزله`,
    meta: expired[0].branchName, screen: "inventory", action: "راجع المخزون", tier: "go",
    why: `${ar(expired.length)} تشغيلة منتهية لسه في المخزون`, verify: "المنتهي يتعزل هالك بقيد ومش بيتباع",
    dueAt: expired[0].expiresAt, rootCause: "expiry-stock",
    impactPiasters: expired.reduce((a, i) => a + pos(i.qtyMilli / 1000 * pos(i.unitCostPiasters)), 0), urgency: 10 });
  const expSoon = data.inventory.filter(i => t(i.expiresAt) > now && t(i.expiresAt) < now + 18 * H && i.qtyMilli > 0 && inScope(i.branchId))
    .sort((a, b) => t(a.expiresAt) - t(b.expiresAt));
  if (expSoon.length) push({ id: "exp-soon", text: `${expSoon[0].itemName} — صلاحيته بتخلص خلال ١٨ ساعة`,
    meta: expSoon[0].branchName, screen: "inventory", action: "راجع المخزون", tier: "go",
    why: `${expSoon[0].isIngredient ? "استخدمها أو حوّلها قبل ما تبقى هالك" : "بيعها أو حوّلها قبل ما تبقى هالك"}${expSoon.length > 1 ? ` (${ar(expSoon.length)} تشغيلة قربت تنتهي)` : ""}`,
    verify: "الكمية تتباع أو تتحول قبل الانتهاء",
    dueAt: expSoon[0].expiresAt, rootCause: "expiry-stock",
    impactPiasters: expSoon.reduce((a, i) => a + pos(i.qtyMilli / 1000 * pos(i.unitCostPiasters)), 0), urgency: 7 });
  const risk = data.ops.expiryRisk
    .filter(r => (r.expectedExpiredQtyMilli ?? 0) > 0 && nameInScope(r.branchName))
    .sort((a, b) => (b.expectedExpiredQtyMilli ?? 0) - (a.expectedExpiredQtyMilli ?? 0));
  // أثر خطر الانتهاء مقاس: هالك متوقع × تكلفة وحدة الصنف في فرعه
  // من المخزون نفسه. صنف من غير تكلفة معروفة = تقديري بره الجنيهات.
  const riskValue = (() => {
    let value = 0;
    for (const r of risk) {
      const rows = data.inventory.filter((i) => i.itemName === r.productName
        && i.branchName === r.branchName && i.qtyMilli > 0
        && Number.isFinite(i.unitCostPiasters) && i.unitCostPiasters > 0);
      const qty = rows.reduce((a, i) => a + i.qtyMilli, 0);
      if (!rows.length || qty <= 0) return { value: 0, basis: "estimated" as ErxImpactBasis };
      const unitCost = rows.reduce((a, i) => a + i.qtyMilli * i.unitCostPiasters, 0) / qty;
      value += pos((r.expectedExpiredQtyMilli ?? 0) / 1000 * unitCost);
    }
    return { value, basis: "measured" as ErxImpactBasis };
  })();
  if (risk.length && !cashier) push({ id: "expiry-risk", text: `${risk[0].productName} هيقعد لحد ما يبوظ في ${risk[0].branchName}`,
    meta: "مخزون أكتر من سرعة بيعه", screen: "inventory", action: "حوّل أو وقّف إنتاج", tier: "go",
    why: `متوقع يبوظ منه جزء قبل ما يتباع${Number.isFinite(risk[0].coverDays) && risk[0].coverDays >= 0 ? ` (تغطية ${ar(Math.round(risk[0].coverDays))} يوم)` : ""}${risk.length > 1 ? ` — ولسه ${ar(risk.length - 1)} صنف بخطر انتهاء` : ""}`,
    verify: "المخزون ينزل لسرعة البيع", dueAt: null, rootCause: "expiry-stock",
    impactPiasters: riskValue.value, impactBasis: riskValue.basis, urgency: 5, confidence: 0.75 });
  const lowItems: { name: string; branchName: string; ratio: number; key: string;
    shortfallValue: number | null }[] = [];
  for (const prod of data.products) {
    if (!prod.active || prod.minStockQtyMilli <= 0) continue;
    for (const [branchId, qty] of Object.entries(prod.stockByBranch)) {
      // المصنع بيراقب نقص الفروع (هو اللي بيحوّلها)، والباقي نطاقه بس
      if (!factory && !inScope(branchId)) continue;
      const branch = data.branches.find(b => b.id === branchId);
      // فرع شبح مش في القائمة ما يخلقش نقص وهمي (إلا فرع النطاق نفسه)
      if (!branch && branchId !== scope) continue;
      // حد الأمان لفرع بيع — صفر المصنع طبيعي (بينتج ويحوّل)، مش نقص
      if (branch && branch.kind !== "SHOP") continue;
      if (Number.isFinite(qty) && qty < prod.minStockQtyMilli)
        lowItems.push({ name: prod.name, branchName: branch?.name ?? "",
          key: `p:${prod.id}`, ratio: qty / prod.minStockQtyMilli,
          // أثر النقص = قيمة العجز عن الحد بسعر الصنف نفسه
          shortfallValue: Number.isFinite(prod.pricePiasters) && prod.pricePiasters > 0
            ? pos((prod.minStockQtyMilli - qty) / 1000 * prod.pricePiasters) : null });
    }
  }
  const ingAgg = new Map<string, { name: string; branchName: string; qty: number; min: number;
    expiredQty: number; costQty: number; costValue: number }>();
  for (const i of data.inventory) {
    if (!i.isIngredient || i.minStockQtyMilli <= 0 || !inScope(i.branchId)) continue;
    // نفس الاسم بوحدتين مختلفتين (كجم/حبة) مش كمية واحدة تتجمع
    const k = `${i.branchId}:${i.itemName}:${i.baseUnit ?? ""}:${i.sellBy ?? ""}`;
    const cur = ingAgg.get(k) ?? { name: i.itemName, branchName: i.branchName, qty: 0,
      min: i.minStockQtyMilli, expiredQty: 0, costQty: 0, costValue: 0 };
    // المنتهي مش غطا — بس وجوده بيثبت إن الصنف كان موجود وبقى صفر صالح،
    // فالتجميع يتعمل قبل تخطي المنتهي وإلا النقص بيختفي ورا فعل الانتهاء.
    // صلاحية مش مقروءة مش غطا صالح زي المنتهي بالظبط
    if (i.expiresAt == null || t(i.expiresAt) > now) {
      if (Number.isFinite(i.qtyMilli)) cur.qty += i.qtyMilli;
    } else if (Number.isFinite(i.qtyMilli) && i.qtyMilli > 0) {
      cur.expiredQty += i.qtyMilli; // عجز مفسَّر بالمنتهي: أثره اتحسب في فعل الانتهاء
    }
    if (Number.isFinite(i.qtyMilli) && i.qtyMilli > 0
        && Number.isFinite(i.unitCostPiasters) && i.unitCostPiasters > 0) {
      cur.costQty += i.qtyMilli;
      cur.costValue += i.qtyMilli * i.unitCostPiasters;
    }
    cur.min = Math.max(cur.min, i.minStockQtyMilli);
    ingAgg.set(k, cur);
  }
  for (const [k, v] of ingAgg)
    if (v.qty < v.min) lowItems.push({ name: v.name, branchName: v.branchName,
      key: `i:${k}`, ratio: v.qty / v.min,
      // قيمة العجز بتكلفة الخامة، من غير الجزء اللي المنتهي فسّره
      // واتحسب أثره خلاص — نفس الكمية ما تتحسبش مرتين
      shortfallValue: v.costQty > 0
        ? pos(Math.max(0, v.min - v.qty - v.expiredQty) / 1000 * (v.costValue / v.costQty))
        : null });
  lowItems.sort((a, b) => a.ratio - b.ratio); // الأسوأ نسبةً للحد هو اللي يتسمى
  if (lowItems.length) push({ id: "low-stock",
    // العدد أصناف مميزة — نفس الصنف ناقص في ٣ فروع مش ٣ أصناف
    text: `${ar(new Set(lowItems.map(i => i.key)).size)} صنف تحت حد الأمان`,
    meta: `${lowItems[0].name}${lowItems[0].branchName ? ` — ${lowItems[0].branchName}` : ""}`,
    screen: "inventory", action: "راجع المخزون", tier: "go",
    why: "أقل من الحد اللي انت محدده", verify: "المخزون يرجع فوق الحد بتحويل أو إنتاج",
    dueAt: null, rootCause: "stock-shortage",
    impactPiasters: lowItems.reduce((a, i) => a + (i.shortfallValue ?? 0), 0),
    impactBasis: lowItems.every((i) => i.shortfallValue !== null) ? "measured" : "estimated",
    urgency: 6 });

  /* إنتاج وتوقع وخامات */
  // هالك owner رقم عام: مدير مربوط بفرع ما يشوفش هالك الشركة كلها كأنه فرعه
  if (((mgmt && !scope) || factory) && Number.isFinite(data.owner.wastePct)
      && Number.isFinite(data.wasteLimitBps) && data.wasteLimitBps >= 0
      && data.owner.wastePct > data.wasteLimitBps / 100)
    push({ id: "waste", text: `الهالك ${ar(data.owner.wastePct.toFixed(1))}٪ فوق الحد ${ar((data.wasteLimitBps / 100).toFixed(1))}٪`,
      meta: "آخر فترة إنتاج", screen: "production", action: "راجع الهالك", tier: "human",
      why: "الهالك الفعلي أعلى من المسموح", verify: "سبب الهالك يتحدد والتشغيلات الجاية تنزل تحت الحد",
      // الأثر = الزيادة فوق المسموح بس، مش كل الهالك بما فيه المسموح
      dueAt: null, rootCause: "period-performance",
      impactPiasters: data.owner.monthCostPiasters > 0
        ? Math.round(pos(data.owner.monthCostPiasters)
            * (data.owner.wastePct - data.wasteLimitBps / 100) / 100) : 0,
      impactBasis: data.owner.monthCostPiasters > 0 ? "measured" : "estimated",
      urgency: 6 });
  const validWape = data.ops.wapePct != null && Number.isFinite(data.ops.wapePct)
    && data.ops.wapePct >= 0 ? data.ops.wapePct : null;
  const plan = data.ops.forecast.filter(f => (f.suggestedBatches ?? 0) > 0);
  if (plan.length && opsGlobal && data.ops.ready)
    push({ id: "plan", text: `خطة بكرة: ${plan.slice(0, 2).map(f => `${ar(f.suggestedBatches ?? 0)} تشغيلة ${f.productName}`).join("، ")}${plan.length > 2 ? ` ولسه ${ar(plan.length - 2)} صنف` : ""}`,
      meta: validWape != null
        ? `خطأ التوقّع آخر أسبوع ${ar(validWape.toFixed(1))}٪` : "من بيع ٢٨ يوم والمخزون",
      screen: "production", action: "شوف الخطة", tier: "go",
      why: "عجز متوقع بكرة بعد المخزون والتحويلات", verify: "التشغيلات تتسجل فعلي بهالكها",
      dueAt: null, rootCause: "tomorrow-plan",
      impactPiasters: data.ops.tomorrowSalesPiasters ?? 0,
      impactBasis: "estimated",
      urgency: 5,
      confidence: validWape != null
        ? Math.max(.4, Math.min(1, 1 - validWape / 100)) : .7 });
  if (!data.ops.ready && opsGlobal)
    push({ id: "forecast-thin", text: "التوقّع لسه بيجمع بيانات — مفيش خطة بكرة موثوقة",
      meta: Number.isFinite(data.ops.activeDays) && data.ops.activeDays >= 0
        ? `${ar(Math.floor(data.ops.activeDays))} يوم بيع مسجل` : "بيانات البيع لسه قليلة",
      screen: "production", action: "شوف الإنتاج", tier: "human",
      why: "بيانات أقل من اللازم لتوقع صادق", verify: "أيام بيع كفاية تتسجل والتوقع يشتغل",
      dueAt: null, rootCause: "tomorrow-plan", impactPiasters: 0,
      impactBasis: "estimated", urgency: 3, confidence: 1, lane: "plan" });
  const reorderAll = [...data.ops.reorder]
    .filter(r => Number.isFinite(r.coverDays) && r.coverDays < 5)
    .sort((a, b) => a.coverDays - b.coverDays);
  const reorder = reorderAll[0];
  if (reorder && opsGlobal)
    push({ id: "reorder", text: `${reorder.name} يكفي ${ar(Math.max(0, Math.floor(reorder.coverDays)))} أيام بس`,
      meta: "اطلب قبل ما يقف الإنتاج", screen: "inventory", action: "اشتري خامات", tier: "human",
      why: (reorder.stockoutBeforeArrivalPct != null && Number.isFinite(reorder.stockoutBeforeArrivalPct)
        ? `احتمال يخلص قبل وصول الطلب ${ar(Math.round(Math.max(0, Math.min(100, reorder.stockoutBeforeArrivalPct))))}٪` : "استهلاكه الفعلي بيقول كده")
        + (reorderAll.length > 1 ? ` — ولسه ${ar(reorderAll.length - 1)} خامة تحت ٥ أيام` : ""),
      verify: "طلب شراء يتسجل والخامة توصل قبل النفاد",
      dueAt: new Date(now + Math.max(0, reorder.coverDays) * 24 * H).toISOString(),
      rootCause: "stock-shortage", impactPiasters: reorder.costPiasters, impactBasis: "estimated",
      urgency: reorder.coverDays < 2 ? 9 : 6 });
  let sugShown = 0;
  // اقتراح بكمية صفر مش فعل، والأكبر منعًا للهالك/كمية يتقدم قبل سقف الاتنين
  const suggestions = [...data.ops.transferSuggestions]
    .filter(s => Number.isFinite(s.qtyMilli) && s.qtyMilli > 0)
    .sort((a, b) => pos(b.expiryAvoidedQtyMilli) - pos(a.expiryAvoidedQtyMilli)
      || b.qtyMilli - a.qtyMilli);
  for (const s of suggestions) {
    if (cashier || sugShown >= 2) break;
    // مدير مربوط: اقتراح يخص فرعه بس (منه أو إليه) — المصنع/العام الكل
    if (!nameInScope(s.fromBranchName) && !nameInScope(s.toBranchName)) continue;
    const sugValue = linesValue([{ productName: s.productName, qtyMilli: s.qtyMilli }]);
    if (push({ id: `sug-${s.productName}-${s.fromBranchName}-${s.toBranchName}`,
      text: `حوّل ${s.productName} من ${s.fromBranchName} لـ${s.toBranchName} بدل ما تنتج`,
      meta: "مخزون موجود أصلًا", screen: "branches", action: "اعمل التحويل", tier: "go",
      why: (s.expiryAvoidedQtyMilli ?? 0) > 0 ? "بيمنع هالك صلاحية وبيغطي عجز" : "بيغطي عجز من غير تكلفة إنتاج",
      verify: "التحويل يتعمل ويستلم", dueAt: null,
      rootCause: `transfer-suggestion:${s.productName}:${s.toBranchName}`,
      impactPiasters: sugValue.value, impactBasis: sugValue.basis, urgency: 4 }) === "new") sugShown++;
  }

  /* ورديات ودرج ومعلّقة */
  const openShifts = data.shifts.filter(s => s.status === "OPEN" && inScope(s.branchId)
    && now - t(s.openedAt) > 14 * H).sort((a, b) => t(a.openedAt) - t(b.openedAt));
  if (openShifts.length && mgmt) push({ id: "shift-long", text: `${ar(openShifts.length)} وردية مفتوحة من أكتر من ١٤ ساعة`,
    meta: openShifts[0].branchName, screen: "shifts", action: "راجع الورديات", tier: "human",
    why: "وردية ما اتقفلتش والدرج مش متسوي", verify: "القفل الأعمى يتسجل وفرقه يبان",
    dueAt: openShifts[0].openedAt, rootCause: "shifts",
    impactPiasters: openShifts.reduce((a, s) => a + pos(s.expectedNowPiasters), 0),
    impactBasis: openShifts.some((s) => Number.isFinite(s.expectedNowPiasters)) ? "measured" : "estimated",
    urgency: 7 });
  const variance = data.shifts.filter(s => s.status === "CLOSED" && inScope(s.branchId)
    && Math.abs(s.variancePiasters ?? 0) >= 20_000
    && t(s.closedAt) > now - 48 * H && t(s.closedAt) <= now)
    .sort((a, b) => Math.abs(b.variancePiasters ?? 0) - Math.abs(a.variancePiasters ?? 0));
  if (variance.length && mgmt) push({ id: "shift-variance", text: `فرق درج ${ar(Math.round(Math.abs(variance[0].variancePiasters ?? 0) / 100))} ج في ${variance[0].branchName}`,
    meta: variance[0].userName, screen: "shifts", action: "راجع الفرق", tier: "human",
    why: "قفل أعمى طلع بفرق كبير آخر يومين", verify: "الفرق يتفسر أو يتحمل بقيد",
    dueAt: variance[0].closedAt, rootCause: "shifts",
    impactPiasters: Math.abs(variance[0].variancePiasters ?? 0), urgency: 6 });
  const heldOld = data.heldInvoices.filter(h => now - t(h.createdAt) > 2 * H && inScope(h.branchId))
    .sort((a, b) => t(a.createdAt) - t(b.createdAt));
  const heldValue = (() => {
    let value = 0;
    for (const h of heldOld) {
      for (const [productId, qty] of Object.entries(h.cart ?? {})) {
        const prod = data.products.find((x) => x.id === productId);
        if (!prod || !Number.isFinite(prod.pricePiasters) || prod.pricePiasters <= 0
            || !Number.isFinite(qty)) return { value: 0, basis: "estimated" as ErxImpactBasis };
        value += pos(qty / 1000 * prod.pricePiasters);
      }
    }
    return { value, basis: "measured" as ErxImpactBasis };
  })();
  if (heldOld.length) push({ id: "held-old", text: `${ar(heldOld.length)} فاتورة معلّقة من أكتر من ساعتين`,
    meta: heldOld[0].label, screen: "pos", action: "كمّلها", tier: "go",
    why: "عميل ساب فاتورة مفتوحة", verify: "تتكمل بيع أو تتلغي", dueAt: heldOld[0].createdAt,
    impactPiasters: heldValue.value, impactBasis: heldValue.basis, urgency: 5 });
  const returnsSpike = data.branchDay.filter(b => inScope(b.branchId) && b.returnsTodayCount >= 5
    && b.salesPiasters > 0 && b.returnsTodayPiasters / b.salesPiasters > 0.08)
    .sort((a, b) => b.returnsTodayPiasters - a.returnsTodayPiasters);
  if (returnsSpike.length && mgmt) push({ id: "returns-spike", text: `مرتجعات ${data.branches.find(b => b.id === returnsSpike[0].branchId)?.name ?? "فرع"} عالية النهاردة`,
    meta: `${ar(returnsSpike[0].returnsTodayCount)} مرتجع`, screen: "owner", action: "شوف الفرع", tier: "human",
    why: "المرتجع فوق ٨٪ من بيع اليوم", verify: "سبب المرتجعات يتحدد (جودة/سعر/غلط كاشير)",
    dueAt: null, impactPiasters: pos(returnsSpike[0].returnsTodayPiasters), urgency: 5 });

  if (cashier) {
    // وردية فرع تاني/مستقبلية/من شهر مش وردية شغالة هنا النهاردة
    const myOpen = data.shifts.filter(s => s.status === "OPEN" && s.userId === data.user.id);
    const validShift = myOpen.some(s => s.branchId === data.user.branchId
      && t(s.openedAt) <= now && now - t(s.openedAt) <= 14 * H);
    if (!validShift) push({ id: "no-shift",
      text: myOpen.length ? "ورديتك المفتوحة مش صالحة لفرعك النهاردة"
        : "مفيش وردية مفتوحة باسمك",
      meta: "افتح وردية قبل ما تبيع",
      screen: "shifts", action: "افتح وردية", tier: "go",
      why: myOpen.length
        ? "المفتوحة باسمك في فرع تاني أو قديمة أو بتاريخ لسه ما جاش"
        : "البيع من غير وردية مالوش درج يتحاسب عليه",
      verify: "وردية مفتوحة باسمك في فرعك", dueAt: null, rootCause: "shifts",
      impactPiasters: 0, impactBasis: "estimated", urgency: 8 });
  }

  /* نمو: مرتبات/حضور/توصيل/ETA/ولاء */
  const g = data.growth;
  if (mgmt && !scope && g.payroll.totalDuePiasters > 0)
    push({ id: "payroll", text: "مرتبات مستحقة لسه ما اتصرفتش", meta: g.payroll.periodLabel,
      screen: "growth", sub: "people", action: "اصرف", tier: "human",
      why: "صافي مستحق بعد الحضور والسلف", verify: "الصرف يتسجل بقيد والمستحق يبقى صفر",
      dueAt: null, rootCause: "payroll", impactPiasters: g.payroll.totalDuePiasters, urgency: 5 });
  if (mgmt && !scope && g.payroll.unmarkedToday > 0)
    push({ id: "attendance", text: `${ar(g.payroll.unmarkedToday)} موظف حضورهم لسه ما اتسجلش النهاردة`,
      meta: "قبل ما اليوم يقفل", screen: "growth", sub: "people", action: "سجّل الحضور", tier: "go",
      why: "حضور ناقص بيبوظ صافي المرتب", verify: "كل موظف له حالة حضور النهاردة",
      dueAt: null, rootCause: "payroll", impactPiasters: 0,
      impactBasis: "estimated", urgency: 6 });
  // branchId اختياري في العقد — غيابه مش تصريح مرور لنطاق مربوط، الاسم هو الحكم
  const deliveryInScope = (o: typeof g.delivery.orders[number]) => o.branchId
    ? inScope(o.branchId)
    : !scope || nameInScope(o.branchName);
  const openDelivery = g.delivery.orders.filter(o =>
    ["NEW", "PREPARING", "OUT_FOR_DELIVERY"].includes(o.status)
    && deliveryInScope(o) && !(t(o.createdAt) > now));
  const staleDelivery = openDelivery.filter(o => now - t(o.createdAt) > 3 * H)
    .sort((a, b) => t(a.createdAt) - t(b.createdAt));
  if (staleDelivery.length) push({ id: "delivery-stale", text: `${ar(staleDelivery.length)} طلب توصيل مفتوح من أكتر من ٣ ساعات`,
    meta: staleDelivery[0].branchName, screen: "growth", sub: "delivery", action: "تابع التوصيل", tier: "go",
    why: "طلب قديم لسه ما اتسلمش", verify: "يتسلم أو يتلغي ويرجع مخزونه",
    dueAt: staleDelivery[0].createdAt, rootCause: "delivery",
    impactPiasters: staleDelivery.reduce((a, o) => a + pos(o.totalPiasters), 0), urgency: 8 });
  else if (openDelivery.length) push({ id: "delivery", text: `${ar(openDelivery.length)} طلب توصيل لسه مفتوح`,
    meta: openDelivery[0].branchName, screen: "growth", sub: "delivery", action: "تابع التوصيل", tier: "go",
    why: "طلبات في التحضير أو الطريق", verify: "كل طلب يوصل لحالة نهائية", dueAt: openDelivery[0].createdAt,
    rootCause: "delivery",
    impactPiasters: openDelivery.reduce((a, o) => a + pos(o.totalPiasters), 0), urgency: 6 });
  const shortDelivery = g.delivery.orders.filter(o => o.status === "DELIVERED" && (o.shortPiasters ?? 0) > 0 && deliveryInScope(o) && !(t(o.createdAt) > now))
    .sort((a, b) => t(a.createdAt) - t(b.createdAt));
  if (shortDelivery.length && mgmt) push({ id: "delivery-short", text: `${ar(shortDelivery.length)} توصيلة اتسلمت وناقص قبضها`,
    meta: shortDelivery[0].branchName, screen: "growth", sub: "delivery", action: "حصّل الناقص", tier: "human",
    why: "اتسلمت بأقل من قيمتها", verify: "الناقص يتحصل أو يبقى آجل باسم العميل", dueAt: shortDelivery[0].createdAt,
    rootCause: "delivery",
    impactPiasters: shortDelivery.reduce((a, o) => a + pos(o.shortPiasters), 0), urgency: 6 });
  const etaFailedDocs = g.eta.documents.filter((d) => d.status === "FAILED");
  if (mgmt && !scope && g.eta.failed > 0) push({ id: "eta-failed", text: `${ar(g.eta.failed)} فاتورة إلكترونية فشلت`,
    meta: "محتاجة إعادة محاولة", screen: "accounting", sub: "eta", action: "راجعها", tier: "go",
    why: "مستندات ETA في حالة فشل", verify: "إعادة المحاولة تنجح أو السبب يتصلح",
    dueAt: null, rootCause: "eta-queue",
    impactPiasters: etaFailedDocs.reduce((a, d) => a + pos(d.totalPiasters), 0),
    impactBasis: etaFailedDocs.length >= g.eta.failed ? "measured" : "estimated",
    urgency: 6 });
  const etaOld = g.eta.documents.filter(d => ["QUEUED", "READY"].includes(d.status) && now - t(d.createdAt) > 24 * H)
    .sort((a, b) => t(a.createdAt) - t(b.createdAt));
  if (mgmt && !scope && etaOld.length) push({ id: "eta-old", text: `${ar(etaOld.length)} فاتورة إلكترونية مستنية إرسال من أكتر من يوم`,
    meta: "ما اتبعتتش ولا فشلت", screen: "accounting", sub: "eta", action: "راجع الطابور", tier: "go",
    why: "طابور واقف — اعتماد أو بيانات ناقصة", verify: "الطابور يتحرك أو يتصرح إنه مقفول لحد الاعتماد",
    dueAt: etaOld[0].createdAt, rootCause: "eta-queue",
    impactPiasters: etaOld.reduce((a, d) => a + pos(d.totalPiasters), 0), urgency: 5 });

  /* فلوس وموردين وفروع */
  const dead = data.deadLetters
    .filter(d => (!scope || nameInScope(d.branchName)) && !(t(d.firstSeenAt) > now))
    .sort((a, b) => t(a.firstSeenAt) - t(b.firstSeenAt));
  if (mgmt && dead.length) push({ id: "dead", text: `${ar(dead.length)} فاتورة أوفلاين مستنية مراجعة`,
    meta: dead[0].branchName ?? "", screen: "settings", action: "راجعها", tier: "human",
    why: "بيع أوفلاين ما دخلش الدفاتر", verify: "كل فاتورة تتراجع وتدخل أو تترفض بسبب",
    dueAt: dead[0].firstSeenAt, impactPiasters: dead.reduce((a, d) => a + pos(d.totalPiasters), 0), urgency: 8 });
  if (mgmt && !scope) {
    // رصيد مورد عام من غير فرع — مدير مربوط ما يشوفش مستحق كل الفروع
    const dueAll = data.ops.supplierBalances.filter(s => s.duePiasters > 0)
      .sort((a, b) => b.duePiasters - a.duePiasters);
    const due = dueAll[0];
    if (due) push({ id: "supplier-due", text: `مستحق لـ${due.name}`, meta: "أكبر رصيد موردين",
      screen: "accounting", sub: "suppliers", action: "راجع الموردين", tier: "human",
      why: "مشتريات لسه ما اتدفعتش"
        + (dueAll.length > 1 ? ` — ولسه ${dueAll.length - 1} مورد له مستحق` : ""),
      verify: "دفعة تتسجل أو ميعاد يتفق عليه",
      dueAt: null, impactPiasters: due.duePiasters, urgency: 3, lane: "plan" });
    const creditAll = data.ops.supplierBalances.filter(s => s.duePiasters < 0)
      .sort((a, b) => a.duePiasters - b.duePiasters);
    const receivable = creditAll[0];
    if (receivable) push({ id: "supplier-credit", text: `لينا رصيد دائن عند ${receivable.name}`,
      meta: "دفعنا زيادة عن المشتريات", screen: "accounting", sub: "suppliers", action: "استرده", tier: "human",
      why: "فلوسنا عند المورد من غير بضاعة"
        + (creditAll.length > 1 ? ` — ولسه ${creditAll.length - 1} مورد عنده رصيد لينا` : ""),
      verify: "يسترد أو يخصم من طلب جاي",
      dueAt: null, impactPiasters: -receivable.duePiasters, urgency: 4, lane: "plan" });
  }
  if (mgmt) {
    // هدف صفر = مفيش هدف مسجل أصلًا، مش فرع عند ٠٪
    const weak = [...data.owner.rows].filter(r => inScope(r.branchId)
        && Number.isFinite(r.targetPct) && r.targetPct >= 0
        && (data.branches.find(b => b.id === r.branchId)?.targetPiasters ?? 0) > 0)
      .sort((a, b) => a.targetPct - b.targetPct)[0];
    if (weak && weak.targetPct < 60) {
      const target = pos(data.branches.find(b => b.id === weak.branchId)?.targetPiasters);
      const whyParts = [
        Number.isFinite(weak.marginPct) ? `هامشه ${weak.marginPct.toFixed(1)}٪` : "",
        Number.isFinite(weak.wastePct) ? `هالكه ${weak.wastePct.toFixed(1)}٪` : "",
      ].filter(Boolean);
      push({ id: "weak-branch", text: `${weak.branchName} عند ${Math.floor(weak.targetPct)}٪ بس من الهدف`,
        meta: "أضعف فرع في الفترة", screen: "owner", action: "شوف الفرع", tier: "human",
        why: whyParts.length ? whyParts.join(" و") : "تحت ٦٠٪ من هدف الفترة",
        verify: "سبب الضعف يتحدد وخطة فرع تتحط", dueAt: null,
        // الأثر = العجز عن الهدف، مش مبيعات اتحققت فعلًا
        rootCause: "period-performance",
        impactPiasters: Math.max(0, target - pos(weak.salesPiasters)),
        urgency: 4, lane: "plan" });
    }
    if (!scope && (data.owner.netProfitPiasters ?? 0) < 0)
      push({ id: "net-negative", text: "صافي الفترة سالب من القيود", meta: "الإيراد مش مغطي التكلفة والمصروفات",
        screen: "owner", action: "شوف الصافي", tier: "human",
        why: "قيود P&L بتقول خسارة", verify: "أكبر بند خسارة يتحدد ويتعالج", dueAt: null,
        rootCause: "period-performance",
        impactPiasters: Math.abs(data.owner.netProfitPiasters ?? 0), urgency: 6 });
    const tempPins = data.users.filter(u => u.active && u.mustChangePin);
    if (role === "OWNER" && tempPins.length)
      push({ id: "temp-pins", text: `${ar(tempPins.length)} مستخدم لسه برقم مؤقت`,
        meta: "أمان الدخول", screen: "settings", action: "راجع المستخدمين", tier: "human",
        why: "رقم مؤقت معروف = باب مفتوح", verify: "كل مستخدم غيّر رقمه", dueAt: null,
        impactPiasters: 0, impactBasis: "estimated", urgency: 5 });
  }

  /* رسايل: عاجلة، واللي عليّا أنا */
  // القناة هي الحكم مش فرع الرسالة: MANAGEMENT بفرع ما توصلش لكاشيره،
  // وFACTORY ما توصلش لغير المصنع، والمسندة/المنشأة توصل لصاحبها دايمًا.
  const msgVisible = (m: typeof data.messages[number]) => {
    if (m.assigneeId === data.user.id || m.createdById === data.user.id) return true;
    if (mgmt && !data.user.branchId) return true;
    switch (m.channel) {
      case "ALL": return true;
      case "FACTORY": return factory;
      case "BRANCH": return !!m.branchId && m.branchId === data.user.branchId;
      case "MANAGEMENT": return mgmt && (!m.branchId || m.branchId === data.user.branchId);
      default: return false;
    }
  };
  const msgOpen = (m: typeof data.messages[number]) =>
    ["OPEN", "ACKED"].includes(m.status);
  const byCreated = (a: { createdAt: string }, b: { createdAt: string }) => {
    const av = t(a.createdAt), bv = t(b.createdAt);
    return (Number.isFinite(av) ? av : Infinity) - (Number.isFinite(bv) ? bv : Infinity);
  };
  const urgent = data.messages.filter(m => msgOpen(m) && m.priority === "URGENT"
      && msgVisible(m) && !(t(m.createdAt) > now))
    .sort(byCreated);
  if (urgent.length) push({ id: "urgent-msg", text: `${ar(urgent.length)} رسالة عاجلة مستنية`,
    meta: `أقدمها: ${ar(urgent[0].title)}`, screen: "executive", action: "افتح المراسلات", tier: "go",
    why: "عاجلة ولسه ما خلصتش", verify: "تتشاف وتتقفل أو تتعين لحد", dueAt: urgent[0].createdAt,
    rootCause: "messages", impactPiasters: 0, impactBasis: "estimated", urgency: 8 });
  const mine = data.messages.filter(m => msgOpen(m) && m.assigneeId === data.user.id
    && m.priority !== "URGENT" && now - t(m.createdAt) > 24 * H)
    .sort(byCreated);
  if (mine.length) push({ id: "my-tasks-old", text: `${ar(mine.length)} مهمة عليك من أكتر من يوم`,
    meta: mine[0].title, screen: "executive", action: "افتح المراسلات", tier: "go",
    why: "متعينة باسمك ولسه مفتوحة", verify: "تخلص أو ترجع لصاحبها بسبب", dueAt: mine[0].createdAt,
    rootCause: "messages", impactPiasters: 0, impactBasis: "estimated", urgency: 5 });

  const dueVal = (a: ErxAction) => {
    const v = t(a.dueAt); return Number.isFinite(v) ? v : Number.POSITIVE_INFINITY;
  };
  // الترتيب بالدرجة (أثر مقاس لوغاريتمي + استعجال) مش بالـlane:
  // lane أولًا كان بيدوس فرق أثر مرتبتين. تعادل الدرجة: الأقدم
  // ميعادًا الأول، وبعده ترتيب الإدخال — sort ثابت في JS.
  return out.sort((a, b) => b.score - a.score || dueVal(a) - dueVal(b));
}

/** ملخص الطابور الصادق: عدّ ومسارات وأثر مقاس مجموع على الجذور
 *  (الأفعال اتجمعت أصلًا فمفيش عدّ مزدوج) وعدد غير المقاس.
 *  ده بديل رقم «تميّز التشغيل» اللي كان أوزان مخترعة. */
export function erxQueueSummary(data: Snapshot, now = Date.now()): ErxQueueSummary {
  const blocked = erxBlocked(data);
  const actions = blocked ? [] : erxActions(data, now);
  const lanes: Record<ErxLane, number> = { now: 0, today: 0, plan: 0 };
  let measuredImpactPiasters = 0, measuredCount = 0, unmeasuredCount = 0;
  for (const a of actions) {
    lanes[a.lane]++;
    if (a.impactBasis === "measured") {
      measuredCount++;
      measuredImpactPiasters += a.impactPiasters;
    } else unmeasuredCount++;
  }
  return { total: actions.length, lanes, measuredImpactPiasters,
    measuredCount, unmeasuredCount, blocked };
}

/** @deprecated رقم التميّز اتشال: score دايمًا null والأسباب حقائق
 *  الطابور (delta صفر، مفيش خصومات مخترعة). استخدم erxQueueSummary. */
export function erxExcellence(data: Snapshot, now = Date.now()): ErxExcellence {
  const summary = erxQueueSummary(data, now);
  const drivers = summary.blocked
    ? [{ label: "الحساب مش مربوط بدور أو فرع معروف", delta: 0 }]
    : summary.total === 0 ? []
    : [
        { label: `${ar(summary.lanes.now)} دلوقتي، ${ar(summary.lanes.today)} النهاردة، ${ar(summary.lanes.plan)} في الخطة`, delta: 0 },
        ...(summary.measuredCount
          ? [{ label: `أثر مقاس على المحك ${ar(Math.round(summary.measuredImpactPiasters / 100))} ج`, delta: 0 }] : []),
        ...(summary.unmeasuredCount
          ? [{ label: `${ar(summary.unmeasuredCount)} فعل أثره غير مقاس`, delta: 0 }] : []),
      ];
  return { score: null, drivers, lanes: summary.lanes, summary };
}

/** ملخص تنفيذي واحد للصوت والبسيط: أهم فعل وليه وبعده إيه. */
export function erxBrief(data: Snapshot, now = Date.now()): ErxBrief {
  const actions = erxActions(data, now);
  const summary = erxQueueSummary(data, now);
  const top = actions.slice(0, 3);
  const when = top[0]?.lane === "plan" ? "في الخطة"
    : top[0]?.lane === "today" ? "النهاردة" : "دلوقتي";
  const headline = erxBlocked(data)
    ? "الحساب مش مربوط بدور أو فرع معروف — مفيش طابور تنفيذ."
    : top.length
      ? `أهم حاجة ${when}: ${top[0].text} — ${top[0].why}.`
      : "مفيش حاجة مستنية تنفيذ. الدنيا نضيفة.";
  return { headline, top, total: actions.length, lanes: summary.lanes,
    excellence: null, summary };
}

/** تحقق بعد التنفيذ: قارن طابور قبل وبعد — اللي اختفى اتنفذ،
 *  واللي فضل لسه مستني، والجديد ظهر أثناء الشغل. */
export function erxVerify(before: ErxAction[], after: ErxAction[]):
  { resolved: string[]; still: string[]; appeared: string[];
    improved: string[]; worsened: string[] } {
  const first = (list: ErxAction[]) => {
    const m = new Map<string, ErxAction>();
    for (const x of list) if (!m.has(x.id)) m.set(x.id, x);
    return m;
  };
  const b = first(before), a = first(after);
  const still = [...b.keys()].filter(id => a.has(id));
  // فعل مجمّع نقص أثره من ٥٠٠ ألف لـ٥٠ ألف تقدم جزئي، مش «لسه» وخلاص
  const delta = (id: string) =>
    pos(a.get(id)!.impactPiasters) - pos(b.get(id)!.impactPiasters);
  return {
    resolved: [...b.keys()].filter(id => !a.has(id)),
    still,
    appeared: [...a.keys()].filter(id => !b.has(id)),
    improved: still.filter(id => delta(id) < 0),
    worsened: still.filter(id => delta(id) > 0),
  };
}
