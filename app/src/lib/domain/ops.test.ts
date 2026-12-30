import { describe, expect, it } from "vitest";
import {
  backtestMape, classifyDemand, coverDays, expiryRisk, forecastHorizon, forecastTomorrow,
  batchExpiryRisk, learnedWasteBps, learnedWasteDetail, newsvendorPlan, normCdf, normInv, productionPlan,
  reorderPlan, safetyStock, stockoutRisk, suggestedBatches, transferVsProduce,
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
  it("سقف صلاحية بيمنع إنتاج هيموت: هدف خدمي عالي + صلاحية يوم = تشغيلتين بس", () => {
    // هدف ٩٥٪ مع σ كبيرة بيطلب ~٢٣، بس اللي يتباع في يوم الصلاحية ١٠ بس
    const p = productionPlan({ ...base, sigmaQtyMilli: 8000, serviceLevel: 0.95, shelfLifeDays: 1 })!;
    expect(p.targetQtyMilli).toBeGreaterThan(20000);
    expect(p.batches).toBe(2);
    expect(p.cappedByShelfLife).toBe(true);
    const uncapped = productionPlan({ ...base, sigmaQtyMilli: 8000, serviceLevel: 0.95 })!;
    expect(uncapped.batches).toBeGreaterThan(2);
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
    expect(p.allocations).toEqual([{ fromBranchId: "a", toBranchId: "b", qtyMilli: 8000 }]);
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
    const p = transferVsProduce({ branches, minTransferQtyMilli: 9000 });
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
    expect(capped.reorderQtyMilli).toBeLessThanOrEqual(Math.ceil(capped.dailyUseQtyMilli * 5));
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
