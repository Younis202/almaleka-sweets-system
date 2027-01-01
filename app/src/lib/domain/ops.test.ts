import { describe, expect, it } from "vitest";
import {
  backtestMape, classifyDemand, coverDays, expiryRisk, forecastHorizon, forecastTomorrow,
  batchExpiryRisk, learnedWasteBps, learnedWasteDetail, newsvendorPlan, normCdf, normInv, productionPlan,
  reorderPlan, safetyStock, stockoutRisk, suggestedBatches, transferVsProduce, usablePlanStockQtyMilli,
} from "./ops";

const wd = (n: number, start = 1) => Array.from({ length: n }, (_, i) => (start + i) % 7);

describe("بحوث العمليات — توقّع من بيانات، وبوابة صدق", () => {
  it("مفيش توقّع من بيانات قليلة", () => {
    expect(forecastTomorrow([100, 200, 300], wd(3), 4)).toBeNull();
    expect(forecastTomorrow([0, 0, 0, 0, 0, 0, 500], wd(7), 1)).toBeNull();
    expect(forecastTomorrow(Array(28).fill(0), wd(28), 1)).toBeNull();
  });
  it("التوقّع بيتحرك لما البيانات تتحرك (بيتعلم)", () => {
    const flat = forecastTomorrow(Array(28).fill(1000), wd(28), 1)!;
    const grown = forecastTomorrow([...Array(21).fill(1000), ...Array(7).fill(2000)], wd(28), 1)!;
    const shrunk = forecastTomorrow([...Array(14).fill(2000), ...Array(14).fill(500)], wd(28), 1)!;
    expect(flat.qty).toBe(1000);
    expect(grown.qty).toBeGreaterThan(1500);
    expect(shrunk.qty).toBeLessThan(900);
    expect(grown.trendPct).toBeGreaterThan(0);
  });
  it("يوم الأسبوع بيفرق: الجمعة أعلى من الثلاثاء لو البيانات كده", () => {
    // ٢٨ يوم: الجمعة (5) ضعف الباقي
    const series = wd(28, 0).map((d) => (d === 5 ? 2000 : 1000));
    const fri = forecastTomorrow(series, wd(28, 0), 5)!;
    const tue = forecastTomorrow(series, wd(28, 0), 2)!;
    expect(fri.qty).toBeGreaterThan(tue.qty * 1.3);
  });
  it("backtest بيقيس الخطأ الحقيقي", () => {
    const stable = backtestMape(Array(28).fill(1000), wd(28))!;
    expect(stable.mapePct).toBeLessThan(1);
    const wild = backtestMape(wd(28).map((_, i) => (i % 2 ? 3000 : 500)), wd(28))!;
    expect(wild.mapePct).toBeGreaterThan(stable.mapePct);
    expect(backtestMape([1, 2, 3], wd(3))).toBeNull();
  });
  it("هالك متعلَّم من تشغيلات فعلية بس، وبحد أدنى ٣", () => {
    expect(learnedWasteBps([{ expectedQtyMilli: 1000, wasteQtyMilli: 100 }])).toBeNull();
    const runs = Array(5).fill({ expectedQtyMilli: 10000, wasteQtyMilli: 500 });
    expect(learnedWasteBps(runs)).toBe(500);
  });
  it("تشغيلات مقترحة: مخزون كافي = صفر، وهالك أعلى = تشغيلات أكتر", () => {
    expect(suggestedBatches({ forecastQtyMilli: 10000, stockQtyMilli: 12000, inTransitQtyMilli: 0, yieldQtyMilli: 4200, wasteBps: 300 }).batches).toBe(0);
    const low = suggestedBatches({ forecastQtyMilli: 20000, stockQtyMilli: 0, inTransitQtyMilli: 0, yieldQtyMilli: 4200, wasteBps: 200 });
    const high = suggestedBatches({ forecastQtyMilli: 20000, stockQtyMilli: 0, inTransitQtyMilli: 0, yieldQtyMilli: 4200, wasteBps: 3000 });
    expect(high.batches).toBeGreaterThan(low.batches);
    const transit = suggestedBatches({ forecastQtyMilli: 20000, stockQtyMilli: 0, inTransitQtyMilli: 20000, yieldQtyMilli: 4200, wasteBps: 200 });
    expect(transit.batches).toBe(0);
  });
  it("إعادة طلب: استهلاك صفر = لا توصية، وتغطية قليلة = كمية حقيقية", () => {
    expect(reorderPlan({ stockQtyMilli: 1000, usedQtyMilli28d: 0, minStockQtyMilli: 0 })).toBeNull();
    const p = reorderPlan({ stockQtyMilli: 7000, usedQtyMilli28d: 28000, minStockQtyMilli: 0 })!;
    expect(p.dailyUseQtyMilli).toBe(1000);
    expect(p.coverDays).toBe(7);
    expect(p.reorderQtyMilli).toBe(7000); // ترجع لـ١٤ يوم
  });
  it("أيام التغطية", () => {
    expect(coverDays(30000, 10000)).toBe(3);
    expect(coverDays(30000, 0)).toBeNull();
  });
});

describe("تصنيف طلب وSBA للمتقطع", () => {
  it("منتظم مقابل متقطع مقابل متكتل (Syntetos–Boylan)", () => {
    expect(classifyDemand(Array(28).fill(1000))!.category).toBe("smooth");
    const intermittent = Array.from({ length: 28 }, (_, i) => (i % 4 === 3 ? 4000 : 0));
    const p = classifyDemand(intermittent)!;
    expect(p.category).toBe("intermittent");
    expect(p.adi).toBeGreaterThan(1.32);
    const lumpy = Array.from({ length: 28 }, (_, i) => (i % 4 === 3 ? (i % 8 === 3 ? 12000 : 500) : 0));
    expect(classifyDemand(lumpy)!.category).toBe("lumpy");
    expect(classifyDemand([1, 2, 3])).toBeNull();
  });
  it("SBA: بيع كل ٤ أيام بحجم ٤٠٠٠ = توقّع يومي قريب من ١٠٠٠، مش ٤٠٠٠ ولا صفر", () => {
    const s = Array.from({ length: 28 }, (_, i) => (i % 4 === 3 ? 4000 : 0));
    const f = forecastTomorrow(s, wd(28), 1)!;
    expect(f.method).toBe("sba");
    expect(f.qty).toBeGreaterThan(700);
    expect(f.qty).toBeLessThan(1300);
  });
  it("SBA بيتعلم: الحجم كبر = التوقّع كبر", () => {
    const small = Array.from({ length: 28 }, (_, i) => (i % 4 === 3 ? 2000 : 0));
    const big = Array.from({ length: 28 }, (_, i) => (i % 4 === 3 ? 6000 : 0));
    expect(forecastTomorrow(big, wd(28), 1)!.qty)
      .toBeGreaterThan(forecastTomorrow(small, wd(28), 1)!.qty * 2);
  });
});

describe("متانة وفترة تنبؤ واتجاه", () => {
  it("يوم شاذ واحد (١٠ أضعاف) ما يبوّظش التوقّع — Huber", () => {
    const s = [...Array(27).fill(1000), 10000];
    const f = forecastTomorrow(s, wd(28), 1)!;
    expect(f.qty).toBeLessThan(1600); // EWMA خام كان هيطلع ~٣٧٠٠
    expect(f.qty).toBeGreaterThan(900);
  });
  it("فترة ٨٠٪: ثابت = ضيقة، متقلب = واسعة وبتحتوي التوقّع", () => {
    const flat = forecastTomorrow(Array(28).fill(1000), wd(28), 1)!;
    // أرضية عدم يقين: ثابت مش يقين — σ وفترة ما ينكمشوش لنقطة
    expect(flat.sigmaQty).toBeGreaterThan(0);
    expect(flat.loQty!).toBeLessThan(1000);
    expect(flat.hiQty!).toBeGreaterThan(1000);
    const wild = forecastTomorrow(wd(28).map((_, i) => 1000 + ((i * 7919) % 2000)), wd(28), 1)!;
    expect(wild.sigmaQty!).toBeGreaterThan(300);
    expect(wild.loQty!).toBeLessThanOrEqual(wild.qty);
    expect(wild.hiQty!).toBeGreaterThanOrEqual(wild.qty);
    expect(wild.hiQty! - wild.loQty!).toBeGreaterThan(500);
  });
  it("اتجاه صاعد مستمر بيرفع الأفق، وσ بتكبر مع الأيام", () => {
    const s = Array.from({ length: 28 }, (_, i) => 1000 + i * 40);
    const h = forecastHorizon(s, wd(28), [1, 2, 3, 4, 5, 6, 0])!;
    expect(h).toHaveLength(7);
    expect(h[6].qty).toBeGreaterThan(h[0].qty);
    expect(h[6].sigmaQty!).toBeGreaterThanOrEqual(h[0].sigmaQty!);
    expect(forecastHorizon([1, 2], wd(2), [1])).toBeNull();
  });
  it("مدخلات وسخة: سالب/NaN ما تكسرش ولا تعمل رقم وهمي", () => {
    expect(forecastTomorrow(Array(28).fill(-5), wd(28), 1)).toBeNull();
    const f = forecastTomorrow([...Array(27).fill(1000), Number.NaN], wd(28), 1)!;
    expect(Number.isFinite(f.qty)).toBe(true);
  });
});

