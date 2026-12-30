/** بحوث عمليات الملكة — محرك قرار نقى وحتمي من بيانات حقيقية، من غير أي رقم
 *  ثابت متنكر في شكل ذكاء. كل توصية مربوطة بمدخلاتها: لو البيانات أو
 *  الاقتصاديات (سعر/تكلفة/مهلة) مش موجودة، الدالة بترجع null أو بتعلن
 *  الأساس اللي حسبت عليه — مفيش توقّع ولا توصية متلفقة.
 *
 *  النماذج:
 *  1) توقّع طلب: تصنيف Syntetos–Boylan (ADI × CV²). الطلب المنتظم =
 *     Holt مخمّد (مستوى+اتجاه) على سلسلة منزوعة موسمية يوم الأسبوع،
 *     ومؤشرات الأسبوع منكمشة (shrinkage) ناحية ١ حسب عدد المشاهدات،
 *     وتحديث مستوى Huber عشان يوم شاذ واحد ما يحرّكش الخطة كلها.
 *     الطلب المتقطع/المتكتل = SBA (Croston مصحح الانحياز).
 *  2) عدم يقين: بواقي rolling-origin (كل يوم اتوقع من اللي قبله بس)
 *     → σ وفترة تنبؤ ٨٠٪ تجريبية، وbacktest بـ WAPE/Bias/RMSE/تغطية
 *     الفترة جنب MAPE (الـMAPE لوحده منحاز وبيتجاهل أيام الصفر).
 *  3) قرار إنتاج قابل للتلف: newsvendor — كسر حرج Cu/(Cu+Co) من
 *     هامش ضايع مقابل تكلفة هالك، أو مستوى خدمة صريح؛ مع هالك ونقص
 *     متوقعين بدالة الخسارة الطبيعية، وسقف عمر صلاحية وحد أدنى تشغيلة.
 *  4) تحويل مقابل إنتاج: فائض فرع فوق احتياطيه (هدفه الخدمي) يغطي
 *     عجز فرع تاني قبل ما ننتج جديد — والباقي بس هو اللي يتنتج.
 *  5) إعادة طلب خامات: نقطة طلب = طلب مهلة + مخزون أمان
 *     z·√(Lσd²+μ²σL²)، وكمية EOQ بسقف انتهاء صلاحية وتقريب عبوة.
 *  6) هالك متعلَّم: تجميع مرجح بالحداثة + انكماش بايزي ناحية متوقع
 *     الوصفة (prior) مع فترة مصداقية — تشغيلات قليلة ما تعملش يقين كاذب.
 *  7) مخاطر: احتمال نفاد، واحتمال/كمية انتهاء صلاحية متوقعة.
 *
 *  التوافق: كل التواقيع والحقول القديمة زي ما هي؛ الجديد حقول اختيارية
 *  ومدخلات اختيارية — اللي مش بيمررها بياخد نفس سلوك قبل كده. */

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const clean = (v: number) => (Number.isFinite(v) ? Math.max(0, v) : 0);
/** سلسلة طلب صافي: يوم مرتجعاته أكتر من بيعه سالب حقيقي، قصّه لصفر
 *  بيضخّم الطلب. السالب يفضل في السلسلة، والناتج بس ما ينزلش تحت صفر. */
const cleanSeries = (xs: number[]) => xs.map((v) => (Number.isFinite(v) ? v : 0));
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const round1 = (v: number) => Math.round(v * 10) / 10;

/* ===== توزيع طبيعي: CDF/PDF وعكسه (Acklam) — حتمي من غير مكتبات ===== */
export function normPdf(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}
export function normCdf(z: number): number {
  // تقريب Abramowitz–Stegun 26.2.17 (خطأ < 7.5e-8)
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const p = normPdf(z) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}
export function normInv(p: number): number {
  const q = clamp(p, 1e-9, 1 - 1e-9);
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285984469534e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239e0];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838e0, -2.549732539343734e0, 4.374664141464968e0, 2.938163982698783e0];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996e0, 3.754408661907416e0];
  const plow = 0.02425;
  if (q < plow) {
    const r = Math.sqrt(-2 * Math.log(q));
    return (((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) /
      ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1);
  }
  if (q > 1 - plow) return -normInv(1 - q);
  const r = q - 0.5, s = r * r;
  return (((((a[0] * s + a[1]) * s + a[2]) * s + a[3]) * s + a[4]) * s + a[5]) * r /
    (((((b[0] * s + b[1]) * s + b[2]) * s + b[3]) * s + b[4]) * s + 1);
}
/** دالة الخسارة: E[(D−Q)+] نقص متوقع، وE[(Q−D)+] فائض متوقع لطلب ~N(μ,σ²). */
function expectedShortage(mu: number, sigma: number, q: number): number {
  if (sigma <= 0) return Math.max(0, mu - q);
  const z = (q - mu) / sigma;
  return sigma * normPdf(z) - (q - mu) * (1 - normCdf(z));
}
function expectedLeftover(mu: number, sigma: number, q: number): number {
  if (sigma <= 0) return Math.max(0, q - mu);
  const z = (q - mu) / sigma;
  return (q - mu) * normCdf(z) + sigma * normPdf(z);
}

/* ================= تصنيف الطلب وتوقّعه ================= */
export type DemandClass = "smooth" | "erratic" | "intermittent" | "lumpy";
export interface DemandProfile {
  adi: number;          // متوسط الفترة بين أيام البيع
  cv2: number;          // مربع معامل اختلاف أحجام البيع غير الصفرية
  category: DemandClass;
}
/** Syntetos–Boylan: حدود ADI=1.32 وCV²=0.49. */
export function classifyDemand(series: number[]): DemandProfile | null {
  const xs = cleanSeries(series);
  const nz = xs.filter((v) => v > 0);
  if (xs.length < 7 || nz.length < 4) return null;
  const adi = xs.length / nz.length;
  const m = mean(nz);
  const cv2 = m > 0 ? mean(nz.map((v) => (v - m) ** 2)) / (m * m) : 0;
  const category: DemandClass =
    adi <= 1.32 ? (cv2 <= 0.49 ? "smooth" : "erratic") : cv2 <= 0.49 ? "intermittent" : "lumpy";
  return { adi: round1(adi * 100) / 100, cv2: round1(cv2 * 100) / 100, category };
}

