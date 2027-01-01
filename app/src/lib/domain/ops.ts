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
  if (q <= 0) return 0;
  if (sigma <= 0) return Math.max(0, q - Math.max(0, mu));
  const z = (q - mu) / sigma;
  // الطلب ما ينزلش تحت صفر: فائض طبيعي خام كان بيعدّي q نفسه
  // (مخزون ٢٠٠٠ وσ٥٠٠٠ = هالك متوقع ٢٥٣٤، أكتر من المخزون كله).
  // بنخصم الجزء السالب من الطلب E[(−D)+] — ثابت ما بيتبعش q.
  const negPart = sigma * normPdf(mu / sigma) - mu * normCdf(-mu / sigma);
  return clamp((q - mu) * normCdf(z) + sigma * normPdf(z) - negPart, 0, q);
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
  /** بكرة يوم قفل مثبت بالنمط (≥٣ مشاهدات صفر لنفس يوم الأسبوع):
   *  التوقّع صفر وσ/الفترة null — يقين النمط مش يقين مطلق، وσ صفر
   *  كانت بتقول «مستحيل يتباع حاجة» وبتخلي أي حساب أمان أعمى.
   *  null هنا بيمنع newsvendor ينتج ليوم مقفول من غير ادعاء يقين. */
  closedDayPattern: boolean;
  /** أيام صفر متتالية في آخر السلسلة — منتج ميت بيبان هنا مش بيختفي */
  trailingZeroDays: number;
  /** لا بيع من أسبوعين+: التوقّع مضمحل ولازم يتعامل كراكد مش كطلب حي */
  stale: boolean;
}

interface CoreForecast { qty: number; level: number; trendPerDay: number; factor: number; method: Forecast["method"]; category: DemandClass }

/** مؤشرات أسبوع منكمشة لوغاريتميًا، محصورة [0.05,4] ومتوسطها الحسابي
 *  على الأيام السبعة = ١ بالضبط (اتساق النسب: جمعة عالية لازم يقابلها
 *  باقي أيام أوطى، والمستوى يفضل متوسط اليوم الحقيقي).
 *  قوة الانكماش من اتساق نسب اليوم نفسه مش عددها بس: جمعة ثابتة
 *  ٣٠٠٠ وباقي الأيام ١٠٠٠ كل أسبوع دليل قوي، وسقف ١٫٧٥ وانكماش
 *  n/(n+2) الأعمى كانوا بيخنقوها لتوقّع ٢٢٠٨. نسب متذبذبة لنفس
 *  اليوم بتنكمش بقوة (k لحد ٤)، ونسب متسقة k=0.25.
 *  يوم أسبوع اتشاف ٣ مرات+ وكلها صفر/سالب (محل قافل الأحد) مؤشره
 *  صفر حقيقي، وسقف سفلي 0.55 كان بيخترع نص طلب في يوم مقفول. */