describe("backtest موسع: WAPE وانحياز وتغطية", () => {
  it("ثابت: WAPE وانحياز قريب صفر، تغطية كاملة", () => {
    const bt = backtestMape(Array(28).fill(1000), wd(28))!;
    expect(bt.wapePct).toBeLessThan(1);
    expect(Math.abs(bt.biasPct)).toBeLessThan(1);
    expect(bt.coverage80Pct).toBe(100);
    expect(bt.days).toBe(7);
  });
  it("نمو مفاجئ آخر أسبوع = انحياز موجب (بنتوقع أقل) وWAPE أعلى", () => {
    const bt = backtestMape([...Array(21).fill(1000), ...Array(7).fill(3000)], wd(28))!;
    expect(bt.biasPct).toBeGreaterThan(5);
    expect(bt.wapePct).toBeGreaterThan(10);
    expect(bt.rmseQty).toBeGreaterThan(0);
  });
});

describe("هالك بايزي: انكماش وحداثة وفترة مصداقية", () => {
  const runs = (n: number, waste: number) =>
    Array.from({ length: n }, () => ({ expectedQtyMilli: 10000, wasteQtyMilli: waste }));
  it("من غير prior نفس التجميع القديم بالضبط", () => {
    expect(learnedWasteBps(runs(5, 500))).toBe(500);
  });
  it("تشغيلات قليلة بتنكمش ناحية الوصفة، وكتيرة بتغلبها", () => {
    const few = learnedWasteBps(runs(3, 1000), { priorBps: 300 })!;   // فعلي ١٠٪
    const many = learnedWasteBps(runs(60, 1000), { priorBps: 300 })!;
    expect(few).toBeLessThan(1000);
    expect(few).toBeGreaterThan(300);
    expect(many).toBeGreaterThan(few);
    expect(many).toBeGreaterThan(950);
  });
  it("بيتعلم مع الوقت: هالك حديث أعلى يرفع المعدل (ترجيح حداثة)", () => {
    const old = runs(6, 200).map((r) => ({ ...r, ageDays: 84 }));
    const recent = runs(6, 200).map((r) => ({ ...r, ageDays: 84 }));
    const before = learnedWasteBps([...old, ...recent])!;
    const after = learnedWasteBps([...old, ...runs(3, 1500).map((r) => ({ ...r, ageDays: 0 }))])!;
    expect(after).toBeGreaterThan(before);
  });
  it("فترة المصداقية بتضيق مع تشغيلات أكتر", () => {
    const few = learnedWasteDetail(runs(3, 500), { priorBps: 300 })!;
    const many = learnedWasteDetail(runs(80, 500), { priorBps: 300 })!;
    expect(few.ciHiBps - few.ciLoBps).toBeGreaterThan(many.ciHiBps - many.ciLoBps);
    expect(few.ciLoBps).toBeLessThanOrEqual(few.bps);
    expect(few.ciHiBps).toBeGreaterThanOrEqual(few.bps);
  });
});

describe("newsvendor وأمان ومخاطر", () => {
  it("هامش عالي + هالك رخيص = هدف فوق المتوسط؛ العكس تحت المتوسط", () => {
    const rich = newsvendorPlan({ forecastQtyMilli: 10000, sigmaQtyMilli: 2000, pricePiasters: 1000, unitCostPiasters: 300 })!;
    const thin = newsvendorPlan({ forecastQtyMilli: 10000, sigmaQtyMilli: 2000, pricePiasters: 350, unitCostPiasters: 300 })!;
    expect(rich.criticalFractile).toBeCloseTo(0.7, 2);
    expect(rich.targetQtyMilli).toBeGreaterThan(10000);
    expect(thin.targetQtyMilli).toBeLessThan(10000);
    expect(rich.basis).toBe("economics");
  });
  it("قيمة متبقية أعلى = هدف أعلى (الهالك أرخص)", () => {
    const a = newsvendorPlan({ forecastQtyMilli: 10000, sigmaQtyMilli: 2000, pricePiasters: 600, unitCostPiasters: 300 })!;
    const b = newsvendorPlan({ forecastQtyMilli: 10000, sigmaQtyMilli: 2000, pricePiasters: 600, unitCostPiasters: 300, salvagePiasters: 200 })!;
    expect(b.targetQtyMilli).toBeGreaterThan(a.targetQtyMilli);
  });
  it("من غير اقتصاديات ولا خدمة صريحة = null، ومستوى خدمة بيشتغل", () => {
    expect(newsvendorPlan({ forecastQtyMilli: 10000, sigmaQtyMilli: 2000 })).toBeNull();
    const sl = newsvendorPlan({ forecastQtyMilli: 10000, sigmaQtyMilli: 2000, serviceLevel: 0.9 })!;
    expect(sl.targetQtyMilli).toBeCloseTo(10000 + 1.2816 * 2000, -2);
    expect(sl.servicePct).toBeCloseTo(90, 0);
    expect(sl.expectedShortageQtyMilli).toBeLessThan(sl.expectedLeftoverQtyMilli);
  });
  it("مخزون أمان بيكبر مع σ والمهلة وتذبذب المهلة ومستوى الخدمة", () => {
    const base = { dailyMeanQtyMilli: 1000, dailySigmaQtyMilli: 300, leadDays: 4, serviceLevel: 0.9 };
    const a = safetyStock(base)!;
    expect(a.leadDemandQtyMilli).toBe(4000);
    expect(a.safetyQtyMilli).toBeCloseTo(1.2816 * 600, -1);
    expect(safetyStock({ ...base, dailySigmaQtyMilli: 600 })!.safetyQtyMilli).toBeGreaterThan(a.safetyQtyMilli);
    expect(safetyStock({ ...base, leadSigmaDays: 1 })!.safetyQtyMilli).toBeGreaterThan(a.safetyQtyMilli);
    expect(safetyStock({ ...base, serviceLevel: 0.99 })!.safetyQtyMilli).toBeGreaterThan(a.safetyQtyMilli);
    expect(safetyStock({ ...base, leadDays: 0 })).toBeNull();
  });
  it("خطر نفاد وانتهاء: أرقام في اتجاهها الصح", () => {
    const low = stockoutRisk({ stockQtyMilli: 5000, forecastQtyMilli: 10000, sigmaQtyMilli: 2000 })!;
    const high = stockoutRisk({ stockQtyMilli: 15000, forecastQtyMilli: 10000, sigmaQtyMilli: 2000 })!;
    expect(low.stockoutPct).toBeGreaterThan(95);
    expect(high.stockoutPct).toBeLessThan(5);
    expect(low.expectedShortageQtyMilli).toBeGreaterThan(4000);
    const exp = expiryRisk({ stockQtyMilli: 40000, forecastDailyQtyMilli: 10000, sigmaDailyQtyMilli: 2000, daysToExpiry: 3 })!;
    expect(exp.atRiskQtyMilli).toBe(10000);
    expect(exp.expectedExpiredQtyMilli).toBeGreaterThan(9000);
    expect(exp.expiryWastePct!).toBeGreaterThan(90);
    const noSigma = expiryRisk({ stockQtyMilli: 40000, forecastDailyQtyMilli: 10000, daysToExpiry: 3 })!;
    expect(noSigma.expiryWastePct).toBeNull(); // صدق: من غير σ مفيش احتمال
    expect(expiryRisk({ stockQtyMilli: 1, forecastDailyQtyMilli: 0, daysToExpiry: 3 })).toBeNull();
  });
  it("normInv/normCdf رايح جاي", () => {
    expect(normInv(0.5)).toBeCloseTo(0, 6);
    expect(normCdf(normInv(0.9))).toBeCloseTo(0.9, 4);
    expect(normCdf(normInv(0.025))).toBeCloseTo(0.025, 4);
  });
});