export interface Forecast {
  /** الكمية المتوقعة لبكرة (qtyMilli أو قرش حسب السلسلة) */
  qty: number;
  /** متوسط يومي آخر ٢٨ يوم كامل */
  dailyAvg: number;
  /** اتجاه آخر ٧ أيام مقابل اللي قبلها ٪ */
  trendPct: number;
  /** عدد الأيام الكاملة اللي اتبنى عليها */
  days: number;
  /** أيام فيها بيع فعلي */
  activeDays: number;
  /** فترة تنبؤ ٨٠٪ من بواقي rolling-origin — null لو البواقي مش كفاية */
  loQty: number | null;
  hiQty: number | null;
  /** انحراف خطأ التوقّع اليومي (RMSE البواقي) — أساس الأمان/newsvendor */
  sigmaQty: number | null;
  method: "holt-weekday" | "sba";
  category: DemandClass;
  /** مؤشر يوم أسبوع بكرة بعد الانكماش (١ = يوم عادي) */
  weekdayFactor: number;
  /** أيام صفر متتالية في آخر السلسلة — منتج ميت بيبان هنا مش بيختفي */
  trailingZeroDays: number;
  /** لا بيع من أسبوعين+: التوقّع مضمحل ولازم يتعامل كراكد مش كطلب حي */
  stale: boolean;
}

interface CoreForecast { qty: number; level: number; trendPerDay: number; factor: number; method: Forecast["method"]; category: DemandClass }

/** مؤشرات أسبوع منكمشة: index = 1 + (raw−1)·n/(n+2)، محصورة [0.55,1.75].
 *  مشاهدتين بس لليوم ما يعملوش «الجمعة ضعف» بيقين كاذب. */
function weekdayIndices(series: number[], weekdays: number[]): number[] {
  const overall = mean(series);
  return Array.from({ length: 7 }, (_, d) => {
    const same = series.filter((_, i) => weekdays[i] === d);
    if (!same.length || overall <= 0) return 1;
    const raw = mean(same) / overall;
    return clamp(1 + (raw - 1) * (same.length / (same.length + 2)), 0.55, 1.75);
  });
}

/** أصفار قبل أول بيع (محل/صنف جديد) مش طلب صفري — بتتقص قبل أي حساب،
 *  وإلا صنف اتولد من أسبوع يبان متقطع وتوقّعه ينهار. الأصفار اللي بعد
 *  أول بيع حقيقية وبتفضل. */
export function trimLeadingZeros(series: number[], weekdays: number[]): { xs: number[]; wd: number[] } {
  const cleanXs = cleanSeries(series);
  const first = cleanXs.findIndex((v) => v > 0);
  if (first <= 0) return { xs: cleanXs, wd: weekdays.slice(0, cleanXs.length) };
  return { xs: cleanXs.slice(first), wd: weekdays.slice(first, cleanXs.length) };
}

function coreForecast(series: number[], weekdays: number[], tomorrowWeekday: number): CoreForecast | null {
  const { xs, wd } = trimLeadingZeros(series, weekdays);
  weekdays = wd;
  const profile = classifyDemand(xs);
  if (!profile || mean(xs) <= 0) return null;
  const idx = weekdayIndices(xs, weekdays);
  const factor = idx[clamp(Math.round(tomorrowWeekday), 0, 6)] ?? 1;

  if (profile.category === "intermittent" || profile.category === "lumpy") {
    // SBA: حجم بيع z وفترة بين بيع p، كل واحد EWMA ‏α=0.15، وتصحيح (1−α/2).
    // موسمية الأسبوع في بيانات متقطعة ضعيفة الدليل → انكماش إضافي للنص.
    // SBA (Croston مصحح) + اضمحلال رقابي: لو آخر بيع من أطول من الفترة
    // المعتادة بين البيع، التوقّع بيضمحل أسيًا — منتج مات ما يفضلش عايش
    // على آخر حجم، والمتقطع المنتظم ما بيتعاقبش في أيام الصفر العادية.
    const alpha = 0.15;
    let z = 0, p = 1, since = 0, seen = false;
    for (const v of xs) {
      since++;
      if (v > 0) {
        if (!seen) { z = v; p = since; seen = true; }
        else { z = alpha * v + (1 - alpha) * z; p = alpha * since + (1 - alpha) * p; }
        since = 0;
      }
    }
    if (!seen || p <= 0) return null;
    const overdue = Math.max(0, since - p);
    const decay = Math.exp(-overdue / Math.max(1, p));
    // مرتجعات صافية (أيام سالبة) بتخصم من معدل الطلب الإيجابي بنسبة
    // الصافي للموجب — ما تتقصش لصفر ولا تختفي من SBA.
    const posMean = mean(xs.map((v) => Math.max(0, v)));
    const netRatio = posMean > 0 ? clamp(mean(xs) / posMean, 0, 1) : 1;
    const base = (1 - alpha / 2) * (z / p) * decay * netRatio;
    const f = 1; // موسمية أسبوع على متقطع ضجيج — من غير عامل
    return { qty: Math.max(0, base * f), level: base, trendPerDay: 0, factor: f, method: "sba", category: profile.category };
  }

  // Holt مخمّد على المنزوع موسميًا: مستوى α=0.3، اتجاه β=0.1، تخميد φ=0.85.
  // ابتكار Huber: قفزة يوم واحد تنقص عند ±75٪ من المستوى قبل ما تحرّكه.
  const alpha = 0.3, beta = 0.1, phi = 0.85;
  const des = xs.map((v, i) => v / (idx[weekdays[i]] ?? 1));
  // تهيئة المستوى من أول أسبوع — بداية صفرية (قبل أول بيع) ما تخنقش
  // المستوى للأبد مع قص Huber النسبي.
  let level = mean(des.slice(0, Math.min(7, des.length))) || mean(des), trend = 0;
  for (let i = 1; i < des.length; i++) {
    const pred = level + phi * trend;
    const scale = Math.max(level, mean(des) * 0.5, 1);
    const innov = clamp(des[i] - pred, -0.75 * scale, 0.75 * scale);
    const newLevel = pred + alpha * innov;
    trend = beta * (newLevel - level) + (1 - beta) * phi * trend;
    level = Math.max(0, newLevel);
  }
  // مساهمة الاتجاه ليوم واحد محصورة ±15٪ من المستوى — اتجاه ما يبقاش انفجار.
  const trendStep = clamp(phi * trend, -0.15 * level, 0.15 * level);
  return {
    qty: Math.max(0, (level + trendStep) * factor),
    level, trendPerDay: trendStep, factor, method: "holt-weekday", category: profile.category,
  };
}

