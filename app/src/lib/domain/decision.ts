/** محرك قرار بكرة الموحّد — طبقة فوق خطة كل صنف لوحده (suggestedBatches).
 *
 *  الدرس (مكوك/DIOS): الخطة اللي كل صنف فيها لوحده ممكن تبقى غير قابلة
 *  للتنفيذ أصلًا — مجموع التشغيلات ممكن يعدّي مخزون خامة مشتركة أو طاقة
 *  المصنع أو السيولة، ومحدش بيقول. هنا نموذج واحد مترابط: كل تشغيلة
 *  إضافية ليها قيمة حدّية (مبيعات متوقعة إضافية من توزيع الطلب، ربح،
 *  فائض متوقع، نقد خارج)، والتوزيع بيحترم القيود الصلبة كلها مع بعض،
 *  والأهداف بأوزان صريحة (هامش/خدمة/هالك/سيولة) بتغيّر النتيجة فعلًا،
 *  وكل قصّ له سبب بالاسم (خامة X خلصت/طاقة/سيولة/قيمة سالبة).
 *
 *  صدق منهجي: التوزيع جشع بالقيمة الحدّية الموزونة مقسومة على ندرة
 *  الموارد + تحسين محلي بتبديلات — near-optimal مش optimal مطلق، ومفيش
 *  solver تجاري. القيود الاختيارية (طاقة/سيولة) من إعدادات صريحة بس؛
 *  غيابها = غير مقيد ومُعلن في المخرجات، ممنوع رقم مخترع. تشغيلة قيمتها
 *  الموزونة سالبة ما تتخصصش — إلا الملتزم حتميًا (تورتة/حد أدنى) وده
 *  منفصل وبيتخصص دايمًا، ولو مستحيل بيبان تعارض مش قصّ صامت.
 *  نقي وحتمي: نفس مدخل = نفس مخرج، من غير عشوائية ولا وقت. */
import { normCdf, normPdf } from "./ops";

const clean = (v: number) => (Number.isFinite(v) ? Math.max(0, v) : 0);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const EPS = 1e-9;

export interface DecisionWeights {
  /** وزن الربح الحدّي (قرش) */ margin: number;
  /** وزن خدمة الطلب: قيمة المبيعات المتوقعة الإضافية فوق الربح */ service: number;
  /** وزن كره الفائض: تكلفة الفائض المتوقع الإضافي */ waste: number;
  /** وزن كره خروج النقد: تكلفة التشغيلة نقدًا */ cash: number;
}

export interface DecisionItemInput {
  id: string; name: string; sellBy?: string;
  /** مرغوب الخطة الحالية (suggestedBatches) */ desiredBatches: number;
  /** ملتزم حتمي (تورتة معروفة/حد أدنى) — منفصل عن المرغوب وما يتقصش بصمت */
  committedBatches?: number;
  /** عائد صالح للبيع لكل تشغيلة بعد الهالك */ netYieldQtyMilli: number;
  forecastQtyMilli: number;
  /** σ الطلب — غيابها = حتمي بالتوقع، مش يقين متلفق */ sigmaQtyMilli?: number | null;
  /** مخزون صالح لبكرة (نفس أساس الخطة الحالية) */ stockQtyMilli: number;
  pricePiasters: number;
  /** تكلفة الوحدة الصالحة (لكل ١٠٠٠ ملي) */ unitCostPiasters: number;
  /** نقد خارج لكل تشغيلة — الافتراضي unitCost×العائد الصافي */
  batchCashPiasters?: number;
  ingredients: { ingredientId: string; qtyMilliPerBatch: number }[];
  /** استهلاك موارد عامة (شيف/فرن/تغليف) لكل تشغيلة */
  resourceUses?: { resourceId: string; qtyMilliPerBatch: number }[];
}

export interface DecisionIngredientInput {
  id: string; name: string; baseUnit: string;
  stockQtyMilli: number; costPiastersPerUnit: number;
}

export interface DecisionResourceInput {
  id: string; name: string; kind?: string; unitLabel?: string;
  /** سعة مالك صريحة ×١٠٠٠ — null/غياب = غير مقيد معلن، مش صفر */
  capacityMilliPerDay?: number | null;
}
export interface DecisionConstraints {
  /** سعة تشغيلات يومية — إعداد صريح بس، غيابها = غير مقيدة ومُعلنة */
  factoryBatchesPerDay?: number | null;
  /** حد سيولة الخطة بالقرش — إعداد صريح بس، غيابه = غير مقيد ومُعلن */
  planCashLimitPiasters?: number | null;
}