describe("خطة إنتاج: سقف صلاحية وحد أدنى وهدف خدمي", () => {
  const base = { forecastQtyMilli: 10000, stockQtyMilli: 0, inTransitQtyMilli: 0, yieldQtyMilli: 5000, wasteBps: 0 };
  it("سقف صلاحية عند الكسر الحرج مش المتوسط: الانتهاء ما يتحسبش مرتين", () => {
    // هدف خدمة ٩٥٪ مع σ كبيرة بيطلب ~٢٣ وصلاحية يوم: سقف المتوسط
    // القديم كان بيقصه لتشغيلتين (١٠) رغم إن تكلفة الهالك محسوبة
    // أصلًا في الكسر الحرج — ازدواج بيخلي الخدمة ٥٠٪ مهما كان القرار.
    const p = productionPlan({ ...base, sigmaQtyMilli: 8000, serviceLevel: 0.95, shelfLifeDays: 1 })!;
    expect(p.targetQtyMilli).toBeGreaterThan(20000);
    expect(p.batches).toBe(5);
    expect(p.cappedByShelfLife).toBe(false);
    // من غير أساس خدمي/اقتصادي سقف المتوسط لسه بيمنع إنتاج هيموت
    const noBasis = productionPlan({ ...base, shelfLifeDays: 0.5 })!;
    expect(noBasis.batches).toBe(1); // نص يوم صلاحية = نص طلب اليوم بس
    expect(noBasis.cappedByShelfLife).toBe(true);
    const meanCapped = productionPlan({ ...base, forecastQtyMilli: 6000, minBatches: 3, shelfLifeDays: 1 })!;
    expect(meanCapped.minBatchExceedsShelfCap).toBe(true);
  });
  it("حد أدنى تشغيلة بيرفع، وتعارضه مع سقف الصلاحية بيعلن مش بيختفي", () => {
    const p = productionPlan({ ...base, forecastQtyMilli: 6000, minBatches: 3 })!;
    expect(p.batches).toBe(3);
    expect(p.raisedToMinBatch).toBe(true);
    const conflict = productionPlan({ ...base, forecastQtyMilli: 6000, minBatches: 3, shelfLifeDays: 1 })!;
    expect(conflict.minBatchExceedsShelfCap).toBe(true);
    // مخزون كافي = صفر حتى مع حد أدنى (ما بننتجش عشان الحد الأدنى)
    expect(productionPlan({ ...base, stockQtyMilli: 20000, minBatches: 3 })!.batches).toBe(0);
  });
  it("هدف خدمي عالي بيزود تشغيلات عن المتوسط الخام، مع فائض/نقص متوقعين", () => {
    const raw = productionPlan(base)!;
    const svc = productionPlan({ ...base, sigmaQtyMilli: 4000, serviceLevel: 0.95 })!;
    expect(svc.batches).toBeGreaterThan(raw.batches);
    expect(svc.expectedLeftoverQtyMilli).not.toBeNull();
    expect(svc.expectedShortageQtyMilli!).toBeLessThan(svc.expectedLeftoverQtyMilli!);
    expect(raw.expectedLeftoverQtyMilli).toBeNull(); // من غير σ مفيش ادعاء
  });
  it("عائد صفر = null في productionPlan وصفر آمن في suggestedBatches", () => {
    expect(productionPlan({ ...base, yieldQtyMilli: 0 })).toBeNull();
    expect(suggestedBatches({ ...base, yieldQtyMilli: 0 }).batches).toBe(0);
  });
});

describe("تحويل مقابل إنتاج", () => {
  const branches = [
    { branchId: "a", forecastQtyMilli: 10000, stockQtyMilli: 30000, shelfLifeDays: 2 },
    { branchId: "b", forecastQtyMilli: 10000, stockQtyMilli: 2000 },
    { branchId: "c", forecastQtyMilli: 5000, stockQtyMilli: 5000 },
  ];
  it("فائض فوق الهدف يغطي العجز قبل أي إنتاج، والمانح يحتفظ بهدفه", () => {
    const p = transferVsProduce({ branches, yieldQtyMilli: 5000, wasteBps: 0 });
    expect(p.allocations).toEqual([{ fromBranchId: "a", toBranchId: "b", qtyMilli: 8000, expiryAvoidedQtyMilli: 8000 }]);
    expect(p.residualNeedQtyMilli).toBe(0);
    expect(p.batches).toBe(0);
    expect(p.expiryAvoidedQtyMilli).toBe(8000); // كان هيموت عنده (٣٠ > ١٠×٢)
    expect(p.basis).toBe("transfer-first-perishable");
  });
  it("عجز أكبر من الفائض: الباقي بس يتنتج", () => {
    const p = transferVsProduce({
      branches: [
        { branchId: "a", forecastQtyMilli: 10000, stockQtyMilli: 14000 },
        { branchId: "b", forecastQtyMilli: 20000, stockQtyMilli: 0 },
      ],
      yieldQtyMilli: 5000, wasteBps: 0,
    });
    expect(p.allocations[0].qtyMilli).toBe(4000);
    expect(p.residualNeedQtyMilli).toBe(16000);
    expect(p.batches).toBe(4); // ceil(16000/5000)
  });
  it("تكلفة تحويل أغلى من إنتاج = ما بنحولش، والأساس معلن", () => {
    const p = transferVsProduce({
      branches, yieldQtyMilli: 5000, wasteBps: 0,
      transferCostPiastersPerUnit: 900, productionCostPiastersPerUnit: 300,
    });
    expect(p.allocations).toHaveLength(0);
    expect(p.basis).toBe("cost-compared");
    expect(p.batches).toBeGreaterThan(0);
  });
  it("حد أدنى تحويل بيمنع مشاوير تافهة، ومن غير وصفة batches=null", () => {
    // من غير فائض انتهاء عند المانح وتجاوز الحد أكبر من ربع العجز:
    // الحد الأدنى بيمنع فعلًا
    const p = transferVsProduce({
      branches: branches.map((b) => ({ ...b, shelfLifeDays: undefined })),
      minTransferQtyMilli: 11000 });
    expect(p.allocations).toHaveLength(0);
    expect(p.batches).toBeNull();
    expect(p.residualNeedQtyMilli).toBe(8000);
  });
  it("هدف خدمي للمانح بيقلل فائضه القابل للتحويل", () => {
    const p = transferVsProduce({
      branches: [
        { branchId: "a", forecastQtyMilli: 10000, sigmaQtyMilli: 4000, serviceLevel: 0.95, stockQtyMilli: 14000 },
        { branchId: "b", forecastQtyMilli: 10000, stockQtyMilli: 0 },
      ],
    });
    expect(p.allocations).toHaveLength(0); // هدفه ١٦٫٦ > مخزونه ١٤، مفيش فائض أصلًا
  });
});

describe("إعادة طلب بمهلة وEOQ وسقف انتهاء", () => {
  const series = Array.from({ length: 28 }, (_, i) => 1000 + ((i * 37) % 5) * 100);
  it("من غير مهلة: نفس سلوك التغطية القديم بالضبط", () => {
    const p = reorderPlan({ stockQtyMilli: 7000, usedQtyMilli28d: 28000, minStockQtyMilli: 0 })!;
    expect(p.reorderQtyMilli).toBe(7000);
    expect(p.reorderPointQtyMilli).toBeNull();
  });
  it("فوق نقطة الطلب = استنى (صفر معلن السبب)، وتحت = اطلب لحد S", () => {
    const rich = reorderPlan({ stockQtyMilli: 100000, usedQtyMilli28d: 28000, minStockQtyMilli: 0, dailyUseSeriesQtyMilli: series, leadDays: 3 })!;
    expect(rich.aboveReorderPoint).toBe(true);
    expect(rich.reorderQtyMilli).toBe(0);
    expect(rich.reorderPointQtyMilli!).toBeGreaterThan(3000);
    expect(rich.safetyStockQtyMilli!).toBeGreaterThan(0);
    expect(rich.stockoutBeforeArrivalPct!).toBeLessThan(5);
    const poor = reorderPlan({ stockQtyMilli: 1000, usedQtyMilli28d: 28000, minStockQtyMilli: 0, dailyUseSeriesQtyMilli: series, leadDays: 3 })!;
    expect(poor.aboveReorderPoint).toBe(false);
    expect(poor.reorderQtyMilli).toBeGreaterThan(5000);
    expect(poor.stockoutBeforeArrivalPct!).toBeGreaterThan(80);
  });
  it("اللي في الطريق بيتحسب في المركز — ما بنطلبش مرتين", () => {
    const a = reorderPlan({ stockQtyMilli: 1000, usedQtyMilli28d: 28000, minStockQtyMilli: 0, dailyUseSeriesQtyMilli: series, leadDays: 3 })!;
    const b = reorderPlan({ stockQtyMilli: 1000, usedQtyMilli28d: 28000, minStockQtyMilli: 0, dailyUseSeriesQtyMilli: series, leadDays: 3, onOrderQtyMilli: 100000 })!;
    expect(b.reorderQtyMilli).toBe(0);
    expect(a.reorderQtyMilli).toBeGreaterThan(0);
  });
  it("EOQ بيظهر بس باقتصاديات كاملة، وسقف الصلاحية بيقص، والعبوة بترقّي", () => {
    const p = reorderPlan({
      stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: series, leadDays: 3,
      orderCostPiasters: 50000, unitCostPiasters: 2000, holdingRateBpsPerYear: 2500,
    })!;
    expect(p.eoqQtyMilli!).toBeGreaterThan(0);
    const capped = reorderPlan({
      stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: series, leadDays: 3, shelfLifeDays: 5,
      orderCostPiasters: 500000, unitCostPiasters: 2000, holdingRateBpsPerYear: 2500,
    })!;
    expect(capped.cappedByExpiry).toBe(true);
    // dailyUseQtyMilli مقرّب للعرض، والسقف على القيمة الخام
    expect(capped.reorderQtyMilli).toBeLessThanOrEqual(Math.ceil((capped.dailyUseQtyMilli + 1) * 5));
    const packed = reorderPlan({
      stockQtyMilli: 1000, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: series, leadDays: 3, packQtyMilli: 5000,
    })!;
    expect(packed.reorderQtyMilli % 5000).toBe(0);
  });
  it("استهلاك بيكبر: μ من السلسلة أعلى من متوسط ٢٨ الأعمى", () => {
    const growing = Array.from({ length: 28 }, (_, i) => 500 + i * 50);
    const p = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0, dailyUseSeriesQtyMilli: growing, leadDays: 2 })!;
    expect(p.dailyUseQtyMilli).toBeGreaterThan(1400);
    expect(p.dailySigmaQtyMilli!).toBeGreaterThan(0);
  });
});