function weekdayIndices(series: number[], weekdays: number[]): number[] {
  const overall = mean(series);
  // نزع الاتجاه قبل المؤشر: نسبة خام على سلسلة نامية خطيًا من غير أي
  // موسمية كانت بتخترع «السبت +٦٪ والاثنين −٦٪» لمجرد إن السبت بييجي
  // بعد الاثنين في كل أسبوع نامي، وتوقّع الاثنين ينقص ١٢٪ كذبًا.
  // نسبة لمتوسط متحرك مركزي ٧ أيام (تحليل كلاسيكي) بتشيل الاتجاه.
  const ratios: (number | null)[] = series.map((v, i) => {
    if (series.length < 14 || i < 3 || i > series.length - 4) return null;
    const ma = mean(series.slice(i - 3, i + 4));
    return ma > 0 ? v / ma : null;
  });
  const ratioObs = ratios.filter((r): r is number => r !== null);
  const useRatios = ratioObs.length >= 7;
  // وسيط نسبة اليوم مش متوسطها: أسبوع حدود نقلة مستوى أو عيد مرة
  // واحدة كان بيصنع موسمية ليوم الأسبوع ده للأبد (عامل ١٫١٥ وهمي).
  const median = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length % 2 ? s[Math.floor(s.length / 2)]
      : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };
  const rawByDay = Array.from({ length: 7 }, (_, d) => {
    const same = series.filter((_, i) => weekdays[i] === d);
    const sameRatios = ratios.filter((r, i) => r !== null && weekdays[i] === d) as number[];
    return {
      same, sameRatios,
      raw: useRatios && sameRatios.length ? median(sameRatios)
        : same.length && overall > 0 ? mean(same) / overall : 1,
    };
  });
  const ratioNorm = useRatios ? mean(rawByDay.map((r) => r.raw)) : 1;
  const shrunk = Array.from({ length: 7 }, (_, d) => {
    const { same, sameRatios } = rawByDay[d];
    if (!same.length || overall <= 0) return 1;
    if (same.length >= 3 && same.every((v) => v <= 0)) return 0;
    const raw = useRatios && sameRatios.length && ratioNorm > 0
      ? rawByDay[d].raw / ratioNorm
      : rawByDay[d].raw;
    const obsVals = useRatios && sameRatios.length ? sameRatios
      : same.map((v) => v / overall);
    const obs = obsVals.length;
    // تشتت نسب اليوم (MAD لوغاريتمي): متسقة = انكماش خفيف،
    // متذبذبة = انكماش تقيل. أقل من ٣ مشاهدات أرضية k=1 مهما
    // بان الاتساق — مشاهدتين متطابقتين صدفة محتملة.
    const logs = obsVals.filter((v) => v > 0).map((v) => Math.log(v));
    const logMed = logs.length ? median(logs) : 0;
    const dispersion = logs.length >= 2
      ? 1.4826 * median(logs.map((v) => Math.abs(v - logMed))) : 0.35;
    const k = clamp((dispersion / 0.35) ** 2, obs < 3 ? 1 : 0.25, 4);
    // انكماش لوغاريتمي (المؤشر ضربي): انكماش خطي كان بيخلي يوم
    // بيبيع ١٠ مقابل ١٠٠٠ بانتظام يتوقّع ٢٩٠ — النسبة القصوى
    // المتسقة دليل قوي مش ضجيج.
    return clamp(Math.exp((obs / (obs + k)) * Math.log(Math.max(raw, 1e-9))), 0.05, 4);
  });
  // تطبيع: متوسط المؤشرات السبعة = ١. من غيره الانكماش/القص بيحرّك
  // المستوى نفسه وكل الأيام بتتوقع منحازة في اتجاه واحد. الصفر
  // المثبت (يوم مقفول) يفضل صفر، وباقي الأيام تتعادل فوق ١.
  let idx = shrunk;
  for (let iter = 0; iter < 3; iter++) {
    const m = mean(idx);
    if (!(m > 0) || Math.abs(m - 1) < 1e-9) break;
    idx = idx.map((v) => (v === 0 ? 0 : clamp(v / m, 0.05, 4)));
  }
  return idx;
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
  // أيام أسبوع أقصر من السلسلة = عقد مستدعي مكسور، مش «يوم عادي»
  // صامت لكل يوم مجهول.
  if (weekdays.length < series.length) return null;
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
    // تهيئة الفترة p بمتوسط الفترة الفعلي (ADI) مش بفترة أول بيع في
    // النافذة: أول فترة مراقبة مقصوصة (البيع اللي قبل النافذة مش
    // باين، وأصفار قبل أول بيع اتقصت أصلًا) — تهيئتها بـ١ كانت
    // بتضخّم كل متقطع ~٣٠٪ وبيع الجمعة بس لضعف معدله الحقيقي.
    let z = 0, p = profile.adi, since = 0, seen = false;
    for (const v of xs) {
      since++;
      if (v > 0) {
        if (!seen) { z = v; seen = true; }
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
    // موسمية أسبوع على متقطع عشوائي ضجيج — إلا لو البيع متركّز فعلًا
    // في يوم أسبوع واحد (≥٦٠٪ من أيام البيع و٣ أيام بيع+، زي صنف
    // الجمعة بس): ساعتها توقّع بكرة شرطي = حجم البيع × احتمال بيع
    // في يوم الأسبوع ده منكمش ناحية الاحتمال العام، مش معدل يومي
    // واحد للجمعة والسبت.
    let qty = base;
    const saleDaysByWd = Array(7).fill(0), obsByWd = Array(7).fill(0);
    xs.forEach((v, i) => { const d = weekdays[i]; if (d >= 0 && d <= 6) { obsByWd[d]++; if (v > 0) saleDaysByWd[d]++; } });
    const saleDays = saleDaysByWd.reduce((a, b) => a + b, 0);
    const tomorrowWd = clamp(Math.round(tomorrowWeekday), 0, 6);
    if (saleDays >= 3 && Math.max(...saleDaysByWd) / saleDays >= 0.6 && obsByWd[tomorrowWd] > 0) {
      const overallP = saleDays / xs.length;
      const pWd = (saleDaysByWd[tomorrowWd] + 2 * overallP) / (obsByWd[tomorrowWd] + 2);
      qty = (1 - alpha / 2) * z * pWd * decay * netRatio;
    }
    const f = base > 0 ? qty / base : 1;
    return { qty: Math.max(0, qty), level: base, trendPerDay: 0, factor: f, method: "sba", category: profile.category };
  }

  // Holt مخمّد على المنزوع موسميًا: مستوى α=0.3، اتجاه β=0.1، تخميد φ=0.85.
  // ابتكار Huber: قفزة يوم واحد تنقص عند ±75٪ من المستوى قبل ما تحرّكه.
  const alpha = 0.3, beta = 0.1, phi = 0.85;
  // يوم مؤشره صفر (مقفول) ما بيعلّمش المستوى — قسمته كانت NaN/انفجار.
  const des = xs.map((v, i) => ((idx[weekdays[i]] ?? 1) > 0 ? v / (idx[weekdays[i]] ?? 1) : Number.NaN));
  const desFinite = des.filter(Number.isFinite);
  // تهيئة المستوى من أول أسبوع — بداية صفرية (قبل أول بيع) ما تخنقش
  // المستوى للأبد مع قص Huber النسبي.
  let level = mean(desFinite.slice(0, Math.min(7, desFinite.length))) || mean(desFinite), trend = 0;
  // قص Huber بيحمي من قفزة يوم، بس نقلة مستوى حقيقية (١٠٠٠→١٠٠٠٠
  // أسبوع كامل) كانت بتتوقع ٥٩٤٠ بس: القص النسبي بيخنق التكيّف
  // للأبد. ٤ ابتكارات مقصوصة متتالية بنفس الإشارة = نقلة مش شذوذ
  // (٣ أيام عيد لسه قفزة محتملة): المستوى بيتنصف ناحية المشاهد
  // والاتجاه بيتصفر — رفع القص خام كان بيخلي الاتجاه يستقرئ
  // النقلة نموًا ويعدي ١٦٠٠٠. قفزة يوم واحد محمية بالكامل.
  let capStreak = 0, capSign = 0;
  for (let i = 1; i < des.length; i++) {
    if (!Number.isFinite(des[i])) continue;
    const pred = level + phi * trend;
    const scale = Math.max(level, mean(desFinite) * 0.5, 1);
    const rawInnov = des[i] - pred;
    const cappedInnov = clamp(rawInnov, -0.75 * scale, 0.75 * scale);
    if (rawInnov !== cappedInnov && Math.sign(rawInnov) === capSign) capStreak++;
    else if (rawInnov !== cappedInnov) { capSign = Math.sign(rawInnov); capStreak = 1; }
    else { capStreak = 0; capSign = 0; }
    if (capStreak >= 4) {
      level = Math.max(0, (level + des[i]) / 2);
      trend = 0;
      continue;
    }
    const newLevel = pred + alpha * cappedInnov;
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

/** بواقي rolling-origin لآخر ≤١٤ يوم: كل يوم اتوقع باللي قبله بس.
 *  الباقي بيتحفظ مع حجم توقّعه: خطأ يوم جمعة ١٠٠٠٠ مش σ ليوم سبت
 *  ١٠٠٠ — تجميع البواقي خام كان بيخلي σ السبت ٣ أضعاف توقّعه وفترته
 *  لحد ٤٫٧ ضعف، وnewsvendor ينتج لليوم الهادي بمخزون اليوم الزحمة. */
interface Residual { err: number; qty: number }
function rollingResiduals(series: number[], weekdays: number[], maxDays = 14): Residual[] {
  const xs = cleanSeries(series);
  const out: Residual[] = [];
  for (let i = Math.max(7, xs.length - maxDays); i < xs.length; i++) {
    const f = coreForecast(xs.slice(0, i), weekdays.slice(0, i), weekdays[i]);
    if (f) out.push({ err: xs[i] - f.qty, qty: f.qty });
  }
  return out;
}
/** بواقي معاد قياسها لحجم توقّع بكرة. يوم مقفول متوقّع صفر وفعلي
 *  صفر مش مشاهدة عدم يقين — كان بيخفف σ أيام البيع الحقيقية.
 *  باقي من نظام/حجم مختلف جذريًا (توقّعه أقل من ثلث بكرة أو أكتر
 *  من ٣ أضعافه) مش دليل عدم يقين لبكرة: خطأ نقلة مستوى ٧٠٠٠ على
 *  توقّع قديم ٢٠٠٠ كان بيتمدد ×٥ فيبقى σ=٢١٧٣٩ وفترة لحد ٤٥٥٦٦
 *  لصنف بيبيع ١٠٠٠٠. والباقي المعاد قياسه مقصوص عند ±٢×بكرة عشان
 *  قفزة يوم واحد ما تعملش σ أضعاف الطلب نفسه. */
function scaledResiduals(residuals: Residual[], targetQty: number): number[] {
  return residuals
    .filter((r) => !(r.qty <= 0 && r.err === 0))
    .filter((r) => {
      const ratio = targetQty / Math.max(r.qty, 1);
      return ratio >= 1 / 3 && ratio <= 3;
    })
    .map((r) => clamp(r.err * (targetQty / Math.max(r.qty, 1)),
      -2 * Math.max(targetQty, 1), 2 * Math.max(targetQty, 1)));
}
/** تصحيح انحياز متين + σ حول المصحح: بواقي موقعة متوسطها مش صفر
 *  (نمو بيتلحق متأخر = انحياز +٨٪ مقاس) معلومة، مش ضجيج يتوسع بيه
 *  الفترة بس. متوسط مقصوص عند ±١٫٥×بكرة ومنكمش n/(n+4) ومحصور
 *  ±١٥٪ من التوقّع — انحياز أكبر من كده نقلة نظام اتعالجت في
 *  المستوى أصلًا، وتصحيحها تاني ازدواج. SBA مستثنى: مقدّره مصحح
 *  الانحياز أصلًا وبواقيه ملتوية بطبيعتها. */
function biasCorrect(qty: number, scaled: number[], method: Forecast["method"]):
  { qty: number; centered: number[]; sigma: number } {
  const wins = scaled.map((e) => clamp(e, -1.5 * Math.max(qty, 1), 1.5 * Math.max(qty, 1)));
  const biasRaw = method === "holt-weekday" && wins.length >= 3
    ? mean(wins) * (wins.length / (wins.length + 4)) : 0;
  const bias = clamp(biasRaw, -0.15 * qty, 0.15 * qty);
  const centered = scaled.map((e) => e - bias);
  const sigma = Math.sqrt(mean(centered.map((e) => e * e)));
  return { qty: Math.max(0, qty + bias), centered, sigma };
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
  // نافذتان متساويتان دايمًا: سلسلة ٨ أيام كانت بتقارن ٧ أيام بيوم
  // واحد وتعلن اتجاه +٩٠٠٪.
  const trendWindow = Math.min(7, Math.floor(xs.length / 2));
  const last7 = mean(xs.slice(-trendWindow));
  const prev7 = mean(xs.slice(-2 * trendWindow, -trendWindow));
  const residuals = rollingResiduals(xs, weekdays);
  let sigmaQty: number | null = null, loQty: number | null = null, hiQty: number | null = null;
  let qty = core.qty;
  const closedDayPattern = core.factor === 0;
  if (closedDayPattern) {
    // يوم مقفول مثبت بالنمط: طلب بكرة صفر، وσ/فترة null بعلم صريح
    // (closedDayPattern) — σ=0 يقين مطلق كاذب (المحل ممكن يفتح)،
    // وσ أيام البيع كانت هتخلي newsvendor ينتج ليوم مفيهوش بيع.
    sigmaQty = null; loQty = null; hiQty = null;
  } else if (residuals.length >= 3) {
    const scaled = scaledResiduals(residuals, core.qty);
    // بواقي كلها من نظام/حجم تاني: مفيش دليل عدم يقين لبكرة، وσ
    // أرضية ٣٪ كانت يقينًا كاذبًا — null بصدق.
    if (scaled.length >= 3) {
      const bc = biasCorrect(core.qty, scaled, core.method);
      qty = bc.qty;
      // أرضية عدم يقين: بواقي صفر (سلسلة ثابتة) مش يقين — σ ما تنزلش عن
      // ٣٪ من التوقّع، والفترة ما تنكمشش لنقطة واحدة كاذبة.
      const sigmaFloor = Math.max(1, qty * 0.03);
      sigmaQty = Math.round(Math.max(bc.sigma, sigmaFloor));
      if (bc.centered.length >= 8) {
        const s = [...bc.centered].sort((a, b) => a - b);
        loQty = Math.max(0, Math.round(Math.min(qty, qty + quantile(s, 0.1), qty - 1.2816 * sigmaFloor)));
        hiQty = Math.round(Math.max(qty, qty + quantile(s, 0.9), qty + 1.2816 * sigmaFloor));
      } else {
        loQty = Math.max(0, Math.round(qty - 1.2816 * sigmaQty));
        hiQty = Math.round(qty + 1.2816 * sigmaQty);
      }
    }
  }
  return {
    qty: Math.max(0, Math.round(qty)),
    dailyAvg: Math.round(dailyAvg),
    trendPct: prev7 > 0 ? ((last7 - prev7) / prev7) * 100 : 0,
    days: xs.length,
    activeDays: xs.filter((v) => v > 0).length,
    loQty, hiQty, sigmaQty,
    method: core.method, category: core.category,
    weekdayFactor: Math.round(core.factor * 1000) / 1000,
    closedDayPattern,
    trailingZeroDays, stale: trailingZeroDays >= 14,
  };
}

/** توقّع أفق أيام (لعمر الصلاحية/التغطية): اتجاه مخمّد هندسيًا
 *  Σφ^h، وσ بتكبر √h — تقريب معلن، مش ادعاء استقلال كامل. */
export function forecastHorizon(
  series: number[], weekdays: number[], futureWeekdays: number[],
): { qty: number; loQty: number | null; hiQty: number | null; sigmaQty: number | null;
  closedDayPattern: boolean }[] | null {
  const { xs, wd } = trimLeadingZeros(series, weekdays);
  weekdays = wd;
  const first = futureWeekdays.length ? coreForecast(xs, weekdays, futureWeekdays[0]) : null;
  if (!first) return null;
  const idx = weekdayIndices(xs, weekdays);
  const residuals = rollingResiduals(xs, weekdays);
  const phi = 0.85;
  return futureWeekdays.map((futureWd, h) => {
    const steps = h + 1;
    // SBA شرطي بيوم الأسبوع زي توقّع بكرة بالضبط: صنف الجمعة بس كان
    // أفقه رقمًا يوميًا واحدًا لكل الأيام (جمعة ٤٦٧٦ في بكرة و١٠١٤
    // في الأفق) — أي قرار صلاحية/تغطية على الأفق كان غلط بالتصميم.
    const qty = first.method === "sba"
      ? (coreForecast(xs, weekdays, futureWd)?.qty ?? first.level)
      : Math.max(0, (first.level + clamp(
          first.trendPerDay * ((1 - phi ** steps) / (1 - phi)),
          -0.15 * first.level * steps, 0.15 * first.level * steps)) * (idx[clamp(Math.round(futureWd), 0, 6)] ?? 1));
    // يوم مقفول مثبت في الأفق صفر بعلم نمط وσ null زي بكرة — σ=0
    // يقين مطلق كاذب، وσ أيام البيع كانت بتفتح فترة لحد ١٩٤ في
    // يوم مفيهوش بيع أصلًا.
    const closed = first.method !== "sba" && (idx[clamp(Math.round(futureWd), 0, 6)] ?? 1) === 0;
    if (closed) return { qty: 0, loQty: null, hiQty: null, sigmaQty: null, closedDayPattern: true };
    const scaled = scaledResiduals(residuals, Math.max(qty, mean(xs) * 0.05));
    // نفس تصحيح انحياز بكرة مضمحلًا مع الأفق — أول يوم في الأفق
    // لازم يساوي توقّع بكرة، مش رقمين لنفس اليوم.
    const bc = scaled.length >= 3 ? biasCorrect(qty, scaled, first.method) : null;
    const qtyAdj = bc ? Math.max(0, qty + (bc.qty - qty) * phi ** h) : qty;
    const sigma1 = bc
      ? Math.max(bc.sigma, Math.max(1, qtyAdj * 0.03))
      : null;
    const sigma = sigma1 === null ? null : sigma1 * Math.sqrt(steps);
    return {
      qty: Math.round(qtyAdj),
      loQty: sigma === null ? null : Math.max(0, Math.round(qtyAdj - 1.2816 * sigma)),
      hiQty: sigma === null ? null : Math.round(qtyAdj + 1.2816 * sigma),
      sigmaQty: sigma === null ? null : Math.round(sigma),
      closedDayPattern: false,
    };
  });
}

export interface Backtest {
  mapePct: number; days: number;
  /** أيام بيع موجبة أقل من ٣: الرقم WAPE متنكر — بيتسمى باسمه هنا */
  mapeBasis: "mape" | "wape-fallback";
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
  // مقام WAPE/Bias مجموع |الفعلي| مش صافي الفعلي: أسبوع مرتجعاته
  // قربت تلغي بيعه كان بيطلع WAPE ٦٩٠٠٪ وMAPE صفر في نفس الرقم.
  let absSum = 0, actSum = 0, errSum = 0, sqSum = 0, scored = 0, covered = 0, coverable = 0;
  const scoredRows: { actual: number; err: number }[] = [];
  for (let i = Math.max(7, xs.length - 7); i < xs.length; i++) {
    const f = forecastTomorrow(xs.slice(0, i), weekdays.slice(0, i), weekdays[i]);
    if (!f) continue;
    const err = xs[i] - f.qty;
    scored++; absSum += Math.abs(err); actSum += Math.abs(xs[i]); errSum += err; sqSum += err * err;
    scoredRows.push({ actual: xs[i], err });
    if (f.loQty !== null && f.hiQty !== null) { coverable++; if (xs[i] >= f.loQty && xs[i] <= f.hiQty) covered++; }
  }
  // MAPE على أيام مادية بس (فعلي ≥١٠٪ من متوسط |الفعلي|): يوم فعلي
  // ١٠ مقابل توقّع ١٠٠٠٠ كان بيخلي MAPE ‏١٤٢٧١٪ وWAPE ‏١٧٪ في نفس
  // الرقم — مقام تافه بيضخّم العرض وبيخفي الخطأ الحقيقي. اليوم
  // التافه لسه محسوب في WAPE/Bias/MAE بوزنه الحقيقي.
  const materialFloor = scored ? 0.1 * (actSum / scored) : 0;
  for (const r of scoredRows)
    if (r.actual > materialFloor) pctErrs.push(Math.abs(r.err) / r.actual);
  // المتقطع: أيام البيع في آخر أسبوع ممكن تبقى ١–٢، وWAPE لسه صالحة —
  // اشتراط ٣ أيام بيع كان بيخفي الخطأ بالظبط عند الأصناف المتقطعة.
  if (scored < 3 || actSum <= 0) return null;
  return {
    mapePct: pctErrs.length >= 3 ? mean(pctErrs) * 100 : (absSum / actSum) * 100,
    mapeBasis: pctErrs.length >= 3 ? "mape" : "wape-fallback",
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
  const valid = runs.filter((r) => Number.isFinite(r.expectedQtyMilli) && r.expectedQtyMilli > 0);
  const exp = valid.reduce((a, r) => a + r.expectedQtyMilli, 0);
  if (valid.length < 3 || exp <= 0) return null;
  let wExp = 0, wWaste = 0, wSum = 0, aSqSum = 0;
  for (const r of valid) {
    const w = r.ageDays !== undefined && Number.isFinite(r.ageDays) ? 0.5 ** (Math.max(0, r.ageDays) / 28) : 1;
    wSum += w;
    // وزن التشغيلة في المعدل = حداثة × حجمها — تركيزه هو اللي بيحدد
    // العدد الفعّال تحت (Kish)، مش عدد التشغيلات الخام.
    const a = w * r.expectedQtyMilli;
    aSqSum += a * a;
    wExp += a;
    // هالك لا نهائي مش صفر هالك: بيتحسب هالك كامل للتشغيلة.
    wWaste += w * clamp(Number.isFinite(r.wasteQtyMilli) ? r.wasteQtyMilli : r.expectedQtyMilli, 0, r.expectedQtyMilli);
  }
  const sorted = valid.map((r) => r.expectedQtyMilli).sort((a, b) => a - b);
  const medianRun = sorted[Math.floor(sorted.length / 2)];
  const priorBps = opts?.priorBps !== undefined && Number.isFinite(opts.priorBps)
    ? clamp(opts.priorBps, 0, 10000) : null;
  const priorWeight = priorBps === null ? 0
    : Math.max(0, Number.isFinite(opts?.priorWeightQtyMilli) ? opts!.priorWeightQtyMilli! : 2 * medianRun);
  const postExp = wExp + priorWeight;
  const postWaste = wWaste + (priorBps === null ? 0 : (priorBps / 10000) * priorWeight);
  const rate = postExp > 0 ? postWaste / postExp : 0;
  // العدد الفعّال بعدد التشغيلات مش بوحدات البيع: الهالك بيحصل
  // للتشغيلة كلها مع بعض (صاج اتحرق) مش لكل قطعة مستقلة — ٣
  // تشغيلات هالكها ٠/٠/٣٠٪ كانت فترة مصداقيتها ±٣٪ كذبًا لأن
  // ٣٠٠ وحدة اتحسبت ٣٠٠ مشاهدة مستقلة. وكمان بتركيز الأحجام
  // (Kish): تشغيلة عملاقة هالكها ٩٠٪ + ١٩ تافهة صفر كانت فترة
  // مصداقيتها ضيقة كأن ٢٠ تشغيلة متساوية اتشافت، وهي فعليًا
  // تشغيلة واحدة. وسقف postExp/1000 القديم كان بيخلي الفترة
  // تتبع وحدة القياس (١٠٠ تشغيلة × ١٠٠ ملي فترة أوسع بمرتين من
  // نفس التشغيلات × ١٠٠٠٠٠ ملي) — اتشال.
  const effRuns = aSqSum > 0 ? (wExp * wExp) / aSqSum : valid.length;
  const meanRun = wSum > 0 ? wExp / wSum : medianRun;
  const priorRuns = meanRun > 0 ? priorWeight / meanRun : 0;
  const nEff = Math.max(1, effRuns + priorRuns);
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
  /** عمر صلاحية الوحدة المنتجة بالأيام. >١: الوحدة الحدية اللي ما
   *  اتباعتش بكرة ما ماتتش — قدامها باقي عمرها تتباع فيه (FEFO)،
   *  فتكلفة الهالك الفعالة Co×P(تموت قبل انتهائها) مش Co كاملة.
   *  فترة واحدة على صلاحية أيام كانت بتنقص الإنتاج بنيويًا.
   *  ≤١ أو غايب = newsvendor الفترة الواحدة زي ما كان بالضبط.
   *  تقريب معلن: احتمال الموت على طلب عمرها التراكمي ~N(Lμ,Lσ²)
   *  مقابل موضعها Q في المخزون، من غير تكلفة حيازة/قدم. */
  shelfLifeDays?: number;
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
  /** احتمال الوحدة الحدية تموت قبل انتهاء صلاحيتها ٪ — null لو
   *  الصلاحية يوم واحد/غايبة أو الأساس مستوى خدمة صريح */
  marginalDeathPct: number | null;
  /** تكلفة الهالك الفعالة بعد احتمال الموت (قرش/وحدة) — null زي فوق */
  effectiveOveragePiasters: number | null;
  /** هالك انتهاء متوقع للهدف على عمر الصلاحية كله E[(Q−طلب العمر)+]
   *  — غير فائض بكرة (expectedLeftover) اللي لسه عايش ويتباع */
  expectedExpiredQtyMilli: number | null;
}
/** هدف مخزون/إنتاج لقابل للتلف: Q* = μ + z(CF)·σ حيث
 *  CF = Cu/(Cu+Co)، Cu هامش ضايع (+عقوبة نفاد)، Co تكلفة − قيمة متبقية.
 *  من غير اقتصاديات ولا مستوى خدمة صريح = null (مش بنخترع تفضيل). */
export function newsvendorPlan(input: NewsvendorInput): NewsvendorPlan | null {
  // μ/σ لا نهائية أو سالبة مش «يقين صفر»: σ=∞ كانت بترجع هدف=μ
  // وخدمة ١٠٠٪. مدخل فاسد = لا خطة.
  if (!Number.isFinite(input.forecastQtyMilli) || input.forecastQtyMilli < 0
    || !Number.isFinite(input.sigmaQtyMilli) || input.sigmaQtyMilli < 0) return null;
  const mu = input.forecastQtyMilli, sigma = input.sigmaQtyMilli;
  let cf: number, basis: NewsvendorPlan["basis"];
  let cuEcon = 0, coEcon = 0;
  // تكلفة صفر مش «هالك ببلاش» — دي تكلفة مش متسجلة. CF=١ كان بيضخّم
  // الهدف لآخره على اقتصاديات كاذبة؛ من غير سعر وتكلفة حقيقيين مفيش
  // أساس اقتصادي، ومستوى الخدمة الصريح بس هو اللي يمشي ومعلَّم.
  const econComplete = Number.isFinite(input.pricePiasters) && (input.pricePiasters ?? 0) > 0
    && Number.isFinite(input.unitCostPiasters) && (input.unitCostPiasters ?? 0) > 0;
  if (econComplete) {
    const cu = Math.max(0, input.pricePiasters! - input.unitCostPiasters!) + clean(input.stockoutPenaltyPiasters ?? 0);
    const co = Math.max(0, input.unitCostPiasters! - clean(input.salvagePiasters ?? 0));
    if (cu + co <= 0) return null;
    cuEcon = cu; coEcon = co;
    cf = cu / (cu + co); basis = "economics";
  } else if (input.serviceLevel !== undefined && input.serviceLevel > 0 && input.serviceLevel < 1) {
    cf = input.serviceLevel; basis = "service-level";
  } else return null;
  // منتج خاسر (سعر ≤ تكلفة ومفيش عقوبة نفاد): الكسر الحرج صفر
  // والهدف صفر — قصّ سفلي 0.05 كان بيقترح إنتاج شبه المتوسط كله
  // بخسارة مؤكدة على كل وحدة. السقف العلوي بس بيمنع هدف لا نهائي
  // لما الهالك ببلاش (قيمة متبقية ≥ تكلفة).
  if (basis === "economics" && cf <= 0) {
    return { targetQtyMilli: 0, criticalFractile: 0, basis,
      expectedLeftoverQtyMilli: 0,
      expectedShortageQtyMilli: Math.round(expectedShortage(mu, sigma, 0)),
      servicePct: round1((sigma > 0 ? normCdf(-mu / sigma) : mu > 0 ? 0 : 1) * 100),
      economicsIncomplete: false,
      marginalDeathPct: null, effectiveOveragePiasters: null,
      expectedExpiredQtyMilli: null };
  }
  // صلاحية أيام: Co الفعالة = Co × P(الوحدة الحدية تموت). الوحدة
  // في موضع Q وتموت بس لو طلب عمرها التراكمي (L يوم) ما وصلهاش:
  // p = Φ((Q−Lμ)/(σ√L)). نقطة ثابتة CF↔Q بتتحل تكراريًا.
  // محاكاة (μ=١٠٠٠٠ σ=٤٠٠٠ سعر١٠٠٠ تكلفة٣٠٠): فترة واحدة هدف
  // ١٢٠٩٨، والأمثل فعليًا ~١٦٠٠٠ (يومين) / ~١٩٠٠٠ (٣ أيام) —
  // الصيغة دي بتدي ~١٥٥٠٠ / ~١٧٥٠٠، قريب من الأمثل من غير ما
  // تدّعي حل برمجة ديناميكية كامل. سقف CF هنا ٠٫٩٩٥ مش ٠٫٩٧:
  // احتمال الموت نفسه هو اللي بيحدّ الهدف، مش قص اعتباطي.
  const shelf = input.shelfLifeDays !== undefined
    && Number.isFinite(input.shelfLifeDays) && input.shelfLifeDays > 1
    ? input.shelfLifeDays : null;
  let marginalDeathPct: number | null = null;
  let effectiveOveragePiasters: number | null = null;
  if (basis === "economics" && shelf !== null && coEcon > 0) {
    let pDeath = 1;
    for (let iter = 0; iter < 50; iter++) {
      const q = Math.max(0, mu + normInv(clamp(cf, 0.001, 0.995)) * sigma);
      pDeath = sigma > 0
        ? normCdf((q - shelf * mu) / (sigma * Math.sqrt(shelf)))
        : q > shelf * mu ? 1 : 0;
      const next = cuEcon / (cuEcon + coEcon * Math.max(pDeath, 1e-6));
      if (Math.abs(next - cf) < 1e-9) { cf = next; break; }
      cf = next;
    }
    marginalDeathPct = Math.round(clamp(pDeath, 0, 1) * 10000) / 100;
    effectiveOveragePiasters = Math.round(coEcon * clamp(pDeath, 0, 1));
    cf = clamp(cf, 0.001, 0.995);
  } else {
    cf = clamp(cf, 0.001, 0.97);
  }
  const target = Math.max(0, mu + normInv(cf) * sigma);
  return {
    targetQtyMilli: Math.round(target),
    criticalFractile: Math.round(cf * 1000) / 1000,
    basis,
    expectedLeftoverQtyMilli: Math.round(expectedLeftover(mu, sigma, target)),
    expectedShortageQtyMilli: Math.round(expectedShortage(mu, sigma, target)),
    servicePct: round1((sigma > 0 ? normCdf((target - mu) / sigma) : target >= mu ? 1 : 0) * 100),
    economicsIncomplete: !econComplete,
    marginalDeathPct, effectiveOveragePiasters,
    expectedExpiredQtyMilli: shelf !== null && basis === "economics"
      ? Math.round(expectedLeftover(shelf * mu, sigma * Math.sqrt(shelf), target))
      : null,
  };
}

/** مخزون أمان ونقطة طلب: σمهلة = √(L·σd² + μ²·σL²). */
export function safetyStock(input: {
  dailyMeanQtyMilli: number; dailySigmaQtyMilli: number;
  leadDays: number; leadSigmaDays?: number; serviceLevel: number;
}): { safetyQtyMilli: number; reorderPointQtyMilli: number; leadDemandQtyMilli: number; leadSigmaQtyMilli: number } | null {
  if (![input.dailyMeanQtyMilli, input.dailySigmaQtyMilli, input.leadDays,
    input.leadSigmaDays ?? 0].every((v) => Number.isFinite(v) && v >= 0)) return null;
  const mu = input.dailyMeanQtyMilli, sd = input.dailySigmaQtyMilli;
  const L = input.leadDays, sL = input.leadSigmaDays ?? 0;
  if (mu <= 0 || L <= 0 || !(input.serviceLevel > 0 && input.serviceLevel < 1)) return null;
  const leadSigma = Math.sqrt(L * sd * sd + mu * mu * sL * sL);
  // خدمة تحت ٥٠٪ قرار صريح بنقطة طلب تحت متوسط المهلة — قصّها عند
  // ٠٫٥ كان بيخليها خدمة ٥٠٪ من غير ما يقول. السقف ٠٫٩٩٥ بس باقي.
  const safety = normInv(clamp(input.serviceLevel, 0.001, 0.995)) * leadSigma;
  return {
    safetyQtyMilli: Math.round(safety),
    reorderPointQtyMilli: Math.max(0, Math.round(mu * L + safety)),
    leadDemandQtyMilli: Math.round(mu * L),
    leadSigmaQtyMilli: Math.round(leadSigma),
  };
}

/** احتمال نفاد ونقص متوقع عند مخزون حالي مقابل طلب بكرة ~N(μ,σ²). */
export function stockoutRisk(input: { stockQtyMilli: number; forecastQtyMilli: number; sigmaQtyMilli: number }):
  { stockoutPct: number; expectedShortageQtyMilli: number } | null {
  if (![input.forecastQtyMilli, input.sigmaQtyMilli, input.stockQtyMilli]
    .every((v) => Number.isFinite(v) && v >= 0)) return null;
  const mu = input.forecastQtyMilli, sigma = input.sigmaQtyMilli, stock = input.stockQtyMilli;
  if (mu <= 0) return null;
  return {
    stockoutPct: round1((sigma > 0 ? 1 - normCdf((stock - mu) / sigma) : stock < mu ? 1 : 0) * 100),
    expectedShortageQtyMilli: Math.round(expectedShortage(mu, sigma, stock)),
  };
}

/** أساس رقم «المتوقع» في مخاطر الانتهاء — من غير σ الرقم سيناريو
 *  حتمي عند المتوسط مش توقّع، ولازم يبان كده مش يتلبس لبس التوقع. */
export type ExpectedBasis =
  | "simulated"               // σ موجودة: توقّع فعلي على توزيع الطلب
  | "deterministic-sigma-zero" // σ=٠ معلنة: حتمي بصدق
  | "deterministic-no-sigma"   // σ غايبة: سيناريو متوسط، مش توقّع
  | "expired-only-no-forecast"; // مفيش توقّع: المنتهي فعلًا بس

/** خطر انتهاء: طلب أفق الصلاحية μ·d وσ·√d مقابل المخزون — كمية متوقع
 *  تفضل وتموت، واحتمال أي هالك انتهاء. من غير σ: حتمي واحتمال null
 *  وexpectedBasis بيقول إنه سيناريو مش توقّع. */
export function expiryRisk(input: {
  stockQtyMilli: number; forecastDailyQtyMilli: number | null;
  sigmaDailyQtyMilli?: number; daysToExpiry: number;
}): { atRiskQtyMilli: number; expectedExpiredQtyMilli: number; expiryWastePct: number | null; coverDays: number | null;
  expectedBasis: ExpectedBasis } | null {
  if (input.forecastDailyQtyMilli === null
    || !Number.isFinite(input.forecastDailyQtyMilli) || input.forecastDailyQtyMilli <= 0
    || !Number.isFinite(input.stockQtyMilli) || input.stockQtyMilli < 0
    || Number.isNaN(input.daysToExpiry) || input.daysToExpiry <= 0) return null;
  const stock = input.stockQtyMilli, mu = input.forecastDailyQtyMilli;
  const d = input.daysToExpiry;
  // من غير تاريخ انتهاء (∞) مفيش خطر انتهاء — كان بيرجع null كأن
  // التوقّع غايب، وσ فاسدة بتتعامل كغياب σ مش يقين صفر.
  if (!Number.isFinite(d)) return {
    atRiskQtyMilli: 0, expectedExpiredQtyMilli: 0,
    expiryWastePct: input.sigmaDailyQtyMilli !== undefined
      && Number.isFinite(input.sigmaDailyQtyMilli) ? 0 : null,
    coverDays: round1(stock / mu),
    expectedBasis: input.sigmaDailyQtyMilli !== undefined
      && Number.isFinite(input.sigmaDailyQtyMilli) && input.sigmaDailyQtyMilli > 0
      ? "simulated" : input.sigmaDailyQtyMilli === 0
        ? "deterministic-sigma-zero" : "deterministic-no-sigma",
  };
  const muH = mu * d;
  const sigmaH = input.sigmaDailyQtyMilli !== undefined
    && Number.isFinite(input.sigmaDailyQtyMilli) && input.sigmaDailyQtyMilli >= 0
    ? input.sigmaDailyQtyMilli * Math.sqrt(d) : null;
  return {
    atRiskQtyMilli: Math.round(Math.max(0, stock - muH)),
    expectedExpiredQtyMilli: Math.round(sigmaH === null ? Math.max(0, stock - muH) : expectedLeftover(muH, sigmaH, stock)),
    expiryWastePct: sigmaH === null || sigmaH <= 0 ? null : round1(normCdf((stock - muH) / sigmaH) * 100),
    coverDays: round1(stock / mu),
    expectedBasis: sigmaH === null ? "deterministic-no-sigma"
      : sigmaH <= 0 ? "deterministic-sigma-zero" : "simulated",
  };
}

/** انتهاء من التشغيلات نفسها (FEFO): كل تشغيلة بأفقها الحقيقي، مش
 *  عمر صلاحية الصنف مطبق على كل المخزون. المنتهي فعلًا بيتحسب كامل،
 *  والمتوقع = E[max over horizons (تراكمي بينتهي − طلب تراكمي)+]
 *  بمحاكاة حتمية البذرة مضادة الأزواج على زيادات طلب مترابطة —
 *  أكبر توقّع عند أفق كان بيقلل عن توقّع الأكبر الحقيقي ~٨-١٥٪
 *  (تشغيلتين ١٠٠٠/يوم١+٢ وμ=σ=١٠٠٠: ٥٦٤ مقابل ٦١١ حقيقي). */
export function batchExpiryRisk(input: {
  batches: { qtyMilli: number; daysToExpiry: number }[];
  /** null = مفيش توقّع، مش طلب صفر: المنتهي فعلًا بس هو المؤكد،
   *  والمستقبلي ما يتحسبش كله هالك لمجرد غياب التوقّع */
  forecastDailyQtyMilli: number | null; sigmaDailyQtyMilli?: number;
}): { expiredQtyMilli: number; expectedExpiredQtyMilli: number; atRiskQtyMilli: number; nearestDaysToExpiry: number | null;
  /** من غير σ: expectedExpired سيناريو حتمي عند المتوسط (= atRisk)
   *  مش توقّع — الحقل باقي لتوافق API والأساس بيعلن حقيقته،
   *  والعرض لازم يفرّق بينهم. */
  expectedBasis: ExpectedBasis } {
  const mu = input.forecastDailyQtyMilli !== null
    && Number.isFinite(input.forecastDailyQtyMilli) && input.forecastDailyQtyMilli >= 0
    ? input.forecastDailyQtyMilli : null;
  const sigma = input.sigmaDailyQtyMilli !== undefined
    && Number.isFinite(input.sigmaDailyQtyMilli) && input.sigmaDailyQtyMilli >= 0
    ? input.sigmaDailyQtyMilli : null;
  const live = input.batches.filter((b) => Number.isFinite(b.qtyMilli) && b.qtyMilli > 0
      && Number.isFinite(b.daysToExpiry))
    .sort((a, b) => a.daysToExpiry - b.daysToExpiry);
  const expired = live.filter((b) => b.daysToExpiry <= 0)
    .reduce((a, b) => a + b.qtyMilli, 0);
  const future = mu === null ? [] : live.filter((b) => b.daysToExpiry > 0);
  let cum = 0, atRisk = 0;
  const horizons: { cumQty: number; days: number }[] = [];
  for (const b of future) {
    cum += b.qtyMilli;
    horizons.push({ cumQty: cum, days: b.daysToExpiry });
    atRisk = Math.max(atRisk, Math.max(0, cum - mu! * b.daysToExpiry));
  }
  let expected = atRisk;
  if (mu !== null && sigma !== null && sigma > 0 && horizons.length) {
    // مسارات طلب تراكمي بزيادات مستقلة بين آفاق الانتهاء، وكل زيادة
    // مقصوصة عند صفر والتراكمي رتيب ما بينزلش: مسار طلب سالب كان
    // بيخصم من طلب الأيام اللي بعده وبيضخّم الهالك المتوقع ٨–١٦٪
    // (تشغيلتين ١٠٠٠/يوم١+٢ μ=σ=١٠٠٠: ٦٠٧ مقابل ٥٢٢ حقيقي).
    // بذرة ثابتة + أزواج مضادة (z و−z) عشان النتيجة حتمية.
    const pairs = Math.max(512, Math.min(8192, Math.floor(65536 / horizons.length)));
    let seed = 0x9e3779b9;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed >>> 8) / 16777216;
    };
    let total = 0;
    for (let p = 0; p < pairs; p++) {
      const zs = horizons.map(() => {
        const u = Math.max(rnd(), 1e-12), v = rnd();
        return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
      });
      for (const sign of [1, -1]) {
        let demand = 0, prevDays = 0, worst = 0;
        horizons.forEach((h, i) => {
          const dt = Math.max(0, h.days - prevDays);
          prevDays = h.days;
          demand += Math.max(0, mu * dt + sign * zs[i] * sigma * Math.sqrt(dt));
          worst = Math.max(worst, h.cumQty - demand);
        });
        total += Math.max(0, worst);
      }
    }
    expected = total / (pairs * 2);
  }
  return {
    expiredQtyMilli: Math.round(expired),
    expectedExpiredQtyMilli: Math.round(expired + expected),
    atRiskQtyMilli: Math.round(expired + atRisk),
    nearestDaysToExpiry: live.length ? Math.min(...live.map((b) => b.daysToExpiry)) : null,
    expectedBasis: mu === null ? "expired-only-no-forecast"
      : sigma === null ? "deterministic-no-sigma"
        : sigma <= 0 ? "deterministic-sigma-zero" : "simulated",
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
  /** أرضية هدف صريحة (مجموع أهداف الفروع/طلبات معروفة لبكرة):
   *  الهدف العالمي ما ينزلش تحتها حتى لو توقّع الصنف الكلي أقل */
  minTargetQtyMilli?: number;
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
  /** الهدف مش newsvendor اقتصادي: سعر/تكلفة ناقصة، أو σ غايبة/
   *  فاسدة فالهدف متوسط خام رغم وجود السعر والتكلفة */
  economicsIncomplete: boolean;
  /** احتمال موت الوحدة الحدية قبل انتهائها ٪ لو الصلاحية > يوم
   *  والهدف اقتصادي — أساس Co الفعالة، معلن مش مخفي */
  marginalDeathPct: number | null;
}
export function productionPlan(input: ProductionPlanInput): ProductionPlan | null {
  const mu = clean(input.forecastQtyMilli);
  const stock = clean(input.stockQtyMilli), transit = clean(input.inTransitQtyMilli);
  const yieldQty = clean(input.yieldQtyMilli);
  if (yieldQty <= 0) return null;
  // هالك ٩٥٪ كان بيتحسب ٩٠٪ بسقف قص، وهالك ١٠٠٪ بينتج صافي
  // ١٠٥٠٠ من العدم. المعدل الحقيقي لحد قبل ١٠٠٪، و١٠٠٪+ = إنتاج
  // مستحيل لا خطة.
  const wasteRate = clean(input.wasteBps) / 10000;
  if (wasteRate >= 1) return null;
  const netYield = yieldQty * (1 - wasteRate);

  let target = mu;
  let nvCf: number | null = null;
  let marginalDeathPct: number | null = null;
  // من غير σ الهدف متوسط خام حتى لو السعر والتكلفة موجودين —
  // economicsIncomplete كان بيبقى false وبيكذب إن الهدف اقتصادي.
  // بيبقى false بس لما newsvendor اقتصادي يشتغل فعلًا.
  let economicsIncomplete = true;
  if (input.sigmaQtyMilli !== undefined) {
    const nv = newsvendorPlan({
      forecastQtyMilli: mu, sigmaQtyMilli: input.sigmaQtyMilli,
      pricePiasters: input.pricePiasters, unitCostPiasters: input.unitCostPiasters,
      salvagePiasters: input.salvagePiasters, stockoutPenaltyPiasters: input.stockoutPenaltyPiasters,
      serviceLevel: input.serviceLevel, shelfLifeDays: input.shelfLifeDays,
    });
    if (nv) {
      target = nv.targetQtyMilli; economicsIncomplete = nv.economicsIncomplete;
      nvCf = nv.criticalFractile; marginalDeathPct = nv.marginalDeathPct;
    }
  }
  if (input.minTargetQtyMilli !== undefined && Number.isFinite(input.minTargetQtyMilli))
    target = Math.max(target, Math.max(0, input.minTargetQtyMilli));
  const need = Math.max(0, target - stock - transit);
  let batches = need === 0 ? 0 : Math.ceil(need / netYield);
  let capped = false, raised = false, conflict = false;

  const minTarget = input.minTargetQtyMilli !== undefined && Number.isFinite(input.minTargetQtyMilli)
    ? Math.max(0, input.minTargetQtyMilli) : 0;
  if (input.shelfLifeDays !== undefined && input.shelfLifeDays > 0 && (mu > 0 || minTarget > 0)) {
    // أقصى إنتاج يتباع قبل ما يموت: طلب العمر كله ناقص اللي موجود/جاي.
    // (تقريب: طلب يومي ثابت = توقّع بكرة؛ forecastHorizon أدق لو اتوصل.)
    // أرضية هدف صريحة لبكرة (طلب معروف/حد أدنى فروع) جزء من اللي
    // يتباع قبل الانتهاء لو الصلاحية بتغطي بكرة: سقف على μ بس كان
    // بيقص إنتاج طلب مؤكد ٥٠٠٠ لتشغيلتين عشان التوقّع ١٠٠٠.
    // وبأساس newsvendor/خدمة السقف عند نفس الكسر الحرج لطلب العمر
    // مش عند متوسطه: سقف متوسط كان بيحسب انتهاء الصلاحية مرتين
    // (مرة في Co ومرة سقفًا) فصنف هامشه عالي وصلاحيته يوم يتنتج
    // للمتوسط بخدمة ٥٠٪ مهما كانت الاقتصاديات. ومن غير أساس
    // اقتصادي/خدمي السقف متوسط زي ما كان.
    const floorSellable = minTarget * Math.min(1, input.shelfLifeDays);
    const sigmaNv = input.sigmaQtyMilli !== undefined && Number.isFinite(input.sigmaQtyMilli)
      ? Math.max(0, input.sigmaQtyMilli) : 0;
    const demandCap = nvCf !== null && sigmaNv > 0 && Number.isFinite(input.shelfLifeDays)
      ? mu * input.shelfLifeDays
        + normInv(clamp(nvCf, 0.001, 0.97)) * sigmaNv * Math.sqrt(input.shelfLifeDays)
      : mu * input.shelfLifeDays;
    const sellable = Math.max(0, Math.max(demandCap, floorSellable) - stock - transit);
    // تقريب تشغيلة لفوق مش كسر سقف: السقف توقّع طلب مش حد فيزيائي،
    // وقصّه لتحت كان بينقص تشغيلة كاملة عن الهدف بانتظام.
    const capBatches = sellable > 0 ? Math.ceil(sellable / netYield) : 0;
    if (batches > capBatches) { batches = capBatches; capped = true; }
    // التعارض حتى لو السقف صفّر التشغيلات: الحد الأدنى هيرفعها فوق
    // سقف الصلاحية، ولازم يبان مش يتخفي ورا batches=0.
    if (input.minBatches !== undefined && Number.isFinite(input.minBatches)
        && need > 0 && Math.ceil(input.minBatches) > capBatches)
      conflict = true;
  }
  if (input.minBatches !== undefined && Number.isFinite(input.minBatches)
      && need > 0 && batches < Math.ceil(input.minBatches)) {
    batches = Math.ceil(input.minBatches); raised = true;
  }
  if (input.maxBatches !== undefined && Number.isFinite(input.maxBatches)) {
    const cappedMax = Math.min(batches, Math.max(0, Math.floor(input.maxBatches)));
    if (cappedMax < batches) raised = false; // الحد الأقصى كسر الحد الأدنى — ما ندّعيش الرفع حصل
    batches = cappedMax;
  }

  const producedNet = batches * netYield;
  const available = stock + transit + producedNet;
  const sigma = input.sigmaQtyMilli !== undefined
    && Number.isFinite(input.sigmaQtyMilli) && input.sigmaQtyMilli >= 0
    ? input.sigmaQtyMilli : null;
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
    marginalDeathPct,
  };
}

/** توافق قديم + اختياري جديد: من غير مدخلات إضافية نفس الحساب القديم. */
export function suggestedBatches(input: ProductionPlanInput): ProductionPlan {
  return productionPlan(input) ?? {
    needQtyMilli: Math.max(0, clean(input.forecastQtyMilli) - clean(input.stockQtyMilli) - clean(input.inTransitQtyMilli)),
    batches: 0, targetQtyMilli: Math.round(clean(input.forecastQtyMilli)), producedNetQtyMilli: 0,
    expectedLeftoverQtyMilli: null, expectedShortageQtyMilli: null,
    cappedByShelfLife: false, raisedToMinBatch: false, minBatchExceedsShelfCap: false,
    economicsIncomplete: true, marginalDeathPct: null,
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
  allocations: { fromBranchId: string; toBranchId: string; qtyMilli: number;
    /** نصيب التخصيص ده بس من الهالك المتجنب — مش إجمالي الخطة مكررًا */
    expiryAvoidedQtyMilli: number }[];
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
    // مانح توقّعه صفر ومخزونه ١٠٠٠٠ وصلاحيته يوم: كله هيموت عنده،
    // مش expiryExcess صفر لمجرد إن μ صفر.
    const expiryExcess = b.shelfLifeDays !== undefined
      && Number.isFinite(b.shelfLifeDays) && b.shelfLifeDays > 0
      ? Math.max(0, stock - mu * b.shelfLifeDays) : 0;
    return {
      branchId: b.branchId, mu, stock, target,
      surplus: Math.max(0, stock - target),
      deficit: Math.max(0, target - stock),
      expiryExcess,
      cover: mu > 0 ? stock / mu : stock > 0 ? Number.POSITIVE_INFINITY : 0,
    };
  });
  const costCompared = Number.isFinite(input.transferCostPiastersPerUnit)
    && Number.isFinite(input.productionCostPiastersPerUnit);
  const transferWorthwhile = !costCompared
    || input.transferCostPiastersPerUnit! < input.productionCostPiastersPerUnit!;
  const minQty = Math.max(0, clean(input.minTransferQtyMilli ?? 0));

  const donors = positions.filter((p) => p.surplus > 0)
    .sort((a, b) => (b.expiryExcess - a.expiryExcess) || (b.cover - a.cover));
  const receivers = positions.filter((p) => p.deficit > 0)
    .sort((a, b) => b.deficit - a.deficit);
  const allocations: TransferPlan["allocations"] = [];
  let expiryAvoided = 0;
  if (transferWorthwhile) {
    receivers.forEach((r, ri) => {
      for (const d of donors) {
        if (r.deficit <= 0) break;
        if (d.branchId === r.branchId || d.surplus <= 0) continue;
        let qty = Math.min(r.deficit, d.surplus);
        // حد أدنى التحويل بيمنع مشاوير تافهة، مش بيحبس مخزون هيموت:
        // تخصيص كله من فائض انتهاء المانح كان بيترفض لو تحت الحد،
        // فيموت عند المانح ويتنتج بداله تشغيلة كاملة عند المستقبل.
        // وتجاوز صغير فوق العجز (≤٢٥٪ منه) لبلوغ الحد أرخص من
        // تشغيلة إنتاج لعجز كان هيتغطى بفائض موجود.
        if (qty < minQty && d.surplus >= minQty && minQty - qty <= 0.25 * qty)
          qty = minQty;
        else if (qty < minQty && d.expiryExcess < qty) continue;
        // حجز حد أدنى لمستقبل لاحق: مانح فائضه ٩٠٠٠ ومستقبلين
        // عجزهم ٥٠٠٠/٤٠٠٠ وحد ٤٥٠٠ — الجشع كان بيدي الأول ٥٠٠٠
        // ويحبس ٤٠٠٠ تحت الحد، والتقسيم ٤٥٠٠/٤٥٠٠ بيغطي الكل
        // تقريبًا. بننقص الحالي لترك حد كامل لو هو نفسه فوق الحد.
        const leftover = d.surplus - qty;
        if (minQty > 0 && leftover > 0 && leftover < minQty
            && receivers.slice(ri + 1).some((x) => x.deficit > 0)) {
          const reduced = d.surplus - minQty;
          if (reduced >= minQty && reduced < qty) qty = reduced;
        }
        const avoided = Math.min(qty, d.expiryExcess);
        allocations.push({ fromBranchId: d.branchId, toBranchId: r.branchId,
          qtyMilli: Math.round(qty), expiryAvoidedQtyMilli: Math.round(avoided) });
        expiryAvoided += avoided;
        d.expiryExcess = Math.max(0, d.expiryExcess - qty);
        d.surplus -= qty; r.deficit = Math.max(0, r.deficit - qty);
      }
    });
  }
  const residual = receivers.reduce((a, r) => a + r.deficit, 0);
  let batches: number | null = null;
  if (input.yieldQtyMilli !== undefined && Number.isFinite(input.yieldQtyMilli) && input.yieldQtyMilli > 0) {
    const wasteRate = clean(input.wasteBps ?? 0) / 10000;
    // هالك ١٠٠٪: الإنتاج مستحيل، batches=null مش تشغيلات من العدم
    // بسقف قص ٩٠٪.
    if (wasteRate < 1) {
      const netYield = input.yieldQtyMilli * (1 - wasteRate);
      batches = residual === 0 ? 0 : Math.ceil(residual / netYield);
    }
  }
  return {
    allocations,
    residualNeedQtyMilli: Math.round(residual),
    batches,
    expiryAvoidedQtyMilli: Math.round(expiryAvoided),
    basis: costCompared ? "cost-compared" : "transfer-first-perishable",
  };
}