export interface DecisionInput {
  items: DecisionItemInput[];
  ingredients: DecisionIngredientInput[];
  weights: DecisionWeights;
  constraints?: DecisionConstraints;
  resources?: DecisionResourceInput[];
}

export type CutReasonKind = "ingredient" | "capacity" | "cash" | "negative-value" | "resource";
export interface CutReason {
  kind: CutReasonKind;
  ingredientId?: string; ingredientName?: string;
  resourceId?: string; resourceName?: string;
}

export interface DecisionItemResult {
  id: string; name: string; sellBy: string;
  desiredBatches: number; committedBatches: number; allocatedBatches: number;
  cutReason: CutReason | null;
  expectedRevenuePiasters: number; expectedProfitPiasters: number;
  expectedShortageQtyMilli: number; expectedLeftoverQtyMilli: number;
  cashOutPiasters: number;
}

export interface DecisionIngredientResult {
  id: string; name: string; baseUnit: string;
  stockQtyMilli: number; usedQtyMilli: number; remainingQtyMilli: number;
  utilizationPct: number;
  /** نقص الشراء اللازم للوصول للمرغوب كله (مش للمخصص بس) */
  purchaseShortfallQtyMilli: number; purchaseShortfallCostPiasters: number;
  /** نقص المخصص فعليًا — ده اللي الشراء بيطلبه، مش المرغوب */
  allocatedShortfallQtyMilli: number; allocatedShortfallCostPiasters: number;
}

export interface BindingConstraint {
  kind: "ingredient" | "capacity" | "cash" | "resource";
  ingredientId?: string; ingredientName?: string;
  resourceId?: string; resourceName?: string;
  used: number; limit: number;
}

export interface DecisionConflict {
  kind: "ingredient" | "capacity" | "cash" | "resource";
  ingredientId?: string; ingredientName?: string;
  resourceId?: string; resourceName?: string;
  needed: number; available: number;
}

export interface DecisionResult {
  items: DecisionItemResult[];
  ingredients: DecisionIngredientResult[];
  totals: {
    allocatedBatches: number; desiredBatches: number; committedBatches: number;
    expectedRevenuePiasters: number; expectedProfitPiasters: number;
    cashOutPiasters: number;
  };
  resources: { id: string; name: string; kind: string; unitLabel: string;
    usedMilli: number; capacityMilliPerDay: number | null;
    unconstrained: boolean; utilizationPct: number | null }[];
  bindingConstraints: BindingConstraint[];
  /** تعارض ملتزم مستحيل — بيبان، ما يتقصش بصمت */
  conflicts: DecisionConflict[];
  capacitySet: boolean; cashLimitSet: boolean;
  weights: DecisionWeights;
}

/** سيناريوهات أوزان جاهزة — بتتحسب كلها، والتاب بيبدّل بين نتائج حقيقية. */
export const DECISION_SCENARIOS: { id: string; weights: DecisionWeights }[] = [
  { id: "balanced", weights: { margin: 1, service: 0.3, waste: 0.5, cash: 0.1 } },
  { id: "margin", weights: { margin: 2, service: 0.05, waste: 0.8, cash: 0.05 } },
  { id: "service-cash", weights: { margin: 0.6, service: 1.2, waste: 0.2, cash: 0.6 } },
];

/* E[(D−Q)+] وE[(Q−D)+] لطلب طبيعي، وحتمي بالتوقع من غير σ. */
function shortage(mu: number, sigma: number | null, q: number): number {
  if (sigma === null || sigma <= 0) return Math.max(0, mu - q);
  const z = (q - mu) / sigma;
  return Math.max(0, sigma * normPdf(z) - (q - mu) * (1 - normCdf(z)));
}
function leftover(mu: number, sigma: number | null, q: number): number {
  if (q <= 0) return 0;
  if (sigma === null || sigma <= 0) return Math.max(0, q - Math.max(0, mu));
  const z = (q - mu) / sigma;
  const negPart = sigma * normPdf(mu / sigma) - mu * normCdf(-mu / sigma);
  return clamp((q - mu) * normCdf(z) + sigma * normPdf(z) - negPart, 0, q);
}