describe("انهيار التهيئة", () => {
  it("سلسلة تبدأ بأصفار قبل أول بيع ما تنهارش لصفر", () => {
    const series = [0,0,0,0, ...Array.from({length:24},(_,i)=> 40000 + (i%7)*2000)];
    const wd = series.map((_,i)=> i%7);
    const f = forecastTomorrow(series, wd, 3);
    expect(f).not.toBeNull();
    expect(f!.qty).toBeGreaterThan(20000);
  });
  it("بوابة الصدق: أقل من ٤ أيام بيع = لا توقع", () => {
    expect(forecastTomorrow([0,0,0,0,0,0,0,5000,0,6000], [0,1,2,3,4,5,6,0,1,2], 3)).toBeNull();
  });
});

describe("إصلاحات مثبتة: جديد/ميت/متقطع/تكلفة صفر/تشغيلات", () => {
  it("أصفار قبل أول بيع بتتقص: صنف جديد من أسبوع ليه توقّع حقيقي", () => {
    const f = forecastTomorrow([...Array(21).fill(0), ...Array(7).fill(1000)], wd(28), 1)!;
    expect(f.qty).toBe(1000);
    expect(f.days).toBe(7);
    expect(f.stale).toBe(false);
  });
  it("منتج ميت: لا بيع من أسبوعين = توقّع مضمحل وعلم ركود", () => {
    const f = forecastTomorrow([...Array(14).fill(4000), ...Array(14).fill(0)], wd(28), 1)!;
    expect(f.qty).toBeLessThan(200);
    expect(f.trailingZeroDays).toBe(14);
    expect(f.stale).toBe(true);
  });
  it("WAPE للمتقطع ما بتختفيش عشان أيام البيع قليلة", () => {
    const bt = backtestMape(Array.from({ length: 28 }, (_, i) => (i % 4 === 3 ? 4000 : 0)), wd(28));
    expect(bt).not.toBeNull();
    expect(bt!.wapePct).toBeGreaterThan(0);
    expect(bt!.days).toBe(7);
  });
  it("تكلفة صفر مش هالك ببلاش: لا هدف اقتصادي، والعلم معلن مع خدمة صريحة", () => {
    expect(newsvendorPlan({ forecastQtyMilli: 10000, sigmaQtyMilli: 2000, pricePiasters: 1000, unitCostPiasters: 0 })).toBeNull();
    const sl = newsvendorPlan({ forecastQtyMilli: 10000, sigmaQtyMilli: 2000, pricePiasters: 1000, unitCostPiasters: 0, serviceLevel: 0.85 })!;
    expect(sl.economicsIncomplete).toBe(true);
    expect(sl.basis).toBe("service-level");
  });
  it("انتهاء من التشغيلات: المنتهي كامل، والقريب بأفقه الحقيقي", () => {
    const r = batchExpiryRisk({
      batches: [
        { qtyMilli: 5000, daysToExpiry: -1 },
        { qtyMilli: 30000, daysToExpiry: 1 },
        { qtyMilli: 10000, daysToExpiry: 10 },
      ],
      forecastDailyQtyMilli: 10000,
    });
    expect(r.expiredQtyMilli).toBe(5000);
    expect(r.expectedExpiredQtyMilli).toBe(25000); // ٥ منتهي + ٢٠ فائض بكرة
    expect(r.nearestDaysToExpiry).toBe(-1);
  });
  it("إعادة طلب: يوم شاذ ما يضخمش، وخامة ميتة ما تتطلبش", () => {
    const outlier = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: [...Array(27).fill(1000), 100000], leadDays: 3 })!;
    expect(outlier.dailyUseQtyMilli).toBeLessThan(1600);
    expect(reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: [...Array(14).fill(2000), ...Array(14).fill(0)], leadDays: 3 })).toBeNull();
  });
});

describe("إصلاحات OR: توقّع غايب/طلب جاي/طلب سالب/تحويلات معلّقة/تغطية كاذبة", () => {
  it("null forecast مش طلب صفر: المنتهي بس هو الهالك المؤكد", () => {
    const r = batchExpiryRisk({ batches: [
      { qtyMilli: 2000, daysToExpiry: -1 },
      { qtyMilli: 9000, daysToExpiry: 3 },
    ], forecastDailyQtyMilli: null });
    expect(r.expiredQtyMilli).toBe(2000);
    expect(r.expectedExpiredQtyMilli).toBe(2000);
    expect(r.atRiskQtyMilli).toBe(2000);
    expect(expiryRisk({ stockQtyMilli: 9000, forecastDailyQtyMilli: null, daysToExpiry: 3 })).toBeNull();
  });
  it("reorder من غير مهلة بيخصم اللي في الطريق", () => {
    const base = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0 })!;
    const onOrder = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 28000,
      minStockQtyMilli: 0, onOrderQtyMilli: base.reorderQtyMilli })!;
    expect(base.reorderQtyMilli).toBeGreaterThan(0);
    expect(onOrder.reorderQtyMilli).toBe(0);
    expect(onOrder.aboveReorderPoint).toBe(true);
  });
  it("يوم طلب سالب (مرتجعات أكتر) ما يتقصش لصفر في التوقّع", () => {
    const flat = forecastTomorrow(Array(28).fill(1000), wd(28), 1)!;
    const withReturns = forecastTomorrow(
      [...Array(14).fill(1000), ...Array(7).fill(-500), ...Array(7).fill(1000)], wd(28), 1)!;
    const clamped = forecastTomorrow(
      [...Array(14).fill(1000), ...Array(7).fill(0), ...Array(7).fill(1000)], wd(28), 1)!;
    expect(withReturns.qty).toBeLessThan(clamped.qty);
    expect(withReturns.qty).toBeLessThan(flat.qty);
    expect(withReturns.qty).toBeGreaterThanOrEqual(0);
  });
  it("تحويلات معلّقة بتتحسب مرة في مركز الفرعين", () => {
    const plan = transferVsProduce({ branches: [
      { branchId: "donor", forecastQtyMilli: 1000, stockQtyMilli: 5000, pendingOutQtyMilli: 4000 },
      { branchId: "receiver", forecastQtyMilli: 3000, stockQtyMilli: 0, pendingInQtyMilli: 3000 },
    ] });
    expect(plan.allocations).toHaveLength(0);
    expect(plan.residualNeedQtyMilli).toBe(0);
    const promised = transferVsProduce({ branches: [
      { branchId: "donor", forecastQtyMilli: 1000, stockQtyMilli: 5000, pendingOutQtyMilli: 4500 },
      { branchId: "receiver", forecastQtyMilli: 3000, stockQtyMilli: 0 },
    ] });
    expect(promised.allocations.reduce((a, x) => a + x.qtyMilli, 0)).toBe(0);
    expect(promised.residualNeedQtyMilli).toBe(3500); // عجز المستقبل ٣٠٠٠ + عجز المانح نفسه ٥٠٠ بعد وعده
  });
  it("التغطية ما تعديش عمر الصلاحية", () => {
    expect(coverDays(20000, 1000)).toBe(20);
    expect(coverDays(20000, 1000, 4)).toBe(4);
  });
});