/** مخزون صالح لخطة الإنتاج: كل فرع لحد هدفه، زائد اللي التحويل
 *  المقترح هينقله فعلًا من فائض لعجز، زائد مركز المصنع الفعّال.
 *  من غير حد التحويل كنا بنقترح إنتاج وتحويل لنفس العجز مرتين:
 *  فرع عنده ١٠٠ وفرع صفر وهدف كل واحد ١٠ — الخطة القديمة تنتج ١٠
 *  والتحويل ينقل ١٠ في نفس الوقت. */
export function usablePlanStockQtyMilli(input: {
  branches: { effectiveQtyMilli: number; capQtyMilli: number }[];
  transferAllocationsQtyMilli: number;
  factoryEffectiveQtyMilli: number;
}): number {
  const capped = input.branches.reduce((a, b) =>
    a + Math.min(Math.max(0, clean(b.effectiveQtyMilli)), Math.max(0, clean(b.capQtyMilli))), 0);
  return Math.round(capped + Math.max(0, clean(input.transferAllocationsQtyMilli))
    + Math.max(0, clean(input.factoryEffectiveQtyMilli)));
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
  /** تشغيلات المخزون بانتهائها: المركز الفعّال FEFO — مخزون هيموت
   *  قبل ما الاستهلاك يوصله مش تغطية، مهما كان رقمه في الدفتر */
  stockBatches?: { qtyMilli: number; daysToExpiry: number }[];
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
  /** عمر الصلاحية أقصر من مهلة التوريد: النفاد قبل الوصول بنيوي،
   *  مش مشكلة كمية طلب — لازم يبان مش يتخفي ورا cappedByExpiry */
  shelfLifeBelowLeadTime: boolean;
}
/** من غير مهلة/سلسلة: نفس سلوك التغطية القديم بالضبط.
 *  بمهلة: سياسة (s,S) — s نقطة طلب بأمان، S = s+EOQ (أو تغطية مستهدفة)
 *  مقصوصة بسقف صلاحية ومرقّاة لعبوة. استهلاك صفر = لا توصية. */