interface Marginal {
  /** مبيعات متوقعة إضافية E[min(D,Q)] بعد − قبل */ salesQtyMilli: number;
  revenuePiasters: number; profitPiasters: number;
  leftoverQtyMilli: number; cashPiasters: number;
  /** القيمة الموزونة بالقرش — أساس التوزيع والقصّ */
  score: number;
}

export function decideTomorrow(input: DecisionInput): DecisionResult {
  const w: DecisionWeights = {
    margin: clean(input.weights?.margin ?? 0), service: clean(input.weights?.service ?? 0),
    waste: clean(input.weights?.waste ?? 0), cash: clean(input.weights?.cash ?? 0),
  };
  const capRaw = input.constraints?.factoryBatchesPerDay;
  const cashRaw = input.constraints?.planCashLimitPiasters;
  const capacity = capRaw != null && Number.isFinite(capRaw) && capRaw > 0
    ? Math.floor(capRaw) : null;
  const cashLimit = cashRaw != null && Number.isFinite(cashRaw) && cashRaw > 0
    ? Math.floor(cashRaw) : null;

  const ingById = new Map<string, DecisionIngredientInput>();
  for (const g of input.ingredients ?? []) if (g.id && !ingById.has(g.id)) ingById.set(g.id, g);
  const stockOf = (id: string) => clean(ingById.get(id)?.stockQtyMilli ?? 0);

  interface Item {
    src: DecisionItemInput; desired: number; committed: number; target: number;
    netYield: number; mu: number; sigma: number | null; stock: number;
    price: number; unitCost: number; batchCash: number;
    usage: { ingredientId: string; qty: number }[];
    resUsage: { resourceId: string; qty: number }[];
    marginals: Marginal[]; allocated: number;
  }
  const items: Item[] = (input.items ?? []).map((src) => {
    const desired = Math.floor(clean(src.desiredBatches));
    const committed = Math.floor(clean(src.committedBatches ?? 0));
    const target = Math.max(desired, committed);
    const netYield = clean(src.netYieldQtyMilli);
    const mu = clean(src.forecastQtyMilli);
    const sigma = src.sigmaQtyMilli != null && Number.isFinite(src.sigmaQtyMilli)
      && src.sigmaQtyMilli > 0 ? src.sigmaQtyMilli : null;
    const stock = clean(src.stockQtyMilli);
    const price = clean(src.pricePiasters);
    const unitCost = clean(src.unitCostPiasters);
    const batchCash = src.batchCashPiasters != null && Number.isFinite(src.batchCashPiasters)
      ? clean(src.batchCashPiasters) : unitCost * netYield / 1000;
    const usageMap = new Map<string, number>();
    for (const l of src.ingredients ?? []) {
      const q = clean(l.qtyMilliPerBatch);
      if (l.ingredientId && q > 0)
        usageMap.set(l.ingredientId, (usageMap.get(l.ingredientId) ?? 0) + q);
    }
    const usage = [...usageMap.entries()]
      .map(([ingredientId, qty]) => ({ ingredientId, qty }))
      .sort((a, b) => a.ingredientId.localeCompare(b.ingredientId));
    const resMap = new Map<string, number>();
    for (const l of src.resourceUses ?? []) {
      const q = clean(l.qtyMilliPerBatch);
      if (l.resourceId && q > 0)
        resMap.set(l.resourceId, (resMap.get(l.resourceId) ?? 0) + q);
    }
    const resUsage = [...resMap.entries()]
      .map(([resourceId, qty]) => ({ resourceId, qty }))
      .sort((a, b) => a.resourceId.localeCompare(b.resourceId));
    // قيمة حدّية لكل تشغيلة k=١..target: الفرق بين Q قبل وبعد.
    const marginals: Marginal[] = [];
    for (let k = 1; k <= target; k++) {
      const before = stock + (k - 1) * netYield, after = stock + k * netYield;
      const salesQty = Math.max(0, shortage(mu, sigma, before) - shortage(mu, sigma, after));
      const revenue = salesQty / 1000 * price;
      const leftQty = Math.max(0, leftover(mu, sigma, after) - leftover(mu, sigma, before));
      // الفائض مخزون صالح للبيع مش صفر: بيتحسب بقيمته بالتكلفة، ووزن
      // الهالك هو اللي بيخصم مخاطرة إنه يموت قبل ما يتباع. من غير
      // الاعتماد ده تشغيلة حد أدنى تبان خسارة كارثية وهي بناء مخزون.
      const profit = revenue - batchCash + leftQty / 1000 * unitCost;
      const score = w.margin * profit
        + w.service * revenue
        - w.waste * (leftQty / 1000 * unitCost)
        - w.cash * batchCash;
      marginals.push({ salesQtyMilli: salesQty, revenuePiasters: revenue,
        profitPiasters: profit, leftoverQtyMilli: leftQty,
        cashPiasters: batchCash, score });
    }
    return { src, desired, committed, target, netYield, mu, sigma, stock,
      price, unitCost, batchCash, usage, resUsage, marginals, allocated: 0 };
  });

  /* الموارد المتبقية — الملتزم بيتخصص الأول دايمًا ولو عدّى الحد
     بيبان تعارض والمتبقي يبقى سالب فيقفل الاختياري على المورد ده. */
  const ingRemaining = new Map<string, number>();
  for (const id of ingById.keys()) ingRemaining.set(id, stockOf(id));
  for (const it of items) for (const u of it.usage)
    if (!ingRemaining.has(u.ingredientId)) ingRemaining.set(u.ingredientId, 0);
  let capRemaining = capacity; // null = غير مقيد
  let cashRemaining = cashLimit;
  const resById = new Map<string, DecisionResourceInput>();
  for (const r of input.resources ?? []) if (r.id && !resById.has(r.id)) resById.set(r.id, r);
  const resCapOf = (id: string): number | null => {
    const c = resById.get(id)?.capacityMilliPerDay;
    return c != null && Number.isFinite(c) && c > 0 ? c : null; // غياب = غير مقيد معلن
  };
  const resRemaining = new Map<string, number>();
  for (const id of resById.keys()) {
    const c = resCapOf(id);
    if (c !== null) resRemaining.set(id, c);
  }
  const conflicts: DecisionConflict[] = [];

  const consume = (it: Item, batches: number, sign: 1 | -1) => {
    for (const u of it.resUsage)
      if (resRemaining.has(u.resourceId))
        resRemaining.set(u.resourceId,
          (resRemaining.get(u.resourceId) ?? 0) - sign * batches * u.qty);
    for (const u of it.usage)
      ingRemaining.set(u.ingredientId,
        (ingRemaining.get(u.ingredientId) ?? 0) - sign * batches * u.qty);
    if (capRemaining !== null) capRemaining -= sign * batches;
    if (cashRemaining !== null) cashRemaining -= sign * batches * it.batchCash;
  };

  for (const it of items) {
    if (it.committed <= 0) continue;
    it.allocated = it.committed;
    consume(it, it.committed, 1);
  }
  for (const [id, rem] of [...ingRemaining.entries()].sort((a, b) => a[0].localeCompare(b[0])))
    if (rem < -EPS) conflicts.push({ kind: "ingredient", ingredientId: id,
      ingredientName: ingById.get(id)?.name ?? id,
      needed: Math.round(stockOf(id) - rem), available: Math.round(stockOf(id)) });
  if (capacity !== null && capRemaining !== null && capRemaining < 0)
    conflicts.push({ kind: "capacity",
      needed: capacity - capRemaining, available: capacity });
  for (const [id, rem] of [...resRemaining.entries()].sort((a, b) => a[0].localeCompare(b[0])))
    if (rem < -EPS) conflicts.push({ kind: "resource", resourceId: id,
      resourceName: resById.get(id)?.name ?? id,
      needed: Math.round((resCapOf(id) ?? 0) - rem), available: Math.round(resCapOf(id) ?? 0) });
  if (cashLimit !== null && cashRemaining !== null && cashRemaining < -EPS)
    conflicts.push({ kind: "cash",
      needed: Math.round(cashLimit - cashRemaining), available: cashLimit });

  const feasible = (it: Item): boolean =>
    it.allocated < it.target
    && it.usage.every((u) => (ingRemaining.get(u.ingredientId) ?? 0) + EPS >= u.qty)
    && it.resUsage.every((u) => !resRemaining.has(u.resourceId)
      || (resRemaining.get(u.resourceId) ?? 0) + EPS >= u.qty)
    && (capRemaining === null || capRemaining >= 1)
    && (cashRemaining === null || cashRemaining + EPS >= it.batchCash);

  /* ندرة الموارد: حصة التشغيلة من المتبقي من كل مورد مقيد — خامة قربت
     تخلص ترفع المقام فتروح للي قيمته لكل وحدة نادرة أعلى. */
  const scarcity = (it: Item): number => {
    let s = 0;
    for (const u of it.usage) {
      const rem = ingRemaining.get(u.ingredientId) ?? 0;
      s += rem > 0 ? u.qty / rem : 1;
    }
    for (const u of it.resUsage) {
      if (!resRemaining.has(u.resourceId)) continue;
      const rem = resRemaining.get(u.resourceId) ?? 0;
      s += rem > 0 ? u.qty / rem : 1;
    }
    if (capRemaining !== null) s += capRemaining > 0 ? 1 / capRemaining : 1;
    if (cashRemaining !== null && it.batchCash > 0)
      s += cashRemaining > 0 ? it.batchCash / cashRemaining : 1;
    return 1 + 4 * s;
  };

  /* توزيع جشع: أعلى قيمة موزونة لكل ندرة، وقيمة سالبة ما تتخصصش. */
  for (;;) {
    let best: Item | null = null, bestRatio = 0, bestScore = 0;
    for (const it of items) {
      if (!feasible(it)) continue;
      const m = it.marginals[it.allocated];
      if (!m || m.score <= EPS) continue;
      const ratio = m.score / scarcity(it);
      if (ratio > bestRatio + EPS
        || (Math.abs(ratio - bestRatio) <= EPS && best !== null
          && (m.score > bestScore + EPS
            || (Math.abs(m.score - bestScore) <= EPS
              && it.src.id.localeCompare(best.src.id) < 0)))) {
        best = it; bestRatio = ratio; bestScore = m.score;
      }
    }
    if (!best) break;
    best.allocated++;
    consume(best, 1, 1);
  }

  /* تحسين محلي بتبديلات: شيل تشغيلة اختيارية من صنف وحط مكانها واحدة
     (أو اتنين) من صنف تاني لو مجموع القيمة الموزونة يزيد والقيود تفضل
     سليمة. الملتزم ما بيتحركش. near-optimal — مش ادعاء optimal مطلق. */
  const optionalScore = () => items.reduce((a, it) => a
    + it.marginals.slice(it.committed, it.allocated)
      .reduce((x, m) => x + m.score, 0), 0);
  for (let iter = 0; iter < 200; iter++) {
    const base = optionalScore();
    let bestMove: { remove: Item; adds: Item[]; gain: number } | null = null;
    for (const from of items) {
      if (from.allocated <= from.committed) continue;
      // جرّب الشيل مؤقتًا عشان الإضافة تتحقق على الموارد المحررة
      from.allocated--; consume(from, 1, -1);
      const tryAdds = (adds: Item[]) => {
        const applied: Item[] = [];
        for (const a of adds) {
          if (!feasible(a) || (a.marginals[a.allocated]?.score ?? 0) <= EPS) {
            for (const x of applied) { x.allocated--; consume(x, 1, -1); }
            return;
          }
          a.allocated++; consume(a, 1, 1); applied.push(a);
        }
        const gain = optionalScore() - base;
        if (gain > EPS && (!bestMove || gain > bestMove.gain + EPS))
          bestMove = { remove: from, adds: [...adds], gain };
        for (const x of applied) { x.allocated--; consume(x, 1, -1); }
      };
      for (const to of items) {
        if (to === from || to.allocated >= to.target) continue;
        tryAdds([to]);
        if (to.allocated + 2 <= to.target) tryAdds([to, to]);
      }
      // شيل من غير إضافة لو آخر تشغيلة قيمتها سالبة بعد التبديلات
      const gainOnly = optionalScore() - base;
      if (gainOnly > EPS && (!bestMove || gainOnly > bestMove.gain + EPS))
        bestMove = { remove: from, adds: [], gain: gainOnly };
      from.allocated++; consume(from, 1, 1);
    }
    if (!bestMove) break;
    const move: { remove: Item; adds: Item[] } = bestMove;
    move.remove.allocated--; consume(move.remove, 1, -1);
    for (const a of move.adds) { a.allocated++; consume(a, 1, 1); }
  }

  /* سبب القص لكل صنف ناقص عن هدفه — بالاسم، مش صمت. */
  const cutReasonOf = (it: Item): CutReason | null => {
    if (it.allocated >= it.target) return null;
    const next = it.marginals[it.allocated];
    if (next && next.score <= EPS) return { kind: "negative-value" };
    let worst: { id: string; ratio: number } | null = null;
    for (const u of it.usage) {
      const rem = ingRemaining.get(u.ingredientId) ?? 0;
      if (rem + EPS < u.qty) {
        const ratio = u.qty > 0 ? (u.qty - rem) / u.qty : 0;
        if (!worst || ratio > worst.ratio) worst = { id: u.ingredientId, ratio };
      }
    }
    if (worst) return { kind: "ingredient", ingredientId: worst.id,
      ingredientName: ingById.get(worst.id)?.name ?? worst.id };
    for (const u of it.resUsage) {
      if (!resRemaining.has(u.resourceId)) continue;
      if ((resRemaining.get(u.resourceId) ?? 0) + EPS < u.qty)
        return { kind: "resource", resourceId: u.resourceId,
          resourceName: resById.get(u.resourceId)?.name ?? u.resourceId };
    }
    if (capRemaining !== null && capRemaining < 1) return { kind: "capacity" };
    if (cashRemaining !== null && cashRemaining + EPS < it.batchCash)
      return { kind: "cash" };
    return { kind: "negative-value" };
  };

  const itemResults: DecisionItemResult[] = items.map((it) => {
    const q = it.stock + it.allocated * it.netYield;
    const revenue = Math.max(0, it.mu - shortage(it.mu, it.sigma, q)) / 1000 * it.price
      - Math.max(0, it.mu - shortage(it.mu, it.sigma, it.stock)) / 1000 * it.price;
    const cashOut = it.allocated * it.batchCash;
    const leftoverValue = Math.max(0,
      leftover(it.mu, it.sigma, q) - leftover(it.mu, it.sigma, it.stock))
      / 1000 * it.unitCost;
    return {
      id: it.src.id, name: it.src.name, sellBy: it.src.sellBy ?? "",
      desiredBatches: it.desired, committedBatches: it.committed,
      allocatedBatches: it.allocated, cutReason: cutReasonOf(it),
      expectedRevenuePiasters: Math.round(revenue),
      expectedProfitPiasters: Math.round(revenue - cashOut + leftoverValue),
      expectedShortageQtyMilli: Math.round(shortage(it.mu, it.sigma, q)),
      expectedLeftoverQtyMilli: Math.round(leftover(it.mu, it.sigma, q)),
      cashOutPiasters: Math.round(cashOut),
    };
  });

  const ingredientResults: DecisionIngredientResult[] = [...ingById.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((g) => {
      const stock = clean(g.stockQtyMilli);
      const used = items.reduce((a, it) => a + it.allocated
        * (it.usage.find((u) => u.ingredientId === g.id)?.qty ?? 0), 0);
      const neededForDesired = items.reduce((a, it) => a + it.target
        * (it.usage.find((u) => u.ingredientId === g.id)?.qty ?? 0), 0);
      const shortfall = Math.max(0, neededForDesired - stock);
      const allocShortfall = Math.max(0, used - stock);
      return {
        id: g.id, name: g.name, baseUnit: g.baseUnit,
        stockQtyMilli: Math.round(stock), usedQtyMilli: Math.round(used),
        remainingQtyMilli: Math.round(stock - used),
        utilizationPct: stock > 0 ? Math.round((used / stock) * 1000) / 10 : (used > 0 ? 100 : 0),
        purchaseShortfallQtyMilli: Math.round(shortfall),
        purchaseShortfallCostPiasters: Math.round(shortfall / 1000 * clean(g.costPiastersPerUnit)),
        allocatedShortfallQtyMilli: Math.round(allocShortfall),
        allocatedShortfallCostPiasters: Math.round(allocShortfall / 1000 * clean(g.costPiastersPerUnit)),
      };
    })
    .filter((g) => g.usedQtyMilli > 0 || g.purchaseShortfallQtyMilli > 0);

  /* القيود الملزمة بالاسم: مورد قصّ فعلًا صنفًا كان عايز يكمل. */
  const binding: BindingConstraint[] = [];
  const cutKinds = new Set(itemResults.map((r) => r.cutReason?.kind).filter(Boolean));
  for (const g of ingredientResults)
    if (itemResults.some((r) => r.cutReason?.kind === "ingredient"
        && r.cutReason.ingredientId === g.id))
      binding.push({ kind: "ingredient", ingredientId: g.id, ingredientName: g.name,
        used: g.usedQtyMilli, limit: g.stockQtyMilli });
  const totalAllocated = items.reduce((a, it) => a + it.allocated, 0);
  const totalCash = items.reduce((a, it) => a + it.allocated * it.batchCash, 0);
  if (capacity !== null && cutKinds.has("capacity"))
    binding.push({ kind: "capacity", used: totalAllocated, limit: capacity });
  if (cashLimit !== null && cutKinds.has("cash"))
    binding.push({ kind: "cash", used: Math.round(totalCash), limit: cashLimit });
  const resourceResults = [...resById.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((r) => {
      const used = items.reduce((a, it) => a + it.allocated
        * (it.resUsage.find((u) => u.resourceId === r.id)?.qty ?? 0), 0);
      const cap = resCapOf(r.id);
      return { id: r.id, name: r.name, kind: r.kind ?? "OTHER",
        unitLabel: r.unitLabel ?? "وحدة", usedMilli: Math.round(used),
        capacityMilliPerDay: cap, unconstrained: cap === null,
        utilizationPct: cap ? Math.round((used / cap) * 1000) / 10 : null };
    });
  for (const r of resourceResults)
    if (r.capacityMilliPerDay !== null && itemResults.some((x) =>
      x.cutReason?.kind === "resource" && x.cutReason.resourceId === r.id))
      binding.push({ kind: "resource", resourceId: r.id, resourceName: r.name,
        used: r.usedMilli, limit: r.capacityMilliPerDay });

  return {
    items: itemResults,
    ingredients: ingredientResults,
    resources: resourceResults,
    totals: {
      allocatedBatches: totalAllocated,
      desiredBatches: items.reduce((a, it) => a + it.desired, 0),
      committedBatches: items.reduce((a, it) => a + it.committed, 0),
      expectedRevenuePiasters: itemResults.reduce((a, r) => a + r.expectedRevenuePiasters, 0),
      expectedProfitPiasters: itemResults.reduce((a, r) => a + r.expectedProfitPiasters, 0),
      cashOutPiasters: Math.round(totalCash),
    },
    bindingConstraints: binding,
    conflicts,
    capacitySet: capacity !== null,
    cashLimitSet: cashLimit !== null,
    weights: w,
  };
}

/** السيناريوهات التلاتة كلها من نفس المدخلات — التاب ما بيخترعش نتيجة. */
export function decideScenarios(
  input: Omit<DecisionInput, "weights">,
  ownerWeights?: DecisionWeights | null,
): { id: string; result: DecisionResult }[] {
  const out = DECISION_SCENARIOS.map((s) => ({
    id: s.id,
    result: decideTomorrow({ ...input, weights: s.weights }),
  }));
  // سيناريو رابع بأوزان المالك (ops.weight.*) — بيظهر بس لو مضبوطة،
  // غيابها معلن في الواجهة مش سيناريو مخترع
  if (ownerWeights && [ownerWeights.margin, ownerWeights.service,
      ownerWeights.waste, ownerWeights.cash].every((v) => Number.isFinite(v) && v >= 0)
      && ownerWeights.margin + ownerWeights.service + ownerWeights.waste + ownerWeights.cash > 0)
    out.push({ id: "owner",
      result: decideTomorrow({ ...input, weights: ownerWeights }) });
  return out;
}

/** سقف تشغيلات موحد لأي دفعة تنفيذ — مهمة أكبر تتقسم دفعات. */
export const MAX_BATCHES_PER_RUN = 50;
export function splitBatchChunks(total: number, cap = MAX_BATCHES_PER_RUN): number[] {
  const t = Math.floor(clean(total));
  const c = Math.max(1, Math.floor(cap) || MAX_BATCHES_PER_RUN);
  const out: number[] = [];
  for (let left = t; left > 0; left -= c) out.push(Math.min(c, left));
  return out;
}

/* Backtest ندم: خطة معتمدة مغلقة — ربح فعلي مقابل أوراكل مقيد
   (أحسن تشغيلات ٠..مرغوب على طلب فعلي معروف) ومرغوب وصفر.
   حد أدنى معلن للعينة وبلا نفاد مرقّب في يوم القياس (طلب فعلي
   مقصوص بالنفاد كان هيقلل الندم كذبًا). */
export interface BacktestLineInput {
  productId: string; allocatedBatches: number; desiredBatches: number;
  netYieldQtyMilli: number; stockBeforeQtyMilli: number;
  actualDemandQtyMilli: number; pricePiasters: number;
  unitCostPiasters: number; batchCashPiasters: number;
  actualProfitPiasters?: number | null; censored?: boolean;
  salvageBps?: number;
}
export function backtestRegret(lines: BacktestLineInput[],
  opts: { minLines?: number } = {}) {
  const minLines = opts.minLines ?? 5;
  const usable = lines.filter((l) => !l.censored
    && l.netYieldQtyMilli > 0 && l.pricePiasters > 0);
  const profitOf = (l: BacktestLineInput, b: number) => {
    const avail = l.stockBeforeQtyMilli + b * l.netYieldQtyMilli;
    const sold = Math.min(l.actualDemandQtyMilli, avail)
      - Math.min(l.actualDemandQtyMilli, l.stockBeforeQtyMilli);
    const leftover = Math.max(0, avail - l.actualDemandQtyMilli)
      - Math.max(0, l.stockBeforeQtyMilli - l.actualDemandQtyMilli);
    const salvage = leftover / 1000 * l.unitCostPiasters
      * clamp((l.salvageBps ?? 10000) / 10000, 0, 1);
    return Math.round(sold / 1000 * l.pricePiasters
      - b * l.batchCashPiasters + salvage);
  };
  const rows = usable.map((l) => {
    let oracleBatches = 0, oracleProfit = profitOf(l, 0);
    for (let b = 1; b <= Math.max(0, Math.floor(l.desiredBatches)); b++) {
      const pr = profitOf(l, b);
      if (pr > oracleProfit) { oracleProfit = pr; oracleBatches = b; }
    }
    const actualProfit = l.actualProfitPiasters != null
      ? Math.round(l.actualProfitPiasters) : profitOf(l, l.allocatedBatches);
    return { productId: l.productId, allocatedBatches: l.allocatedBatches,
      desiredBatches: l.desiredBatches, oracleBatches,
      actualProfitPiasters: actualProfit, oracleProfitPiasters: oracleProfit,
      desiredProfitPiasters: profitOf(l, l.desiredBatches),
      zeroProfitPiasters: profitOf(l, 0),
      regretPiasters: Math.max(0, oracleProfit - actualProfit) };
  });
  const sum = (k: keyof typeof rows[number]) =>
    rows.reduce((a, r) => a + (r[k] as number), 0);
  return { lines: rows, sampleLines: rows.length, minLines,
    enough: rows.length >= minLines,
    censoredExcluded: lines.length - usable.length,
    actualProfitPiasters: sum("actualProfitPiasters"),
    oracleProfitPiasters: sum("oracleProfitPiasters"),
    desiredProfitPiasters: sum("desiredProfitPiasters"),
    zeroProfitPiasters: sum("zeroProfitPiasters"),
    regretPiasters: sum("regretPiasters") };
}

/** تقرير تعلّم التجاوزات — عدّ ومتوسط انحراف بس، لا تعديل تلقائي. */
export function summarizeOverrides(rows: { field: string; stage: string;
  fromValue?: string | null; toValue?: string | null }[]) {
  const byField: Record<string, number> = {};
  const byStage: Record<string, number> = {};
  let deltaSum = 0, deltaN = 0;
  for (const r of rows) {
    byField[r.field] = (byField[r.field] ?? 0) + 1;
    byStage[r.stage] = (byStage[r.stage] ?? 0) + 1;
    const a = Number(r.fromValue), b = Number(r.toValue);
    if (Number.isFinite(a) && Number.isFinite(b)) { deltaSum += b - a; deltaN++; }
  }
  return { total: rows.length, byField, byStage,
    avgDelta: deltaN ? Math.round((deltaSum / deltaN) * 100) / 100 : null,
    autoApplied: false as const };
}

/** حالة خطة معتمدة من سطورها: SKIPPED (مخصص صفر) بره شرط التنفيذ —
 *  خطة كلها SKIPPED ما اتنفذتش، وسطر متخطى ما يمنعش EXECUTED. */
export function planExecutionStatus(
  lines: { status: string }[],
): "EXECUTED" | "APPROVED" {
  const active = lines.filter((l) => l.status !== "SKIPPED");
  return active.length && active.every((l) => l.status === "DONE")
    ? "EXECUTED" : "APPROVED";
}