describe("تدقيق ERX+OR ٢٠٢٦-١٢-٣٠ — فجوات اتقفلت", () => {
  it("خامة أسبوعية متقطعة: ٧٠٠٠ كل ٧ أيام = ١٠٠٠/يوم مش ١٥٢", () => {
    const weekly = Array.from({ length: 28 }, (_, i) => (i % 7 === 6 ? 7000 : 0));
    const p = reorderPlan({ stockQtyMilli: 7000, usedQtyMilli28d: 28000,
      minStockQtyMilli: 0, dailyUseSeriesQtyMilli: weekly, leadDays: 3 })!;
    expect(p.dailyUseQtyMilli).toBe(1000);
    expect(p.coverDays).toBe(7);
    expect(p.aboveReorderPoint).toBe(false);
  });
  it("خامة جديدة ٣ أيام استعمال: أصفار قبل وجودها مش استهلاك صفري", () => {
    const fresh = [...Array(25).fill(0), 1000, 1000, 1000];
    const p = reorderPlan({ stockQtyMilli: 7000, usedQtyMilli28d: 3000,
      minStockQtyMilli: 0, dailyUseSeriesQtyMilli: fresh, leadDays: 3 })!;
    expect(p.dailyUseQtyMilli).toBe(1000);
    expect(p.coverDays).toBe(7);
    expect(p.dailySigmaQtyMilli!).toBeGreaterThanOrEqual(300); // دليل رفيع ≠ يقين
  });
  it("أفق ثابت مش فترة صفر: بواقي صفر مش يقين", () => {
    const h = forecastHorizon(Array(28).fill(1000), wd(28), [1, 2])!;
    expect(h[0].sigmaQty!).toBeGreaterThan(0);
    expect(h[0].loQty!).toBeLessThan(h[0].qty);
    expect(h[0].hiQty!).toBeGreaterThan(h[0].qty);
  });
  it("تشغيلة من غير تاريخ انتهاء ما تعملش NaN في خطر الصلاحية", () => {
    const r = batchExpiryRisk({ batches: [{ qtyMilli: 1000, daysToExpiry: Infinity }],
      forecastDailyQtyMilli: 100, sigmaDailyQtyMilli: 10 });
    expect(Number.isFinite(r.expectedExpiredQtyMilli)).toBe(true);
    expect(r.expectedExpiredQtyMilli).toBe(0);
  });
  it("MAPE المتقطع بيتسمى باسمه لما يبقى WAPE", () => {
    const inter = Array.from({ length: 28 }, (_, i) => (i % 4 === 3 ? 4000 : 0));
    const bt = backtestMape(inter, wd(28))!;
    if (bt.mapeBasis === "wape-fallback") expect(bt.mapePct).toBeCloseTo(bt.wapePct, 6);
    else expect(bt.mapeBasis).toBe("mape");
  });
  it("تحويل بيغطي العجز = مفيش إنتاج لنفس العجز مرتين", () => {
    const tp = transferVsProduce({ branches: [
      { branchId: "a", forecastQtyMilli: 10000, stockQtyMilli: 100000, shelfLifeDays: 3 },
      { branchId: "b", forecastQtyMilli: 10000, stockQtyMilli: 0 },
    ], minTransferQtyMilli: 2000 });
    expect(tp.allocations.length).toBeGreaterThan(0);
    // نصيب كل تخصيص من الهالك المتجنب، ومجموعهم = إجمالي الخطة
    expect(tp.allocations.reduce((x, a) => x + a.expiryAvoidedQtyMilli, 0))
      .toBe(tp.expiryAvoidedQtyMilli);
    const usable = usablePlanStockQtyMilli({
      branches: [
        { effectiveQtyMilli: 100000, capQtyMilli: 10000 },
        { effectiveQtyMilli: 0, capQtyMilli: 10000 },
      ],
      transferAllocationsQtyMilli: tp.allocations.reduce((x, a) => x + a.qtyMilli, 0),
      factoryEffectiveQtyMilli: 0 });
    const plan = suggestedBatches({ forecastQtyMilli: 20000, stockQtyMilli: usable,
      inTransitQtyMilli: 0, yieldQtyMilli: 10000, wasteBps: 0 });
    expect(plan.batches).toBe(0); // القديم كان بيقترح تشغيلة فوق التحويل
  });
});

describe("تدقيق OR عدائي — عيوب مثبتة اتصلحت", () => {
  it("SBA: فترة أول بيع مقصوصة ما تضخمش المعدل (٤٠٠٠ كل ٤ أيام ≈ ١٠٠٠/يوم)", () => {
    const s = Array.from({ length: 28 }, (_, i) => (i % 4 === 3 ? 4000 : 0));
    const f = forecastTomorrow(s, wd(28), 1)!;
    expect(f.qty).toBeGreaterThan(850);
    expect(f.qty).toBeLessThan(1150); // القديم ١٢٩٠ بتهيئة p=1
  });
  it("صنف الجمعة بس: الجمعة عالية والسبت شبه صفر، مش رقم واحد للاتنين", () => {
    const friOnly = wd(28, 0).map((d) => (d === 5 ? 7000 : 0));
    const fri = forecastTomorrow(friOnly, wd(28, 0), 5)!;
    const sat = forecastTomorrow(friOnly, wd(28, 0), 6)!;
    expect(fri.qty).toBeGreaterThan(3500);
    expect(sat.qty).toBeLessThan(800);
    expect(fri.qty).toBeGreaterThan(sat.qty * 5);
  });
  it("يوم مقفول مثبت (الأحد صفر دايمًا): توقّع صفر بعلم نمط وσ null مش يقين مطلق، والاثنين طبيعي", () => {
    const closedSun = wd(28, 0).map((d) => (d === 0 ? 0 : 1000));
    const sun = forecastTomorrow(closedSun, wd(28, 0), 0)!;
    expect(sun.qty).toBe(0);
    expect(sun.closedDayPattern).toBe(true);
    expect(sun.sigmaQty).toBeNull(); // القديم σ=0 يقين مطلق كاذب
    expect(sun.hiQty).toBeNull();
    expect(forecastTomorrow(closedSun, wd(28, 0), 1)!.qty).toBeGreaterThan(900);
    const tinyTue = wd(28, 0).map((d) => (d === 2 ? 10 : 1000));
    expect(forecastTomorrow(tinyTue, wd(28, 0), 2)!.qty).toBeLessThan(250); // القديم ٤٦٨ بسقف 0.55
  });
  it("منتج خاسر: هدف newsvendor صفر وتشغيلات صفر، مش إنتاج بخسارة مؤكدة", () => {
    const nv = newsvendorPlan({ forecastQtyMilli: 10000, sigmaQtyMilli: 100,
      pricePiasters: 100, unitCostPiasters: 300 })!;
    expect(nv.targetQtyMilli).toBe(0);
    expect(nv.criticalFractile).toBe(0);
    const p = productionPlan({ forecastQtyMilli: 10000, stockQtyMilli: 0, inTransitQtyMilli: 0,
      yieldQtyMilli: 5000, wasteBps: 0, sigmaQtyMilli: 100,
      pricePiasters: 100, unitCostPiasters: 300, shelfLifeDays: 3 })!;
    expect(p.batches).toBe(0);
    // عقوبة نفاد صريحة أكبر من الخسارة بترجع الإنتاج بقرار معلن
    const withPenalty = newsvendorPlan({ forecastQtyMilli: 10000, sigmaQtyMilli: 100,
      pricePiasters: 100, unitCostPiasters: 300, stockoutPenaltyPiasters: 500 })!;
    expect(withPenalty.targetQtyMilli).toBeGreaterThan(0);
  });
  it("أرضية هدف الفروع بترفع خطة الإنتاج فوق التوقّع العالمي", () => {
    const p = productionPlan({ forecastQtyMilli: 10000, stockQtyMilli: 10000, inTransitQtyMilli: 0,
      yieldQtyMilli: 5000, wasteBps: 0, minTargetQtyMilli: 20000 })!;
    expect(p.targetQtyMilli).toBe(20000);
    expect(p.batches).toBe(2); // فرع تاني ناقص حدّه الأدنى رغم اكتفاء العالمي
  });
  it("عبوة ما تكسرش سقف الصلاحية إلا عبوة واحدة حد أدنى للطلب", () => {
    // احتياج ٦٠٠٠ بسقف صلاحية ٥٠٠٠ وعبوة ٤٠٠٠: عبوة واحدة تحت السقف
    const floored = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: Array(28).fill(1000), leadDays: 3,
      targetCoverDays: 9, shelfLifeDays: 5, packQtyMilli: 4000 })!;
    expect(floored.cappedByExpiry).toBe(true);
    expect(floored.reorderQtyMilli).toBe(4000); // القديم ٨٠٠٠
    // عبوة أكبر من السقف كله: عبوة واحدة (طلب لازم) مش صفر يخفي الخامة
    const onePack = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: Array(28).fill(1000), leadDays: 3,
      shelfLifeDays: 5, packQtyMilli: 20000 })!;
    expect(onePack.reorderQtyMilli).toBe(20000);
  });
  it("مخزون خامة هيموت قبل ما الاستهلاك يوصله مش تغطية (FEFO)", () => {
    const p = reorderPlan({ stockQtyMilli: 14000, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: Array(28).fill(1000),
      stockBatches: [{ qtyMilli: 14000, daysToExpiry: 3 }] })!;
    expect(p.coverDays).toBe(3); // القديم ١٤ يوم وطلب صفر
    expect(p.reorderQtyMilli).toBe(11000);
    const fresh = reorderPlan({ stockQtyMilli: 14000, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: Array(28).fill(1000),
      stockBatches: [{ qtyMilli: 14000, daysToExpiry: Number.POSITIVE_INFINITY }] })!;
    expect(fresh.coverDays).toBe(14);
    expect(fresh.reorderQtyMilli).toBe(0);
  });
  it("WAPE بمقام |الفعلي|: أسبوع مرتجعات ما يعملش ٦٩٠٠٪", () => {
    const bt = backtestMape(
      [...Array(21).fill(10000), 10000, 10000, 10000, 10000, 10000, 10000, -59000], wd(28))!;
    expect(bt.wapePct).toBeLessThan(100);
    expect(Math.abs(bt.biasPct)).toBeLessThan(100);
  });
  it("اتجاه سلسلة قصيرة بنافذتين متساويتين، مش ٧ أيام مقابل يوم", () => {
    const f = forecastTomorrow([100, 1000, 1000, 1000, 1000, 1000, 1000, 1000], wd(8), 1)!;
    expect(Math.abs(f.trendPct)).toBeLessThan(100); // القديم +٩٠٠٪
  });
  it("مدخلات NaN ما تعملش NaN في القرار", () => {
    const p = productionPlan({ forecastQtyMilli: 10000, stockQtyMilli: 0, inTransitQtyMilli: 0,
      yieldQtyMilli: 5000, wasteBps: 0, maxBatches: Number.NaN, minBatches: Number.NaN })!;
    expect(p.batches).toBe(2);
    expect(Number.isFinite(p.producedNetQtyMilli)).toBe(true);
    const r = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      leadDays: Number.NaN })!;
    expect(Number.isFinite(r.reorderQtyMilli)).toBe(true);
    expect(learnedWasteBps(Array(5).fill({ expectedQtyMilli: 10000, wasteQtyMilli: 500 }),
      { priorBps: Number.NaN })).toBe(500);
    const t = transferVsProduce({ branches: [
      { branchId: "a", forecastQtyMilli: 1000, stockQtyMilli: 5000 },
      { branchId: "b", forecastQtyMilli: 3000, stockQtyMilli: 0 }],
      transferCostPiastersPerUnit: Number.NaN, productionCostPiastersPerUnit: 100 });
    expect(t.allocations.length).toBeGreaterThan(0);
    // حد أدنى كسري بيترقّى مش بيتنقص تحت الحد المعلن
    expect(productionPlan({ forecastQtyMilli: 1000, stockQtyMilli: 0, inTransitQtyMilli: 0,
      yieldQtyMilli: 5000, wasteBps: 0, minBatches: 2.7 })!.batches).toBe(3);
  });
});