export function reorderPlan(input: ReorderInput): ReorderPlan | null {
  const stock = clean(input.stockQtyMilli), onOrder = clean(input.onOrderQtyMilli ?? 0);
  // هدف تغطية فاسد (NaN/سالب) مش طلب NaN: الافتراضي ١٤ يوم.
  const targetCoverDays = input.targetCoverDays !== undefined
    && Number.isFinite(input.targetCoverDays) && input.targetCoverDays > 0
    ? input.targetCoverDays : 14;
  const shelfLife = input.shelfLifeDays !== undefined
    && Number.isFinite(input.shelfLifeDays) && input.shelfLifeDays > 0
    ? input.shelfLifeDays : null;
  let dailyUse: number, dailySigma: number | null = null;
  if (input.dailyUseSeriesQtyMilli && input.dailyUseSeriesQtyMilli.length >= 1
      && input.dailyUseSeriesQtyMilli.length < 3
      && mean(cleanSeries(input.dailyUseSeriesQtyMilli)) > 0) {
    // خامة اتولدت من يوم/يومين (المستدعي بيقص السلسلة من إنشائها):
    // مقامها أيام وجودها مش ٢٨ — ١٠٠٠/يوم ليومين كانت بتتحسب ٧١.
    const xs = cleanSeries(input.dailyUseSeriesQtyMilli);
    dailyUse = mean(xs);
    dailySigma = dailyUse * 0.3; // دليل رفيع جدًا ≠ يقين
  } else if (input.dailyUseSeriesQtyMilli && input.dailyUseSeriesQtyMilli.length >= 3) {
    const xs = cleanSeries(input.dailyUseSeriesQtyMilli);
    if (mean(xs) <= 0) return null;
    // خامة ماتت: لا استهلاك آخر ١٤ يوم = لا إعادة طلب مهما كان تاريخها،
    // حتى لو المخزون صفر — طلبها بيحوّل راكد جديد.
    if (xs.slice(-14).every((v) => v <= 0)) return null;
    // متانة: يوم تشغيلة شاذ (١٠٠ ضعف) ما يحرّكش μ ولا σ — winsorize عند
    // وسيط + ٥×MAD (أو ٣× وسيط لو MAD صفر)، وبعدين EWMA على المقصوص.
    // أصفار قبل أول استهلاك (خامة جديدة) مش استهلاك صفري — بتتقص.
    // والاستهلاك المتقطع (تشغيلة أسبوعية: ٢١ صفر و٤ قمم) EWMA بيخنقه:
    // وسيط صفر كان بيخلي سقف القص = المتوسط، فخامة ١٠٠٠/يوم تتحسب
    // ١٥٢ والتغطية ٤٦ يوم بدل ٧ — ما بنطلبش لحد ما الإنتاج يقف.
    // المتقطع/الجديد: متوسط مقصوص عند ٣× وسيط أيام الاستعمال.
    const firstUse = xs.findIndex((v) => v > 0);
    const trimmed = firstUse > 0 ? xs.slice(firstUse) : xs;
    const nz = trimmed.filter((v) => v > 0).sort((a, b) => a - b);
    const medianNz = nz.length ? nz[Math.floor(nz.length / 2)] : 0;
    if (trimmed.length < 7 || nz.length / trimmed.length < 0.5) {
      // مقام المتوسط: أيام ما بعد أول استعمال + أصفار طور بحد
      // أقصى فجوة استعمال واحدة. خامة بدأت من ١٠ أيام كل ٣ أيام
      // كانت بتتحسب على ٢٨ كاملة (٤٢٩/يوم بدل ~١٠٠٠) فما نطلبش
      // لحد الوقوف، وخامة أسبوعية أول استعمالها يوم ٦ أصفار طورها
      // جزء من دورتها (قصّها كان بيضخّمها ١٢٧٣ بدل ١٠٠٠).
      const base = trimmed;
      const capSparse = medianNz > 0 ? medianNz * 3 : Number.POSITIVE_INFINITY;
      const capped = base.map((v) => Math.min(v, capSparse));
      const nzPos = trimmed.flatMap((v, i) => (v > 0 ? [i] : []));
      const avgGap = nzPos.length >= 2
        ? (nzPos[nzPos.length - 1] - nzPos[0]) / (nzPos.length - 1)
        : nz.length ? trimmed.length / nz.length : 0;
      const phaseDays = nz.length < trimmed.length ? Math.min(firstUse, avgGap) : 0;
      dailyUse = capped.reduce((a, v) => a + v, 0) / (trimmed.length + phaseDays);
      // ٣ أيام استعمال بس مش يقين: أرضية σ أعلى لما الدليل رفيع
      dailySigma = Math.max(Math.sqrt(mean(capped.map((v) => (v - dailyUse) ** 2))),
        dailyUse * (nz.length < 4 ? 0.3 : 0.03));
    } else {
      const sorted = [...trimmed].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      const mad = [...trimmed].map((v) => Math.abs(v - median)).sort((a, b) => a - b)[Math.floor(trimmed.length / 2)];
      const cap = mad > 0 ? median + 5 * 1.4826 * mad : median > 0 ? median * 3 : mean(trimmed);
      const wins = trimmed.map((v) => Math.min(v, cap));
      // Holt مخمّد مش EWMA أعمى: استهلاك نامي خطيًا ٥٠٠→١٨٥٠ كان
      // بيتحسب ١٧٠٠ (تأخر بنيوي) ونازل ١٨٥٠→٥٠٠ بيتحسب ٦٥٠،
      // فطلب المهلة والأمان منحازين في الاتجاهين.
      let level = wins[0], trend = 0;
      const phi = 0.85;
      const resid: number[] = [];
      for (let i = 1; i < wins.length; i++) {
        const pred = level + phi * trend;
        const innov = clamp(wins[i] - pred, -Math.max(level, cap * 0.5), Math.max(level, cap * 0.5));
        resid.push(innov);
        const newLevel = Math.max(0, pred + 0.25 * innov);
        trend = 0.1 * (newLevel - level) + 0.9 * phi * trend;
        level = newLevel;
      }
      dailyUse = Math.max(0, level + clamp(phi * trend, -0.15 * level, 0.15 * level));
      dailySigma = Math.sqrt(mean(resid.map((e) => e * e)));
    }
  } else {
    if (!Number.isFinite(input.usedQtyMilli28d) || input.usedQtyMilli28d <= 0) return null;
    dailyUse = input.usedQtyMilli28d / 28;
  }
  if (!Number.isFinite(dailyUse) || dailyUse <= 0) return null;
  // مخزون فعّال FEFO: كل تشغيلة تساهم بس باللي الاستهلاك يقدر
  // يوصله قبل انتهائها — ١٤ يوم دفتريًا بينتهي بعد ٣ أيام تغطيته ٣.
  let effectiveStock = stock;
  if (input.stockBatches?.length) {
    let usable = 0;
    const sorted = [...input.stockBatches]
      .filter((b) => Number.isFinite(b.qtyMilli) && b.qtyMilli > 0 && !Number.isNaN(b.daysToExpiry))
      .sort((a, b) => a.daysToExpiry - b.daysToExpiry);
    for (const b of sorted) {
      const sellableBeforeExpiry = Number.isFinite(b.daysToExpiry)
        ? dailyUse * Math.max(0, b.daysToExpiry) : Number.POSITIVE_INFINITY;
      usable += clamp(sellableBeforeExpiry - usable, 0, b.qtyMilli);
    }
    // مخزون دفتري مش مربوط بتشغيلة (بيانات ناقصة/قديمة) مش هالك
    // مؤكد: تجاهله كان بيحوّل تغطية ١٠٠ يوم ليوم واحد وطلب فوري
    // لمجرد إن تشغيلة واحدة صغيرة هي اللي متسجلة بانتهاء.
    const batchTotal = sorted.reduce((a, b) => a + b.qtyMilli, 0);
    const unbatched = Math.max(0, stock - batchTotal);
    effectiveStock = Math.min(stock, usable + unbatched);
  }
  const coverDays = effectiveStock / dailyUse;
  const base = {
    dailyUseQtyMilli: Math.round(dailyUse),
    coverDays: round1(coverDays),
    dailySigmaQtyMilli: dailySigma === null ? null : Math.round(dailySigma),
  };

  if (input.leadDays === undefined || !Number.isFinite(input.leadDays) || input.leadDays <= 0) {
    // اللي مطلوب فعلًا (on-order) جزء من المركز حتى من غير مهلة —
    // تجاهله كان بيطلب نفس الخامة مرتين.
    let target = Math.max(dailyUse * targetCoverDays, clean(input.minStockQtyMilli));
    let cappedByExpiry = false;
    if (shelfLife !== null && target > dailyUse * shelfLife) {
      target = dailyUse * shelfLife; cappedByExpiry = true;
    }
    let reorder = Math.max(0, target - effectiveStock - onOrder);
    if (reorder > 0 && input.packQtyMilli !== undefined && Number.isFinite(input.packQtyMilli) && input.packQtyMilli > 0) {
      // تقريب العبوة لفوق ما يكسرش سقف الصلاحية — حتى لو الهدف نفسه
      // تحت السقف: هدف ٧٩٠٠ وسقف ٨٥٠٠ وعبوة ٦٠٠٠ كانت بتطلب
      // ١٢٠٠٠ وcappedByExpiry بيقول لأ. تحت السقف = عبوات كاملة،
      // وعبوة واحدة حد أدنى لو العبوة أكبر من السقف كله.
      const rounded = Math.ceil(reorder / input.packQtyMilli) * input.packQtyMilli;
      const floored = Math.floor(reorder / input.packQtyMilli) * input.packQtyMilli;
      const expiryHeadroom = shelfLife !== null
        ? dailyUse * shelfLife - effectiveStock - onOrder : Number.POSITIVE_INFINITY;
      if (rounded > expiryHeadroom) cappedByExpiry = true;
      reorder = rounded > expiryHeadroom
        ? (floored > 0 ? floored : input.packQtyMilli) : rounded;
    }
    return {
      ...base,
      reorderQtyMilli: Math.round(reorder),
      reorderPointQtyMilli: null, safetyStockQtyMilli: null, eoqQtyMilli: null,
      stockoutBeforeArrivalPct: null, cappedByExpiry,
      aboveReorderPoint: effectiveStock + onOrder >= target,
      shelfLifeBelowLeadTime: false,
    };
  }

  const L = input.leadDays;
  const service = input.serviceLevel !== undefined && input.serviceLevel > 0 && input.serviceLevel < 1
    ? input.serviceLevel : 0.9;
  const ss = dailySigma !== null
    ? safetyStock({ dailyMeanQtyMilli: dailyUse, dailySigmaQtyMilli: dailySigma, leadDays: L, leadSigmaDays: input.leadSigmaDays, serviceLevel: service })
    : null;
  // من غير σ يومية: نقطة طلب = طلب مهلة + حد أدنى مخزون، والأمان معلن null
  const reorderPoint = ss ? ss.reorderPointQtyMilli : dailyUse * L + clean(input.minStockQtyMilli);
  const leadMu = dailyUse * L;
  const leadSigma = ss?.leadSigmaQtyMilli ?? null;
  // النفاد قبل الوصول على المخزون الفعلي بس: اللي في الطريق ميعاد
  // وصوله مش معروف، وحسابه في المركز كان بيعلن ٠٪ نفاد لمخزون
  // صفر وطلب في الطريق — كأن الطلب وصل لحظة صدوره. الافتراض
  // المعلن: الوصول بعد مهلة كاملة من دلوقتي (حد أعلى للخطر).
  // وσ صفر (استهلاك ثابت) نفاد حتمي ٠/١٠٠ مش null.
  const stockoutPct = leadSigma === null ? null
    : leadSigma > 0
      ? round1((1 - normCdf((effectiveStock - leadMu) / leadSigma)) * 100)
      : effectiveStock < leadMu ? 100 : 0;

  let eoq: number | null = null;
  if (input.orderCostPiasters !== undefined && input.unitCostPiasters !== undefined
      && input.holdingRateBpsPerYear !== undefined && input.unitCostPiasters > 0
      && input.holdingRateBpsPerYear > 0 && input.orderCostPiasters >= 0
      && Number.isFinite(input.orderCostPiasters) && Number.isFinite(input.unitCostPiasters)
      && Number.isFinite(input.holdingRateBpsPerYear)) {
    const annualDemandUnits = (dailyUse / 1000) * 365;
    const holdingPerUnitYear = input.unitCostPiasters * (input.holdingRateBpsPerYear / 10000);
    eoq = Math.sqrt((2 * annualDemandUnits * input.orderCostPiasters) / holdingPerUnitYear) * 1000;
  }
  const position = effectiveStock + onOrder;
  const above = position > reorderPoint;
  let orderUpTo = Math.max(
    reorderPoint + (eoq ?? dailyUse * Math.max(1, targetCoverDays - L)),
    clean(input.minStockQtyMilli),
  );
  let cappedByExpiry = false;
  if (shelfLife !== null) {
    const cap = dailyUse * shelfLife;
    if (orderUpTo > cap) { orderUpTo = cap; cappedByExpiry = true; }
  }
  let reorder = above ? 0 : Math.max(0, orderUpTo - position);
  if (reorder > 0 && input.packQtyMilli !== undefined && Number.isFinite(input.packQtyMilli) && input.packQtyMilli > 0) {
    const rounded = Math.ceil(reorder / input.packQtyMilli) * input.packQtyMilli;
    const floored = Math.floor(reorder / input.packQtyMilli) * input.packQtyMilli;
    const expiryHeadroom = shelfLife !== null
      ? dailyUse * shelfLife - position : Number.POSITIVE_INFINITY;
    if (rounded > expiryHeadroom) cappedByExpiry = true;
    reorder = rounded > expiryHeadroom
      ? (floored > 0 ? floored : input.packQtyMilli) : rounded;
  }
  return {
    ...base,
    reorderQtyMilli: Math.round(reorder),
    reorderPointQtyMilli: Math.round(reorderPoint),
    safetyStockQtyMilli: ss ? ss.safetyQtyMilli : null,
    eoqQtyMilli: eoq === null ? null : Math.round(eoq),
    stockoutBeforeArrivalPct: stockoutPct,
    cappedByExpiry,
    aboveReorderPoint: above,
    shelfLifeBelowLeadTime: shelfLife !== null && shelfLife < L,
  };
}