/** بواقي rolling-origin لآخر ≤١٤ يوم: كل يوم اتوقع باللي قبله بس. */
function rollingResiduals(series: number[], weekdays: number[], maxDays = 14): number[] {
  const xs = cleanSeries(series);
  const out: number[] = [];
  for (let i = Math.max(7, xs.length - maxDays); i < xs.length; i++) {
    const f = coreForecast(xs.slice(0, i), weekdays.slice(0, i), weekdays[i]);
    if (f) out.push(xs[i] - f.qty);
  }
  return out;
}
const quantile = (sorted: number[], q: number) => {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

/** سلسلة يومية كاملة (الأقدم ← الأحدث، من غير النهاردة الناقص) +
 *  يوم أسبوع بكرة (0=الأحد) وأيام أسبوع السلسلة بنفس الترتيب.
 *  بوابة صدق: أقل من ٧ أيام كاملة أو أقل من ٤ أيام بيع = لا توقّع. */
export function forecastTomorrow(series: number[], weekdays: number[], tomorrowWeekday: number): Forecast | null {
  const { xs, wd } = trimLeadingZeros(series, weekdays);
  weekdays = wd;
  if (xs.length < 7 || xs.filter((v) => v > 0).length < 4) return null; // بوابة صدق
  const core = coreForecast(xs, weekdays, tomorrowWeekday);
  if (!core) return null;
  let trailingZeroDays = 0;
  for (let i = xs.length - 1; i >= 0 && xs[i] <= 0; i--) trailingZeroDays++;
  const dailyAvg = mean(xs);
  const last7 = mean(xs.slice(-7));
  const prev7 = mean(xs.slice(-14, -7));
  const residuals = rollingResiduals(xs, weekdays);
  let sigmaQty: number | null = null, loQty: number | null = null, hiQty: number | null = null;
  if (residuals.length >= 3) {
    // أرضية عدم يقين: بواقي صفر (سلسلة ثابتة) مش يقين — σ ما تنزلش عن
    // ٣٪ من التوقّع، والفترة ما تنكمشش لنقطة واحدة كاذبة.
    const sigmaFloor = Math.max(1, core.qty * 0.03);
    sigmaQty = Math.round(Math.max(Math.sqrt(mean(residuals.map((e) => e * e))), sigmaFloor));
    if (residuals.length >= 8) {
      const s = [...residuals].sort((a, b) => a - b);
      loQty = Math.max(0, Math.round(Math.min(core.qty, core.qty + quantile(s, 0.1), core.qty - 1.2816 * sigmaFloor)));
      hiQty = Math.round(Math.max(core.qty, core.qty + quantile(s, 0.9), core.qty + 1.2816 * sigmaFloor));
    } else {
      loQty = Math.max(0, Math.round(core.qty - 1.2816 * sigmaQty));
      hiQty = Math.round(core.qty + 1.2816 * sigmaQty);
    }
  }
  return {
    qty: Math.max(0, Math.round(core.qty)),
    dailyAvg: Math.round(dailyAvg),
    trendPct: prev7 > 0 ? ((last7 - prev7) / prev7) * 100 : 0,
    days: xs.length,
    activeDays: xs.filter((v) => v > 0).length,
    loQty, hiQty, sigmaQty,
    method: core.method, category: core.category,
    weekdayFactor: Math.round(core.factor * 1000) / 1000,
    trailingZeroDays, stale: trailingZeroDays >= 14,
  };
}

/** توقّع أفق أيام (لعمر الصلاحية/التغطية): اتجاه مخمّد هندسيًا
 *  Σφ^h، وσ بتكبر √h — تقريب معلن، مش ادعاء استقلال كامل. */
export function forecastHorizon(
  series: number[], weekdays: number[], futureWeekdays: number[],
): { qty: number; loQty: number | null; hiQty: number | null; sigmaQty: number | null }[] | null {
  const { xs, wd } = trimLeadingZeros(series, weekdays);
  weekdays = wd;
  const first = futureWeekdays.length ? coreForecast(xs, weekdays, futureWeekdays[0]) : null;
  if (!first) return null;
  const idx = weekdayIndices(xs, weekdays);
  const residuals = rollingResiduals(xs, weekdays);
  const sigma1 = residuals.length >= 3 ? Math.sqrt(mean(residuals.map((e) => e * e))) : null;
  const phi = 0.85;
  return futureWeekdays.map((wd, h) => {
    const steps = h + 1;
    const trendSum = first.method === "sba" ? 0
      : clamp(first.trendPerDay * ((1 - phi ** steps) / (1 - phi)), -0.15 * first.level * steps, 0.15 * first.level * steps);
    const factor = first.method === "sba" ? 1 : (idx[wd] ?? 1);
    const qty = Math.max(0, (first.level + trendSum) * factor);
    const sigma = sigma1 === null ? null : sigma1 * Math.sqrt(steps);
    return {
      qty: Math.round(qty),
      loQty: sigma === null ? null : Math.max(0, Math.round(qty - 1.2816 * sigma)),
      hiQty: sigma === null ? null : Math.round(qty + 1.2816 * sigma),
      sigmaQty: sigma === null ? null : Math.round(sigma),
    };
  });
}

export interface Backtest {
  mapePct: number; days: number;
  /** WAPE: Σ|خطأ|/Σفعلي — أصدق من MAPE مع أيام صغيرة/صفرية */
  wapePct: number;
  /** انحياز موقع: موجب = بنتوقع أقل من الفعلي بانتظام */
  biasPct: number;
  maeQty: number; rmseQty: number;
  /** نسبة الأيام اللي الفعلي وقع فيها جوه فترة ٨٠٪ المعلنة */
  coverage80Pct: number | null;
}
/** خطأ التوقّع الحقيقي: نتوقّع كل يوم من آخر ٧ أيام كاملة بالبيانات
 *  اللي كانت قبله بس، ونقارن بالفعلي. أيام الصفر بتتحسب في WAPE/Bias
 *  (توقّع بيع في يوم صفر خطأ حقيقي) وبتخرج من MAPE بس. */
export function backtestMape(series: number[], weekdays: number[]): Backtest | null {
  const { xs, wd } = trimLeadingZeros(series, weekdays);
  weekdays = wd;
  const pctErrs: number[] = [];
  let absSum = 0, actSum = 0, errSum = 0, sqSum = 0, scored = 0, covered = 0, coverable = 0;
  for (let i = Math.max(7, xs.length - 7); i < xs.length; i++) {
    const f = forecastTomorrow(xs.slice(0, i), weekdays.slice(0, i), weekdays[i]);
    if (!f) continue;
    const err = xs[i] - f.qty;
    scored++; absSum += Math.abs(err); actSum += xs[i]; errSum += err; sqSum += err * err;
    if (xs[i] > 0) pctErrs.push(Math.abs(err) / xs[i]);
    if (f.loQty !== null && f.hiQty !== null) { coverable++; if (xs[i] >= f.loQty && xs[i] <= f.hiQty) covered++; }
  }
  // المتقطع: أيام البيع في آخر أسبوع ممكن تبقى ١–٢، وWAPE لسه صالحة —
  // اشتراط ٣ أيام بيع كان بيخفي الخطأ بالظبط عند الأصناف المتقطعة.
  if (scored < 3 || actSum <= 0) return null;
  return {
    mapePct: pctErrs.length >= 3 ? mean(pctErrs) * 100 : (absSum / actSum) * 100,
    days: scored,
    wapePct: (absSum / actSum) * 100,
    biasPct: (errSum / actSum) * 100,
    maeQty: Math.round(absSum / scored),
    rmseQty: Math.round(Math.sqrt(sqSum / scored)),
    coverage80Pct: coverable >= 3 ? round1((covered / coverable) * 100) : null,
  };
}

/* ================= هالك متعلَّم بانكماش بايزي ================= */
export interface WasteRun { expectedQtyMilli: number; wasteQtyMilli: number; /** عمر التشغيلة بالأيام — اختياري للترجيح بالحداثة */ ageDays?: number }
export interface LearnedWaste {
  bps: number; runs: number;
  /** فترة مصداقية تقريبية ٩٠٪ — واسعة بصدق لما التشغيلات قليلة */
  ciLoBps: number; ciHiBps: number;
  /** وزن الـprior الفعلي بوحدة كمية — صفر يعني مفيش prior اتمرر */
  priorWeightQtyMilli: number;
}
/** هالك متعلَّم من تشغيلات فعلية: ترجيح حداثة (نص عمر ٢٨ يوم لو العمر
 *  معروف) + انكماش ناحية prior الوصفة بوزن افتراضي = تشغيلتين نموذجيتين
 *  (وسيط المتوقع ×٢) لو prior اتمرر. أقل من ٣ تشغيلات = null. */
export function learnedWasteDetail(
  runs: WasteRun[], opts?: { priorBps?: number; priorWeightQtyMilli?: number },
): LearnedWaste | null {
  const valid = runs.filter((r) => r.expectedQtyMilli > 0);
  const exp = valid.reduce((a, r) => a + r.expectedQtyMilli, 0);
  if (valid.length < 3 || exp <= 0) return null;
  let wExp = 0, wWaste = 0;
  for (const r of valid) {
    const w = r.ageDays !== undefined && Number.isFinite(r.ageDays) ? 0.5 ** (Math.max(0, r.ageDays) / 28) : 1;
    wExp += w * r.expectedQtyMilli;
    wWaste += w * clamp(r.wasteQtyMilli, 0, r.expectedQtyMilli);
  }
  const sorted = valid.map((r) => r.expectedQtyMilli).sort((a, b) => a - b);
  const medianRun = sorted[Math.floor(sorted.length / 2)];
  const priorBps = opts?.priorBps !== undefined ? clamp(opts.priorBps, 0, 10000) : null;
  const priorWeight = priorBps === null ? 0 : Math.max(0, opts?.priorWeightQtyMilli ?? 2 * medianRun);
  const postExp = wExp + priorWeight;
  const postWaste = wWaste + (priorBps === null ? 0 : (priorBps / 10000) * priorWeight);
  const rate = postExp > 0 ? postWaste / postExp : 0;
  // تباين بيتا بوحدات (qtyMilli/1000 = وحدة بيع) كعدد فعّال تقريبي
  const nEff = Math.max(1, postExp / 1000);
  const sd = Math.sqrt(Math.max(0, rate * (1 - rate)) / (nEff + 1));
  return {
    bps: Math.round(rate * 10000),
    runs: valid.length,
    ciLoBps: Math.round(clamp(rate - 1.6449 * sd, 0, 1) * 10000),
    ciHiBps: Math.round(clamp(rate + 1.6449 * sd, 0, 1) * 10000),
    priorWeightQtyMilli: Math.round(priorWeight),
  };
}
/** توافق قديم: من غير prior = تجميع فعلي زي ما كان بالضبط. */
export function learnedWasteBps(runs: WasteRun[], opts?: { priorBps?: number; priorWeightQtyMilli?: number }): number | null {
  return learnedWasteDetail(runs, opts)?.bps ?? null;
}

/* ================= newsvendor ومخزون أمان ومخاطر ================= */
export interface NewsvendorInput {
  forecastQtyMilli: number;
  sigmaQtyMilli: number;
  /** اقتصاديات الوحدة (قرش لكل وحدة بيع كاملة) — أو مستوى خدمة صريح */
  pricePiasters?: number; unitCostPiasters?: number; salvagePiasters?: number;
  /** تكلفة نفاد إضافية فوق الهامش (سمعة/زبون ضايع) — اختيارية ومعلنة */
  stockoutPenaltyPiasters?: number;
  serviceLevel?: number; // 0..1
}
export interface NewsvendorPlan {
  targetQtyMilli: number;
  criticalFractile: number;
  basis: "economics" | "service-level";
  expectedLeftoverQtyMilli: number;
  expectedShortageQtyMilli: number;
  /** احتمال خدمة فعلي عند الهدف */
  servicePct: number;
  /** سعر/تكلفة صفر أو ناقصة: الاقتصاديات مش كاملة والهدف مش مبني عليها */
  economicsIncomplete: boolean;
}
/** هدف مخزون/إنتاج لقابل للتلف: Q* = μ + z(CF)·σ حيث
 *  CF = Cu/(Cu+Co)، Cu هامش ضايع (+عقوبة نفاد)، Co تكلفة − قيمة متبقية.
 *  من غير اقتصاديات ولا مستوى خدمة صريح = null (مش بنخترع تفضيل). */
export function newsvendorPlan(input: NewsvendorInput): NewsvendorPlan | null {
  const mu = clean(input.forecastQtyMilli), sigma = clean(input.sigmaQtyMilli);
  let cf: number, basis: NewsvendorPlan["basis"];
  // تكلفة صفر مش «هالك ببلاش» — دي تكلفة مش متسجلة. CF=١ كان بيضخّم
  // الهدف لآخره على اقتصاديات كاذبة؛ من غير سعر وتكلفة حقيقيين مفيش
  // أساس اقتصادي، ومستوى الخدمة الصريح بس هو اللي يمشي ومعلَّم.
  const econComplete = (input.pricePiasters ?? 0) > 0 && (input.unitCostPiasters ?? 0) > 0;
  if (econComplete) {
    const cu = Math.max(0, input.pricePiasters! - input.unitCostPiasters!) + clean(input.stockoutPenaltyPiasters ?? 0);
    const co = Math.max(0, input.unitCostPiasters! - clean(input.salvagePiasters ?? 0));
    if (cu + co <= 0) return null;
    cf = cu / (cu + co); basis = "economics";
  } else if (input.serviceLevel !== undefined && input.serviceLevel > 0 && input.serviceLevel < 1) {
    cf = input.serviceLevel; basis = "service-level";
  } else return null;
  cf = clamp(cf, 0.05, 0.97);
  const target = Math.max(0, mu + normInv(cf) * sigma);
  return {
    targetQtyMilli: Math.round(target),
    criticalFractile: Math.round(cf * 1000) / 1000,
    basis,
    expectedLeftoverQtyMilli: Math.round(expectedLeftover(mu, sigma, target)),
    expectedShortageQtyMilli: Math.round(expectedShortage(mu, sigma, target)),
    servicePct: round1((sigma > 0 ? normCdf((target - mu) / sigma) : target >= mu ? 1 : 0) * 100),
    economicsIncomplete: !econComplete,
  };
}

/** مخزون أمان ونقطة طلب: σمهلة = √(L·σd² + μ²·σL²). */
export function safetyStock(input: {
  dailyMeanQtyMilli: number; dailySigmaQtyMilli: number;
  leadDays: number; leadSigmaDays?: number; serviceLevel: number;
}): { safetyQtyMilli: number; reorderPointQtyMilli: number; leadDemandQtyMilli: number; leadSigmaQtyMilli: number } | null {
  const mu = clean(input.dailyMeanQtyMilli), sd = clean(input.dailySigmaQtyMilli);
  const L = clean(input.leadDays), sL = clean(input.leadSigmaDays ?? 0);
  if (mu <= 0 || L <= 0 || !(input.serviceLevel > 0 && input.serviceLevel < 1)) return null;
  const leadSigma = Math.sqrt(L * sd * sd + mu * mu * sL * sL);
  const safety = Math.max(0, normInv(clamp(input.serviceLevel, 0.5, 0.995)) * leadSigma);
  return {
    safetyQtyMilli: Math.round(safety),
    reorderPointQtyMilli: Math.round(mu * L + safety),
    leadDemandQtyMilli: Math.round(mu * L),
    leadSigmaQtyMilli: Math.round(leadSigma),
  };
}

/** احتمال نفاد ونقص متوقع عند مخزون حالي مقابل طلب بكرة ~N(μ,σ²). */
export function stockoutRisk(input: { stockQtyMilli: number; forecastQtyMilli: number; sigmaQtyMilli: number }):
  { stockoutPct: number; expectedShortageQtyMilli: number } | null {
  const mu = clean(input.forecastQtyMilli), sigma = clean(input.sigmaQtyMilli), stock = clean(input.stockQtyMilli);
  if (mu <= 0) return null;
  return {
    stockoutPct: round1((sigma > 0 ? 1 - normCdf((stock - mu) / sigma) : stock < mu ? 1 : 0) * 100),
    expectedShortageQtyMilli: Math.round(expectedShortage(mu, sigma, stock)),
  };
}

/** خطر انتهاء: طلب أفق الصلاحية μ·d وσ·√d مقابل المخزون — كمية متوقع
 *  تفضل وتموت، واحتمال أي هالك انتهاء. من غير σ: حتمي واحتمال null. */
export function expiryRisk(input: {
  stockQtyMilli: number; forecastDailyQtyMilli: number | null;
  sigmaDailyQtyMilli?: number; daysToExpiry: number;
}): { atRiskQtyMilli: number; expectedExpiredQtyMilli: number; expiryWastePct: number | null; coverDays: number | null } | null {
  if (input.forecastDailyQtyMilli === null) return null;
  const stock = clean(input.stockQtyMilli), mu = clean(input.forecastDailyQtyMilli);
  const d = clean(input.daysToExpiry);
  if (mu <= 0 || d <= 0) return null;
  const muH = mu * d;
  const sigmaH = input.sigmaDailyQtyMilli !== undefined ? clean(input.sigmaDailyQtyMilli) * Math.sqrt(d) : null;
  return {
    atRiskQtyMilli: Math.round(Math.max(0, stock - muH)),
    expectedExpiredQtyMilli: Math.round(sigmaH === null ? Math.max(0, stock - muH) : expectedLeftover(muH, sigmaH, stock)),
    expiryWastePct: sigmaH === null || sigmaH <= 0 ? null : round1(normCdf((stock - muH) / sigmaH) * 100),
    coverDays: round1(stock / mu),
  };
}

/** انتهاء من التشغيلات نفسها (FEFO): كل تشغيلة بأفقها الحقيقي، مش
 *  عمر صلاحية الصنف مطبق على كل المخزون. المنتهي فعلًا بيتحسب كامل،
 *  والمتوقع = أكبر فائض متوقع عند أي أفق انتهاء (طلب الأفق ~N(μd,σ²d)
 *  مقابل التراكمي اللي بينتهي لحد الأفق ده). */
export function batchExpiryRisk(input: {
  batches: { qtyMilli: number; daysToExpiry: number }[];
  /** null = مفيش توقّع، مش طلب صفر: المنتهي فعلًا بس هو المؤكد،
   *  والمستقبلي ما يتحسبش كله هالك لمجرد غياب التوقّع */
  forecastDailyQtyMilli: number | null; sigmaDailyQtyMilli?: number;
}): { expiredQtyMilli: number; expectedExpiredQtyMilli: number; atRiskQtyMilli: number; nearestDaysToExpiry: number | null } {
  const mu = input.forecastDailyQtyMilli === null ? null
    : clean(input.forecastDailyQtyMilli);
  const sigma = input.sigmaDailyQtyMilli !== undefined ? clean(input.sigmaDailyQtyMilli) : null;
  const live = input.batches.filter((b) => b.qtyMilli > 0)
    .sort((a, b) => a.daysToExpiry - b.daysToExpiry);
  const expired = live.filter((b) => b.daysToExpiry <= 0)
    .reduce((a, b) => a + b.qtyMilli, 0);
  let cum = 0, expected = 0, atRisk = 0;
  for (const b of live) {
    if (b.daysToExpiry <= 0 || mu === null) continue;
    cum += b.qtyMilli;
    const d = b.daysToExpiry;
    const leftover = sigma === null
      ? Math.max(0, cum - mu * d)
      : expectedLeftover(mu * d, sigma * Math.sqrt(d), cum);
    expected = Math.max(expected, leftover);
    atRisk = Math.max(atRisk, Math.max(0, cum - mu * d));
  }
  return {
    expiredQtyMilli: Math.round(expired),
    expectedExpiredQtyMilli: Math.round(expired + expected),
    atRiskQtyMilli: Math.round(expired + atRisk),
    nearestDaysToExpiry: live.length ? Math.min(...live.map((b) => b.daysToExpiry)) : null,
  };
}

/* ================= خطة إنتاج: تشغيلات بسقف صلاحية وحد أدنى ================= */
export interface ProductionPlanInput {
  forecastQtyMilli: number; stockQtyMilli: number; inTransitQtyMilli: number;
  yieldQtyMilli: number; wasteBps: number;
  /** لو موجودة: الهدف newsvendor/خدمة بدل المتوسط الخام */
  sigmaQtyMilli?: number;
  pricePiasters?: number; unitCostPiasters?: number; salvagePiasters?: number;
  stockoutPenaltyPiasters?: number; serviceLevel?: number;
  /** سقف صلاحية: إنتاج + مخزون ما يعديش طلب عمر الصلاحية المتوقع */
  shelfLifeDays?: number;
  /** حد أدنى تشغيلات لو هننتج أصلًا (فرن/خلطة) — لو اتمرر بس */
  minBatches?: number;
  maxBatches?: number;
}
export interface ProductionPlan {
  needQtyMilli: number; batches: number;
  targetQtyMilli: number;
  producedNetQtyMilli: number;
  /** فائض متوقع بعد بكرة (مرشح هالك لو الصلاحية قصيرة) */
  expectedLeftoverQtyMilli: number | null;
  expectedShortageQtyMilli: number | null;
  cappedByShelfLife: boolean;
  raisedToMinBatch: boolean;
  /** الحد الأدنى نفسه بيعدي سقف الصلاحية — تعارض لازم يتشاف مش يتخفي */
  minBatchExceedsShelfCap: boolean;
  /** سعر/تكلفة ناقصة: الهدف متوسط خام مش newsvendor اقتصادي */
  economicsIncomplete: boolean;
}
export function productionPlan(input: ProductionPlanInput): ProductionPlan | null {
  const mu = clean(input.forecastQtyMilli);
  const stock = clean(input.stockQtyMilli), transit = clean(input.inTransitQtyMilli);
  const yieldQty = clean(input.yieldQtyMilli);
  if (yieldQty <= 0) return null;
  const wasteRate = clamp(clean(input.wasteBps) / 10000, 0, 0.9);
  const netYield = yieldQty * (1 - wasteRate);

  let target = mu;
  let economicsIncomplete = !((input.pricePiasters ?? 0) > 0 && (input.unitCostPiasters ?? 0) > 0);
  if (input.sigmaQtyMilli !== undefined) {
    const nv = newsvendorPlan({
      forecastQtyMilli: mu, sigmaQtyMilli: input.sigmaQtyMilli,
      pricePiasters: input.pricePiasters, unitCostPiasters: input.unitCostPiasters,
      salvagePiasters: input.salvagePiasters, stockoutPenaltyPiasters: input.stockoutPenaltyPiasters,
      serviceLevel: input.serviceLevel,
    });
    if (nv) { target = nv.targetQtyMilli; economicsIncomplete = nv.economicsIncomplete; }
  }
  const need = Math.max(0, target - stock - transit);
  let batches = need === 0 ? 0 : Math.ceil(need / netYield);
  let capped = false, raised = false, conflict = false;

  if (input.shelfLifeDays !== undefined && input.shelfLifeDays > 0 && mu > 0) {
    // أقصى إنتاج يتباع قبل ما يموت: طلب العمر كله ناقص اللي موجود/جاي.
    // (تقريب: طلب يومي ثابت = توقّع بكرة؛ forecastHorizon أدق لو اتوصل.)
    const sellable = Math.max(0, mu * input.shelfLifeDays - stock - transit);
    const capBatches = Math.floor(sellable / netYield);
    if (batches > capBatches) { batches = capBatches; capped = true; }
    // التعارض حتى لو السقف صفّر التشغيلات: الحد الأدنى هيرفعها فوق
    // سقف الصلاحية، ولازم يبان مش يتخفي ورا batches=0.
    if (input.minBatches !== undefined && need > 0 && input.minBatches > capBatches)
      conflict = true;
  }
  if (input.minBatches !== undefined && need > 0 && batches < input.minBatches) {
    batches = Math.floor(input.minBatches); raised = true;
  }
  if (input.maxBatches !== undefined) {
    const cappedMax = Math.min(batches, Math.max(0, Math.floor(input.maxBatches)));
    if (cappedMax < batches) raised = false; // الحد الأقصى كسر الحد الأدنى — ما ندّعيش الرفع حصل
    batches = cappedMax;
  }

  const producedNet = batches * netYield;
  const available = stock + transit + producedNet;
  const sigma = input.sigmaQtyMilli !== undefined ? clean(input.sigmaQtyMilli) : null;
  return {
    needQtyMilli: Math.round(need),
    batches,
    targetQtyMilli: Math.round(target),
    producedNetQtyMilli: Math.round(producedNet),
    expectedLeftoverQtyMilli: sigma === null ? null : Math.round(expectedLeftover(mu, sigma, available)),
    expectedShortageQtyMilli: sigma === null ? null : Math.round(expectedShortage(mu, sigma, available)),
    cappedByShelfLife: capped,
    raisedToMinBatch: raised,
    minBatchExceedsShelfCap: conflict,
    economicsIncomplete,
  };
}

/** توافق قديم + اختياري جديد: من غير مدخلات إضافية نفس الحساب القديم. */
export function suggestedBatches(input: ProductionPlanInput): ProductionPlan {
  return productionPlan(input) ?? {
    needQtyMilli: Math.max(0, clean(input.forecastQtyMilli) - clean(input.stockQtyMilli) - clean(input.inTransitQtyMilli)),
    batches: 0, targetQtyMilli: Math.round(clean(input.forecastQtyMilli)), producedNetQtyMilli: 0,
    expectedLeftoverQtyMilli: null, expectedShortageQtyMilli: null,
    cappedByShelfLife: false, raisedToMinBatch: false, minBatchExceedsShelfCap: false,
    economicsIncomplete: true,
  };
}

/* ================= تحويل مقابل إنتاج ================= */
export interface BranchPosition {
  branchId: string;
  forecastQtyMilli: number;
  sigmaQtyMilli?: number;
  stockQtyMilli: number;
  /** تحويلات معلّقة/في الطريق داخلة وخارجة — المركز الفعلي بيتحسب بيها،
   *  وإلا بنقترح تحويل مكرر أو بنحسب مخزون وعدنا بيه فرع تاني فائض */
  pendingInQtyMilli?: number;
  pendingOutQtyMilli?: number;
  shelfLifeDays?: number;
  serviceLevel?: number;
}
export interface TransferPlan {
  allocations: { fromBranchId: string; toBranchId: string; qtyMilli: number }[];
  /** عجز باقي بعد التحويلات — ده بس اللي يستاهل إنتاج */
  residualNeedQtyMilli: number;
  batches: number | null; // null لو مفيش وصفة/عائد اتمرر
  /** كمية كانت هتموت عند المانح واتنقذت بالتحويل (تقدير حتمي) */
  expiryAvoidedQtyMilli: number;
  basis: "transfer-first-perishable" | "cost-compared";
}
/** كل فرع يحتفظ بهدفه (newsvendor لو σ+خدمة، وإلا التوقّع) والفائض فوقه
 *  يروح لأكبر عجز، والأولوية لمانح تغطيته أطول من صلاحيته (هيموت عنده).
 *  لو تكلفة تحويل/إنتاج للوحدة اتمررت، التحويل بس لو أرخص من الإنتاج. */
export function transferVsProduce(input: {
  branches: BranchPosition[];
  yieldQtyMilli?: number; wasteBps?: number;
  transferCostPiastersPerUnit?: number; productionCostPiastersPerUnit?: number;
  minTransferQtyMilli?: number;
}): TransferPlan {
  const positions = input.branches.map((b) => {
    const mu = clean(b.forecastQtyMilli);
    const stock = Math.max(0, clean(b.stockQtyMilli)
      - clean(b.pendingOutQtyMilli ?? 0) + clean(b.pendingInQtyMilli ?? 0));
    let target = mu;
    if (b.sigmaQtyMilli !== undefined && b.serviceLevel !== undefined) {
      const nv = newsvendorPlan({ forecastQtyMilli: mu, sigmaQtyMilli: b.sigmaQtyMilli, serviceLevel: b.serviceLevel });
      if (nv) target = nv.targetQtyMilli;
    }
    const expiryExcess = b.shelfLifeDays !== undefined && mu > 0
      ? Math.max(0, stock - mu * b.shelfLifeDays) : 0;
    return {
      branchId: b.branchId, mu, stock, target,
      surplus: Math.max(0, stock - target),
      deficit: Math.max(0, target - stock),
      expiryExcess,
      cover: mu > 0 ? stock / mu : 0,
    };
  });
  const costCompared = input.transferCostPiastersPerUnit !== undefined
    && input.productionCostPiastersPerUnit !== undefined;
  const transferWorthwhile = !costCompared
    || input.transferCostPiastersPerUnit! < input.productionCostPiastersPerUnit!;
  const minQty = Math.max(0, input.minTransferQtyMilli ?? 0);

  const donors = positions.filter((p) => p.surplus > 0)
    .sort((a, b) => (b.expiryExcess - a.expiryExcess) || (b.cover - a.cover));
  const receivers = positions.filter((p) => p.deficit > 0)
    .sort((a, b) => b.deficit - a.deficit);
  const allocations: TransferPlan["allocations"] = [];
  let expiryAvoided = 0;
  if (transferWorthwhile) {
    for (const r of receivers) {
      for (const d of donors) {
        if (r.deficit <= 0) break;
        if (d.branchId === r.branchId || d.surplus <= 0) continue;
        const qty = Math.min(r.deficit, d.surplus);
        if (qty < minQty) continue;
        allocations.push({ fromBranchId: d.branchId, toBranchId: r.branchId, qtyMilli: Math.round(qty) });
        expiryAvoided += Math.min(qty, d.expiryExcess);
        d.expiryExcess = Math.max(0, d.expiryExcess - qty);
        d.surplus -= qty; r.deficit -= qty;
      }
    }
  }
  const residual = receivers.reduce((a, r) => a + r.deficit, 0);
  let batches: number | null = null;
  if (input.yieldQtyMilli !== undefined && input.yieldQtyMilli > 0) {
    const netYield = input.yieldQtyMilli * (1 - clamp(clean(input.wasteBps ?? 0) / 10000, 0, 0.9));
    batches = residual === 0 ? 0 : Math.ceil(residual / netYield);
  }
  return {
    allocations,
    residualNeedQtyMilli: Math.round(residual),
    batches,
    expiryAvoidedQtyMilli: Math.round(expiryAvoided),
    basis: costCompared ? "cost-compared" : "transfer-first-perishable",
  };
}

/* ================= إعادة طلب خامات ================= */
export interface ReorderInput {
  stockQtyMilli: number; usedQtyMilli28d: number; minStockQtyMilli: number;
  targetCoverDays?: number;
  /** سلسلة استهلاك يومية (الأحدث آخر) — منها μ وσ واتجاه بدل متوسط ٢٨ أعمى */
  dailyUseSeriesQtyMilli?: number[];
  leadDays?: number; leadSigmaDays?: number; serviceLevel?: number;
  onOrderQtyMilli?: number;
  /** اقتصاديات EOQ: تكلفة طلب ثابتة + تكلفة وحدة + معدل حيازة سنوي bps */
  orderCostPiasters?: number; unitCostPiasters?: number; holdingRateBpsPerYear?: number;
  /** سقف انتهاء: مخزون ما يعديش استهلاك عمر الصلاحية */
  shelfLifeDays?: number;
  packQtyMilli?: number;
}
export interface ReorderPlan {
  dailyUseQtyMilli: number; coverDays: number; reorderQtyMilli: number;
  dailySigmaQtyMilli: number | null;
  reorderPointQtyMilli: number | null;
  safetyStockQtyMilli: number | null;
  eoqQtyMilli: number | null;
  /** احتمال النفاد قبل وصول الطلب عند المخزون الحالي */
  stockoutBeforeArrivalPct: number | null;
  cappedByExpiry: boolean;
  /** لسه فوق نقطة الطلب — الطلب يستنى، مش «اطلب صفر عشان مفيش» */
  aboveReorderPoint: boolean;
}
/** من غير مهلة/سلسلة: نفس سلوك التغطية القديم بالضبط.
 *  بمهلة: سياسة (s,S) — s نقطة طلب بأمان، S = s+EOQ (أو تغطية مستهدفة)
 *  مقصوصة بسقف صلاحية ومرقّاة لعبوة. استهلاك صفر = لا توصية. */
export function reorderPlan(input: ReorderInput): ReorderPlan | null {
  const stock = clean(input.stockQtyMilli), onOrder = clean(input.onOrderQtyMilli ?? 0);
  let dailyUse: number, dailySigma: number | null = null;
  if (input.dailyUseSeriesQtyMilli && input.dailyUseSeriesQtyMilli.length >= 7) {
    const xs = cleanSeries(input.dailyUseSeriesQtyMilli);
    if (mean(xs) <= 0) return null;
    // خامة ماتت: لا استهلاك آخر ١٤ يوم = لا إعادة طلب مهما كان تاريخها،
    // حتى لو المخزون صفر — طلبها بيحوّل راكد جديد.
    if (xs.slice(-14).every((v) => v <= 0)) return null;
    // متانة: يوم تشغيلة شاذ (١٠٠ ضعف) ما يحرّكش μ ولا σ — winsorize عند
    // وسيط + ٥×MAD (أو ٣× وسيط لو MAD صفر)، وبعدين EWMA على المقصوص.
    const sorted = [...xs].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const mad = [...xs].map((v) => Math.abs(v - median)).sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const cap = mad > 0 ? median + 5 * 1.4826 * mad : median > 0 ? median * 3 : mean(xs);
    const wins = xs.map((v) => Math.min(v, cap));
    let level = wins[0];
    const resid: number[] = [];
    for (let i = 1; i < wins.length; i++) {
      const innov = clamp(wins[i] - level, -Math.max(level, cap * 0.5), Math.max(level, cap * 0.5));
      resid.push(innov);
      level = Math.max(0, level + 0.25 * innov);
    }
    dailyUse = level;
    dailySigma = Math.sqrt(mean(resid.map((e) => e * e)));
  } else {
    if (input.usedQtyMilli28d <= 0) return null;
    dailyUse = input.usedQtyMilli28d / 28;
  }
  if (dailyUse <= 0) return null;
  const coverDays = stock / dailyUse;
  const base = {
    dailyUseQtyMilli: Math.round(dailyUse),
    coverDays: round1(coverDays),
    dailySigmaQtyMilli: dailySigma === null ? null : Math.round(dailySigma),
  };

  if (input.leadDays === undefined || input.leadDays <= 0) {
    // اللي مطلوب فعلًا (on-order) جزء من المركز حتى من غير مهلة —
    // تجاهله كان بيطلب نفس الخامة مرتين.
    let target = Math.max(dailyUse * (input.targetCoverDays ?? 14), clean(input.minStockQtyMilli));
    let cappedByExpiry = false;
    if (input.shelfLifeDays !== undefined && input.shelfLifeDays > 0
        && target > dailyUse * input.shelfLifeDays) {
      target = dailyUse * input.shelfLifeDays; cappedByExpiry = true;
    }
    let reorder = Math.max(0, target - stock - onOrder);
    if (reorder > 0 && input.packQtyMilli !== undefined && input.packQtyMilli > 0)
      reorder = Math.ceil(reorder / input.packQtyMilli) * input.packQtyMilli;
    return {
      ...base,
      reorderQtyMilli: Math.round(reorder),
      reorderPointQtyMilli: null, safetyStockQtyMilli: null, eoqQtyMilli: null,
      stockoutBeforeArrivalPct: null, cappedByExpiry,
      aboveReorderPoint: stock + onOrder >= target,
    };
  }

  const L = input.leadDays;
  const service = input.serviceLevel ?? 0.9;
  const ss = dailySigma !== null
    ? safetyStock({ dailyMeanQtyMilli: dailyUse, dailySigmaQtyMilli: dailySigma, leadDays: L, leadSigmaDays: input.leadSigmaDays, serviceLevel: service })
    : null;
  // من غير σ يومية: نقطة طلب = طلب مهلة + حد أدنى مخزون، والأمان معلن null
  const reorderPoint = ss ? ss.reorderPointQtyMilli : dailyUse * L + clean(input.minStockQtyMilli);
  const leadMu = dailyUse * L;
  const leadSigma = ss?.leadSigmaQtyMilli ?? null;
  const stockoutPct = leadSigma !== null && leadSigma > 0
    ? round1((1 - normCdf((stock + onOrder - leadMu) / leadSigma)) * 100) : null;

  let eoq: number | null = null;
  if (input.orderCostPiasters !== undefined && input.unitCostPiasters !== undefined
      && input.holdingRateBpsPerYear !== undefined && input.unitCostPiasters > 0
      && input.holdingRateBpsPerYear > 0) {
    const annualDemandUnits = (dailyUse / 1000) * 365;
    const holdingPerUnitYear = input.unitCostPiasters * (input.holdingRateBpsPerYear / 10000);
    eoq = Math.sqrt((2 * annualDemandUnits * input.orderCostPiasters) / holdingPerUnitYear) * 1000;
  }
  const position = stock + onOrder;
  const above = position > reorderPoint;
  let orderUpTo = Math.max(
    reorderPoint + (eoq ?? dailyUse * Math.max(1, (input.targetCoverDays ?? 14) - L)),
    clean(input.minStockQtyMilli),
  );
  let cappedByExpiry = false;
  if (input.shelfLifeDays !== undefined && input.shelfLifeDays > 0) {
    const cap = dailyUse * input.shelfLifeDays;
    if (orderUpTo > cap) { orderUpTo = cap; cappedByExpiry = true; }
  }
  let reorder = above ? 0 : Math.max(0, orderUpTo - position);
  if (reorder > 0 && input.packQtyMilli !== undefined && input.packQtyMilli > 0)
    reorder = Math.ceil(reorder / input.packQtyMilli) * input.packQtyMilli;
  return {
    ...base,
    reorderQtyMilli: Math.round(reorder),
    reorderPointQtyMilli: Math.round(reorderPoint),
    safetyStockQtyMilli: ss ? ss.safetyQtyMilli : null,
    eoqQtyMilli: eoq === null ? null : Math.round(eoq),
    stockoutBeforeArrivalPct: stockoutPct,
    cappedByExpiry,
    aboveReorderPoint: above,
  };
}

/** أيام تغطية مخزون صنف على توقّع بكرة — التغطية ما تعديش عمر
 *  الصلاحية: مخزون يكفي حسابيًا ٢٠ يوم ويموت بعد ٤ تغطيته ٤ بس. */
export function coverDays(stockQtyMilli: number, forecastQtyMilli: number,
  shelfLifeDays?: number): number | null {
  if (forecastQtyMilli <= 0) return null;
  const cover = stockQtyMilli / forecastQtyMilli;
  return round1(shelfLifeDays !== undefined && shelfLifeDays > 0
    ? Math.min(cover, shelfLifeDays) : cover);
}