describe("تدقيق OR عدائي — جولة σ/أفق/مصداقية/توصيل", () => {
  it("σ بتتناسب مع حجم يوم الأسبوع: سبت هادي مش σ جمعة زحمة", () => {
    const scaled = Array.from({ length: 56 }, (_, i) => {
      const d = wd(56)[i];
      return ((d === 5 || d === 6) ? 1000 : 10000) * (i % 2 ? 1.3 : 0.7);
    });
    const weekday = forecastTomorrow(scaled, wd(56), 1)!;
    const weekend = forecastTomorrow(scaled, wd(56), 6)!;
    expect(weekend.qty).toBeLessThan(weekday.qty / 4);
    expect(weekend.sigmaQty!).toBeLessThan(weekday.sigmaQty! / 3); // القديم متساويين ٣٣٥٦
    expect(weekend.hiQty!).toBeLessThan(weekend.qty * 2.5); // القديم ٤٫٧ ضعف
  });
  it("أفق SBA شرطي بيوم الأسبوع والمقفول صفر بفترة صفر", () => {
    const fri = Array.from({ length: 28 }, (_, i) => (wd(28)[i] === 5 ? 7000 : 0));
    const h = forecastHorizon(fri, wd(28), [5, 6])!;
    expect(h[0].qty).toBeGreaterThan(h[1].qty * 5); // القديم ١٠١٤ للاتنين
    const closed = Array.from({ length: 28 }, (_, i) => (wd(28)[i] === 0 ? 0 : 1000 + (i % 3) * 100));
    const hc = forecastHorizon(closed, wd(28), [0, 1])!;
    expect(hc[0]).toEqual({ qty: 0, loQty: null, hiQty: null, sigmaQty: null, closedDayPattern: true });
    expect(hc[1].qty).toBeGreaterThan(900);
  });
  it("فترة مصداقية الهالك بعدد التشغيلات مش بوحدات البيع", () => {
    const d = learnedWasteDetail([0, 0, 30000].map((w) => ({
      expectedQtyMilli: 100000, wasteQtyMilli: w })))!;
    expect(d.bps).toBe(1000);
    expect(d.ciHiBps - d.ciLoBps).toBeGreaterThan(2000); // القديم ٥٦٨ (±٣٪ كذب)
  });
  it("سقف الصلاحية ما يقصش طلبًا مؤكدًا فوق التوقّع", () => {
    const p = productionPlan({ forecastQtyMilli: 1000, stockQtyMilli: 0, inTransitQtyMilli: 0,
      yieldQtyMilli: 1000, wasteBps: 0, shelfLifeDays: 2, minTargetQtyMilli: 5000 })!;
    expect(p.batches).toBe(5); // القديم تشغيلتين بس
  });
  it("إعادة طلب: مخزون غير مربوط بتشغيلة مش هالك، وبداية متأخرة مش دورة قديمة", () => {
    const unbatched = reorderPlan({ stockQtyMilli: 100000, usedQtyMilli28d: 28000,
      minStockQtyMilli: 0, stockBatches: [{ qtyMilli: 1000, daysToExpiry: 30 }] })!;
    expect(unbatched.coverDays).toBe(100); // القديم يوم واحد وطلب ١٣٠٠٠
    expect(unbatched.reorderQtyMilli).toBe(0);
    const sparse = [...Array(18).fill(0), 3000, 0, 0, 3000, 0, 0, 3000, 0, 0, 3000];
    const recent = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 12000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: sparse, leadDays: 3 })!;
    expect(recent.dailyUseQtyMilli).toBeGreaterThan(800); // القديم ٤٢٩
    expect(recent.dailyUseQtyMilli).toBeLessThan(1300);
  });
  it("مدخلات لا نهائية/سالبة في الاقتصاديات ما تعملش NaN", () => {
    expect(newsvendorPlan({ forecastQtyMilli: 1000, sigmaQtyMilli: 500,
      pricePiasters: Number.POSITIVE_INFINITY, unitCostPiasters: 100 })).toBeNull();
    const eoq = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      leadDays: 3, orderCostPiasters: -100, unitCostPiasters: 100, holdingRateBpsPerYear: 2000 })!;
    expect(Number.isFinite(eoq.reorderQtyMilli)).toBe(true); // القديم NaN
    expect(eoq.eoqQtyMilli).toBeNull();
    const pack = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      packQtyMilli: Number.POSITIVE_INFINITY })!;
    expect(Number.isFinite(pack.reorderQtyMilli)).toBe(true); // القديم NaN
    expect(learnedWasteDetail(Array(3).fill({
      expectedQtyMilli: Number.POSITIVE_INFINITY, wasteQtyMilli: 1000 }))).toBeNull();
  });
});