/** أيام تغطية مخزون صنف على توقّع بكرة — التغطية ما تعديش عمر
 *  الصلاحية: مخزون يكفي حسابيًا ٢٠ يوم ويموت بعد ٤ تغطيته ٤ بس. */
export function coverDays(stockQtyMilli: number, forecastQtyMilli: number,
  shelfLifeDays?: number): number | null {
  if (!Number.isFinite(forecastQtyMilli) || forecastQtyMilli <= 0
    || !Number.isFinite(stockQtyMilli)) return null;
  const cover = Math.max(0, stockQtyMilli) / forecastQtyMilli;
  return round1(shelfLifeDays !== undefined && Number.isFinite(shelfLifeDays) && shelfLifeDays > 0
    ? Math.min(cover, shelfLifeDays) : cover);
}

/* ================= ١٠٠: تقويم/إنقاذ/مكوّنات/تارة ================= */
/** حدث تقويم على توقّع بكرة: عامل مالك صريح يضرب μ وσ، وغيابه
 *  (غير مقاس) بيوسّع σ بتباين إضافي مساوٍ (σ√٢) معلن — مش عامل مخترع. */
export function calendarAdjust(muQtyMilli: number, sigmaQtyMilli: number | null,
  event: { factorBps?: number | null } | null | undefined) {
  if (!event) return { muQtyMilli, sigmaQtyMilli, measured: true, widened: false };
  if (event.factorBps != null && Number.isFinite(event.factorBps) && event.factorBps >= 0) {
    const f = event.factorBps / 10000;
    return { muQtyMilli: Math.round(muQtyMilli * f),
      sigmaQtyMilli: sigmaQtyMilli === null ? null : Math.round(sigmaQtyMilli * f),
      measured: true, widened: false };
  }
  return { muQtyMilli,
    sigmaQtyMilli: sigmaQtyMilli === null ? null
      : Math.round(sigmaQtyMilli * Math.SQRT2),
    measured: false, widened: true };
}

/** قيمة إنقاذ متعلمة من بيع تخفيض آخر يوم فعلي: إيراد التخفيض على
 *  قيمة الكمية بسعرها الكامل. عينة صغيرة = null معلن، مش رقم. */
export function learnedSalvageBps(rows: { qtyMilli: number;
  unitPricePiasters: number; revenuePiasters: number }[],
  opts: { minRows?: number } = {}): { bps: number; rows: number } | null {
  const usable = rows.filter((r) => r.qtyMilli > 0 && r.unitPricePiasters > 0
    && r.revenuePiasters >= 0);
  if (usable.length < (opts.minRows ?? 3)) return null;
  const full = usable.reduce((a, r) =>
    a + r.qtyMilli / 1000 * r.unitPricePiasters, 0);
  if (full <= 0) return null;
  const got = usable.reduce((a, r) => a + r.revenuePiasters, 0);
  return { bps: Math.round(clamp(got / full, 0, 1) * 10000), rows: usable.length };
}

/** تفجير احتياج مكوّن منتج في وصفة لخاماته (ومكوّنات مكوّناته)
 *  مع منع دورات صريح — دورة = خطأ بالاسم، مش لف لا نهائي. */
export function explodeComponentNeed(input: {
  productId: string; qtyMilli: number;
  recipes: Map<string, { yieldQtyMilli: number; lines: {
    ingredientId?: string | null; componentProductId?: string | null;
    qtyMilli: number }[] }>;
}): { ingredients: Map<string, number>; components: Map<string, number> } {
  const ingredients = new Map<string, number>();
  const components = new Map<string, number>();
  const seenQty = new Map<string, number>();
  const walk = (pid: string, qty: number, path: string[]) => {
    if (path.length > 12) throw new Error("عمق مكوّنات الوصفة أكبر من الحد");
    if (path.includes(pid))
      throw new Error(`دورة مكوّنات في الوصفة: ${[...path, pid].join(" ← ")}`);
    const recipe = input.recipes.get(pid);
    if (!recipe || recipe.yieldQtyMilli <= 0)
      throw new Error("مكوّن منتج من غير وصفة — الاحتياج ما يتفجرش");
    const batches = qty / recipe.yieldQtyMilli;
    for (const l of recipe.lines) {
      const need = Math.ceil(l.qtyMilli * batches);
      if (l.ingredientId && !l.componentProductId)
        ingredients.set(l.ingredientId,
          (ingredients.get(l.ingredientId) ?? 0) + need);
      else if (l.componentProductId && !l.ingredientId) {
        components.set(l.componentProductId,
          (components.get(l.componentProductId) ?? 0) + need);
        walk(l.componentProductId, need, [...path, pid]);
      } else throw new Error("سطر وصفة لازم خامة أو مكوّن منتج واحد بس");
    }
  };
  walk(input.productId, input.qtyMilli, []);
  return { ingredients, components };
}

/** تارة: وزن العلبة بيخصم من وزن البيع — الصافي ما ينزلش تحت صفر. */
export function netWeightAfterTare(grossQtyMilli: number, tareGrams: number) {
  const tareMilli = Math.max(0, Math.round(tareGrams || 0)); // جرام = ملي كجم
  return { netQtyMilli: Math.max(0, grossQtyMilli - tareMilli),
    tareQtyMilli: Math.min(grossQtyMilli, tareMilli) };
}