describe("تدقيق OR أعمق — بقايا معلنة وفئات جديدة", () => {
  it("batchExpiryRisk: توقّع الأكبر الحقيقي مش أكبر التوقعات", () => {
    // تشغيلتين ١٠٠٠ عند يوم١/٢ وμ=σ=١٠٠٠: الحقيقي ~٥٢٢ بزيادات
    // طلب مقصوصة عند صفر (محاكاة مستقلة ٤٠٠ ألف مسار). مسار الطلب
    // السالب القديم كان بيطلع ٦٠٧ (+١٦٪ تضخيم).
    const r = batchExpiryRisk({
      batches: [{ qtyMilli: 1000, daysToExpiry: 1 }, { qtyMilli: 1000, daysToExpiry: 2 }],
      forecastDailyQtyMilli: 1000, sigmaDailyQtyMilli: 1000 });
    expect(r.expectedExpiredQtyMilli).toBeGreaterThan(495);
    expect(r.expectedExpiredQtyMilli).toBeLessThan(555);
    expect(r.expectedBasis).toBe("simulated");
    // تشغيلة واحدة: المحاكاة لازم توافق الصيغة التحليلية المقطوعة
    const one = batchExpiryRisk({ batches: [{ qtyMilli: 2000, daysToExpiry: 1 }],
      forecastDailyQtyMilli: 1000, sigmaDailyQtyMilli: 5000 });
    expect(one.expectedExpiredQtyMilli).toBeLessThanOrEqual(2000); // القديم ٢٥٣٤ > المخزون
    expect(Math.abs(one.expectedExpiredQtyMilli
      - expiryRisk({ stockQtyMilli: 2000, forecastDailyQtyMilli: 1000,
        sigmaDailyQtyMilli: 5000, daysToExpiry: 1 })!.expectedExpiredQtyMilli)).toBeLessThan(60);
    expect(batchExpiryRisk({ batches: [{ qtyMilli: Number.POSITIVE_INFINITY, daysToExpiry: -1 }],
      forecastDailyQtyMilli: 1000 }).expectedExpiredQtyMilli).toBe(0);
  });
  it("MAPE ما تنفجرش بمقام تافه، وWAPE لسه شايلة اليوم", () => {
    const bt = backtestMape([...Array(27).fill(10000), 10], wd(28))!;
    expect(bt.mapePct).toBeLessThan(5); // القديم ١٤٢٧١٪
    expect(bt.wapePct).toBeGreaterThan(10);
    expect(bt.mapeBasis).toBe("mape");
  });
  it("حد أدنى تحويل ما يحبسش مخزون هيموت عند المانح", () => {
    const p = transferVsProduce({ branches: [
      { branchId: "a", forecastQtyMilli: 1000, stockQtyMilli: 11000, shelfLifeDays: 1 },
      { branchId: "b", forecastQtyMilli: 4000, stockQtyMilli: 1000 }],
      minTransferQtyMilli: 4000, yieldQtyMilli: 5000, wasteBps: 0 });
    expect(p.allocations).toHaveLength(1); // القديم صفر + تشغيلة إنتاج
    expect(p.residualNeedQtyMilli).toBe(0);
    expect(p.batches).toBe(0);
    expect(p.expiryAvoidedQtyMilli).toBe(3000);
    // مانح توقّعه صفر: مخزونه كله فائض انتهاء مش صفر
    const zeroMu = transferVsProduce({ branches: [
      { branchId: "a", forecastQtyMilli: 0, stockQtyMilli: 10000, shelfLifeDays: 1 },
      { branchId: "b", forecastQtyMilli: 5000, stockQtyMilli: 0 }] });
    expect(zeroMu.expiryAvoidedQtyMilli).toBe(5000); // القديم صفر
    // تقسيم فائض مانح واحد على مستقبلين حوالين الحد الأدنى
    const split = transferVsProduce({ branches: [
      { branchId: "d", forecastQtyMilli: 1000, stockQtyMilli: 10000 },
      { branchId: "r1", forecastQtyMilli: 5000, stockQtyMilli: 0 },
      { branchId: "r2", forecastQtyMilli: 4000, stockQtyMilli: 0 }],
      minTransferQtyMilli: 4500 });
    expect(split.allocations.map((a) => a.qtyMilli)).toEqual([4500, 4500]);
    expect(split.residualNeedQtyMilli).toBe(500); // الجشع القديم ٤٠٠٠ محبوسة
  });
  it("نفاد قبل الوصول ما يفترضش إن اللي في الطريق وصل", () => {
    const series = Array.from({ length: 28 }, (_, i) => 1000 + ((i * 37) % 5) * 100);
    const p = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: series, leadDays: 3, onOrderQtyMilli: 100000 })!;
    expect(p.stockoutBeforeArrivalPct!).toBeGreaterThan(90); // القديم صفر
    expect(p.reorderQtyMilli).toBe(0); // المركز لسه بيمنع طلب مكرر
    const certain = reorderPlan({ stockQtyMilli: 2000, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: Array(28).fill(1000), leadDays: 3 })!;
    expect(certain.stockoutBeforeArrivalPct).toBe(100); // القديم null عند σ صفر
  });
  it("نمو خطي من غير موسمية: مفيش موسمية وهمية ولا انحياز لحاق", () => {
    const grow = Array.from({ length: 56 }, (_, i) => 1000 + i * 100);
    const mon = forecastTomorrow(grow, wd(56, 0), 1)!;
    const sat = forecastTomorrow(grow, wd(56, 0), 6)!;
    expect(Math.abs(mon.weekdayFactor - 1)).toBeLessThan(0.02); // القديم ٠٫٩٣٥/١٫٠٦٤
    expect(Math.abs(sat.weekdayFactor - 1)).toBeLessThan(0.02);
    expect(mon.qty).toBeGreaterThan(6300); // الحقيقي ~٦٦٠٠، القديم ٥٨٠٤ للاثنين
    expect(mon.qty).toBeLessThan(6900);
    const bt = backtestMape(grow, wd(56, 0))!;
    expect(Math.abs(bt.biasPct)).toBeLessThan(2); // القديم +٨٪
  });
  it("نقلة مستوى أسبوع: تكيّف من غير استقراء نمو، وقفزة ٣ أيام لسه قفزة", () => {
    const shift = forecastTomorrow([...Array(21).fill(1000), ...Array(7).fill(10000)], wd(28), 1)!;
    expect(shift.qty).toBeGreaterThan(8500); // القديم ٥٩٤٠
    expect(shift.qty).toBeLessThan(12500); // ورفع قص خام كان ١٦١٩٢
    expect(shift.sigmaQty!).toBeLessThan(6000); // القديم ٢١٧٣٩
    expect(shift.hiQty!).toBeLessThan(20000); // القديم ٤٥٥٦٦
    const down = forecastTomorrow([...Array(21).fill(10000), ...Array(7).fill(1000)], wd(28), 1)!;
    expect(down.qty).toBeGreaterThan(500);
    expect(down.qty).toBeLessThan(1500);
    const spike3 = forecastTomorrow([...Array(25).fill(1000), ...Array(3).fill(10000)], wd(28), 1)!;
    expect(spike3.qty).toBeLessThan(4000); // ٣ أيام عيد مش مستوى جديد مؤكد
    expect(forecastTomorrow(Array(28).fill(1000), [1, 2], 1)).toBeNull(); // عقد أيام مكسور
  });
  it("فائض متوقع ما يعديش الكمية، وσ لا نهائية مش يقين", () => {
    const nv = newsvendorPlan({ forecastQtyMilli: 1000, sigmaQtyMilli: 2000, serviceLevel: 0.85 })!;
    expect(nv.expectedLeftoverQtyMilli).toBeLessThan(nv.targetQtyMilli);
    expect(nv.expectedLeftoverQtyMilli).toBeGreaterThan(1700); // القديم ٢٢٢٨ بطلب سالب
    expect(nv.expectedLeftoverQtyMilli).toBeLessThan(1950);
    expect(newsvendorPlan({ forecastQtyMilli: 1000, sigmaQtyMilli: Number.POSITIVE_INFINITY,
      serviceLevel: 0.85 })).toBeNull(); // القديم هدف=μ وخدمة ١٠٠٪
    expect(stockoutRisk({ stockQtyMilli: 0, forecastQtyMilli: 1000,
      sigmaQtyMilli: Number.POSITIVE_INFINITY })).toBeNull();
    const noExpiry = expiryRisk({ stockQtyMilli: 5000, forecastDailyQtyMilli: 1000,
      daysToExpiry: Number.POSITIVE_INFINITY })!;
    expect(noExpiry.expectedExpiredQtyMilli).toBe(0); // القديم null
    expect(safetyStock({ dailyMeanQtyMilli: 1000, dailySigmaQtyMilli: 300,
      leadDays: 4, serviceLevel: 0.3 })!.reorderPointQtyMilli).toBeLessThan(4000); // القديم ٤٠٠٠ بقص ٠٫٥
  });
  it("فترة هالك بتركيز الأحجام ومستقلة عن وحدة القياس", () => {
    const concentrated = learnedWasteDetail([
      { expectedQtyMilli: 1000000, wasteQtyMilli: 900000 },
      ...Array.from({ length: 19 }, () => ({ expectedQtyMilli: 1000, wasteQtyMilli: 0 }))])!;
    expect(concentrated.ciHiBps - concentrated.ciLoBps).toBeGreaterThan(3500); // القديم ٢٣٠٦
    const tiny = learnedWasteDetail(Array.from({ length: 100 },
      () => ({ expectedQtyMilli: 100, wasteQtyMilli: 5 })))!;
    const huge = learnedWasteDetail(Array.from({ length: 100 },
      () => ({ expectedQtyMilli: 100000, wasteQtyMilli: 5000 })))!;
    expect(tiny.ciHiBps - tiny.ciLoBps).toBe(huge.ciHiBps - huge.ciLoBps); // القديم الضعف
    expect(learnedWasteBps(Array.from({ length: 5 },
      () => ({ expectedQtyMilli: 10000, wasteQtyMilli: Number.POSITIVE_INFINITY })))).toBe(10000);
  });
  it("هالك إنتاج ٩٥٪ بمعدله و١٠٠٪ مستحيل، وسقف صلاحية على أرضية من غير توقّع", () => {
    const p95 = productionPlan({ forecastQtyMilli: 10000, stockQtyMilli: 0, inTransitQtyMilli: 0,
      yieldQtyMilli: 5000, wasteBps: 9500 })!;
    expect(p95.batches).toBe(40); // القديم ٢١ بقص ٩٠٪
    expect(productionPlan({ forecastQtyMilli: 10000, stockQtyMilli: 0, inTransitQtyMilli: 0,
      yieldQtyMilli: 5000, wasteBps: 10000 })).toBeNull(); // القديم صافي ١٠٥٠٠ من العدم
    expect(suggestedBatches({ forecastQtyMilli: 10000, stockQtyMilli: 0, inTransitQtyMilli: 0,
      yieldQtyMilli: 5000, wasteBps: 10000 }).batches).toBe(0);
    const floorCap = productionPlan({ forecastQtyMilli: 0, stockQtyMilli: 0, inTransitQtyMilli: 0,
      yieldQtyMilli: 1000, wasteBps: 0, shelfLifeDays: 0.5, minTargetQtyMilli: 5000 })!;
    expect(floorCap.batches).toBe(3); // القديم ٥، السقف كان بيتلغي عند μ صفر
    expect(floorCap.cappedByShelfLife).toBe(true);
    expect(transferVsProduce({ branches: [
      { branchId: "a", forecastQtyMilli: 1000, stockQtyMilli: 0 }],
      yieldQtyMilli: 5000, wasteBps: 10000 }).batches).toBeNull();
  });
  it("إعادة طلب: مقام جديد، اتجاه استهلاك، عبوة ضد السقف، صلاحية تحت المهلة", () => {
    const fresh = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 2000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: [1000, 1000], leadDays: 3 })!;
    expect(fresh.dailyUseQtyMilli).toBe(1000); // القديم ٧١ بمقام ٢٨
    const growing = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 0, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: Array.from({ length: 28 }, (_, i) => 500 + i * 50), leadDays: 2 })!;
    expect(growing.dailyUseQtyMilli).toBeGreaterThan(1725); // آخر فعلي ١٨٥٠، القديم ١٧٠٠
    const declining = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 0, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: Array.from({ length: 28 }, (_, i) => 1850 - i * 50), leadDays: 2 })!;
    expect(declining.dailyUseQtyMilli).toBeLessThan(625); // آخر فعلي ٥٠٠، القديم ٦٥٠
    const pack = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: Array(28).fill(1000), leadDays: 3,
      targetCoverDays: 7.9, shelfLifeDays: 8.5, packQtyMilli: 6000 })!;
    expect(pack.reorderQtyMilli).toBe(6000); // القديم ١٢٠٠٠ فوق سقف ٨٥٠٠
    expect(pack.cappedByExpiry).toBe(true);
    const infeasible = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      dailyUseSeriesQtyMilli: Array(28).fill(1000), leadDays: 7, shelfLifeDays: 3 })!;
    expect(infeasible.shelfLifeBelowLeadTime).toBe(true);
    const nanCover = reorderPlan({ stockQtyMilli: 0, usedQtyMilli28d: 28000, minStockQtyMilli: 0,
      targetCoverDays: Number.NaN })!;
    expect(Number.isFinite(nanCover.reorderQtyMilli)).toBe(true); // القديم NaN
    expect(coverDays(-5000, 1000)).toBe(0);
    expect(coverDays(1000, Number.NaN)).toBeNull();
  });
});

describe("تدقيق OR ٩٧ — كوارث مؤكدة اتدمرت", () => {
  it("جمعة حقيقية ٣٠٠٠ وباقي الأيام ١٠٠٠ ما تتخنقش بسقف ١٫٧٥", () => {
    for (const n of [28, 56]) {
      const s = wd(n, 0).map((d) => (d === 5 ? 3000 : 1000));
      const fri = forecastTomorrow(s, wd(n, 0), 5)!;
      const tue = forecastTomorrow(s, wd(n, 0), 2)!;
      expect(fri.qty).toBeGreaterThan(2700); // القديم ٢٢٠٨ عند ٢٨ يوم
      expect(fri.weekdayFactor).toBeGreaterThan(1.75);
      expect(tue.qty).toBeGreaterThan(900);
      expect(tue.qty).toBeLessThan(1100); // القديم ١١٤٢: النسب ما كانتش متسقة
    }
    // جمعة متذبذبة (مرة ٣٠٠٠ ومرة ١٠٠٠) بتنكمش أكتر من الثابتة
    const noisy = wd(56, 0).map((d, i) => (d === 5 ? (Math.floor(i / 7) % 2 ? 3000 : 1000) : 1000));
    const stable = wd(56, 0).map((d) => (d === 5 ? 2000 : 1000));
    expect(forecastTomorrow(noisy, wd(56, 0), 5)!.weekdayFactor)
      .toBeLessThan(forecastTomorrow(stable, wd(56, 0), 5)!.weekdayFactor);
  });
  it("economicsIncomplete صادق: من غير σ الهدف متوسط خام حتى لو السعر والتكلفة موجودين", () => {
    const base = { forecastQtyMilli: 10000, stockQtyMilli: 0, inTransitQtyMilli: 0,
      yieldQtyMilli: 5000, wasteBps: 0, pricePiasters: 1000, unitCostPiasters: 300 };
    const noSigma = productionPlan(base)!;
    expect(noSigma.targetQtyMilli).toBe(10000);
    expect(noSigma.economicsIncomplete).toBe(true); // القديم false كاذب
    expect(productionPlan({ ...base, sigmaQtyMilli: Number.NaN })!.economicsIncomplete).toBe(true);
    const withSigma = productionPlan({ ...base, sigmaQtyMilli: 4000 })!;
    expect(withSigma.economicsIncomplete).toBe(false);
    expect(withSigma.targetQtyMilli).toBeGreaterThan(10000);
    // مستوى خدمة من غير اقتصاديات لسه معلَّم ناقص
    expect(productionPlan({ ...base, pricePiasters: 0, sigmaQtyMilli: 4000,
      serviceLevel: 0.9 })!.economicsIncomplete).toBe(true);
  });
  it("batchExpiryRisk من غير σ سيناريو حتمي معلن، ومسار سالب ما يضخمش", () => {
    const noSigma = batchExpiryRisk({
      batches: [{ qtyMilli: 30000, daysToExpiry: 1 }, { qtyMilli: 10000, daysToExpiry: 10 }],
      forecastDailyQtyMilli: 10000 });
    expect(noSigma.expectedBasis).toBe("deterministic-no-sigma");
    expect(noSigma.expectedExpiredQtyMilli).toBe(noSigma.atRiskQtyMilli);
    expect(batchExpiryRisk({ batches: [{ qtyMilli: 1000, daysToExpiry: 1 }],
      forecastDailyQtyMilli: null }).expectedBasis).toBe("expired-only-no-forecast");
    expect(batchExpiryRisk({ batches: [{ qtyMilli: 1000, daysToExpiry: 1 }],
      forecastDailyQtyMilli: 100, sigmaDailyQtyMilli: 0 }).expectedBasis)
      .toBe("deterministic-sigma-zero");
    // μ=١٠٠٠ σ=٢٠٠٠ و٣ تشغيلات: الحقيقي ~٢٥٦١، القديم ٣٢٥٣ (+٢٧٪)
    const big = batchExpiryRisk({
      batches: [1, 2, 3].map((d) => ({ qtyMilli: 2000, daysToExpiry: d })),
      forecastDailyQtyMilli: 1000, sigmaDailyQtyMilli: 2000 });
    expect(big.expectedExpiredQtyMilli).toBeGreaterThan(2400);
    expect(big.expectedExpiredQtyMilli).toBeLessThan(2750);
    expect(expiryRisk({ stockQtyMilli: 40000, forecastDailyQtyMilli: 10000,
      daysToExpiry: 3 })!.expectedBasis).toBe("deterministic-no-sigma");
  });
  it("newsvendor صلاحية أيام: Co فعالة باحتمال موت الوحدة، ويوم واحد زي ما كان", () => {
    const econ = { forecastQtyMilli: 10000, sigmaQtyMilli: 4000,
      pricePiasters: 1000, unitCostPiasters: 300 };
    const oneDay = newsvendorPlan({ ...econ, shelfLifeDays: 1 })!;
    const noShelf = newsvendorPlan(econ)!;
    expect(oneDay.targetQtyMilli).toBe(noShelf.targetQtyMilli); // ١٢٠٩٨
    expect(oneDay.marginalDeathPct).toBeNull();
    const two = newsvendorPlan({ ...econ, shelfLifeDays: 2 })!;
    const three = newsvendorPlan({ ...econ, shelfLifeDays: 3 })!;
    // أمثل محاكاة مستقلة: ~١٦٠٠٠ ليومين و~١٩٠٠٠ لتلاتة
    expect(two.targetQtyMilli).toBeGreaterThan(14500);
    expect(two.targetQtyMilli).toBeLessThan(17000);
    expect(three.targetQtyMilli).toBeGreaterThan(two.targetQtyMilli);
    expect(three.targetQtyMilli).toBeLessThan(20000);
    expect(two.marginalDeathPct!).toBeGreaterThan(10);
    expect(three.marginalDeathPct!).toBeLessThan(two.marginalDeathPct!);
    expect(two.effectiveOveragePiasters!).toBeLessThan(300);
    expect(three.expectedExpiredQtyMilli!).toBeLessThan(three.expectedLeftoverQtyMilli);
    // مستوى خدمة صريح ما بيتلعبش فيه بالصلاحية
    expect(newsvendorPlan({ forecastQtyMilli: 10000, sigmaQtyMilli: 4000,
      serviceLevel: 0.9, shelfLifeDays: 3 })!.targetQtyMilli)
      .toBe(newsvendorPlan({ forecastQtyMilli: 10000, sigmaQtyMilli: 4000,
        serviceLevel: 0.9 })!.targetQtyMilli);
    // خطة الإنتاج بتمرر الصلاحية وبتعلن احتمال الموت
    const plan = productionPlan({ forecastQtyMilli: 10000, stockQtyMilli: 0,
      inTransitQtyMilli: 0, yieldQtyMilli: 1000, wasteBps: 0,
      sigmaQtyMilli: 4000, pricePiasters: 1000, unitCostPiasters: 300,
      shelfLifeDays: 3 })!;
    expect(plan.targetQtyMilli).toBe(three.targetQtyMilli);
    expect(plan.marginalDeathPct).toBe(three.marginalDeathPct);
    expect(plan.batches).toBeGreaterThan(13); // فترة واحدة كانت ١٣
  });
});
