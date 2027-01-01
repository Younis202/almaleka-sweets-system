import { describe, expect, it } from "vitest";
import {
  backtestRegret, decideScenarios, decideTomorrow, splitBatchChunks,
  summarizeOverrides,
} from "./decision";
import {
  calendarAdjust, explodeComponentNeed, learnedSalvageBps, netWeightAfterTare,
} from "./ops";

const item = (id: string, extra: object = {}) => ({
  id, name: id, sellBy: "PIECE", desiredBatches: 10, committedBatches: 0,
  netYieldQtyMilli: 10000, forecastQtyMilli: 100000, sigmaQtyMilli: 10000,
  stockQtyMilli: 0, pricePiasters: 5000, unitCostPiasters: 2000,
  batchCashPiasters: 20000, ingredients: [], ...extra,
});

describe("١٠٠: مورد عام في القرار", () => {
  it("سعة فرن بتقص باسم المورد، وغياب السعة غير مقيد معلن", () => {
    const r = decideTomorrow({
      items: [item("a", { resourceUses: [{ resourceId: "oven", qtyMilliPerBatch: 1000 }] })],
      ingredients: [], weights: { margin: 1, service: 0.3, waste: 0.5, cash: 0.1 },
      resources: [{ id: "oven", name: "الفرن", kind: "OVEN", unitLabel: "ساعة", capacityMilliPerDay: 3000 }],
    });
    expect(r.items[0].allocatedBatches).toBeLessThanOrEqual(3);
    expect(r.resources[0].unconstrained).toBe(false);
    const open = decideTomorrow({
      items: [item("a", { resourceUses: [{ resourceId: "oven", qtyMilliPerBatch: 1000 }] })],
      ingredients: [], weights: { margin: 1, service: 0.3, waste: 0.5, cash: 0.1 },
      resources: [{ id: "oven", name: "الفرن", capacityMilliPerDay: null }],
    });
    expect(open.resources[0].unconstrained).toBe(true);
    expect(open.resources[0].utilizationPct).toBeNull();
  });
  it("سيناريو رابع بأوزان مالك بس", () => {
    const base = { items: [item("a")], ingredients: [] };
    expect(decideScenarios(base).map((s) => s.id)).not.toContain("owner");
    expect(decideScenarios(base, { margin: 2, service: 1, waste: 1, cash: 0 })
      .map((s) => s.id)).toContain("owner");
    expect(decideScenarios(base, { margin: 0, service: 0, waste: 0, cash: 0 })
      .map((s) => s.id)).not.toContain("owner");
  });
  it("تقسيم مهمة على سقف موحد", () => {
    expect(splitBatchChunks(120)).toEqual([50, 50, 20]);
    expect(splitBatchChunks(0)).toEqual([]);
  });
});

describe("١٠٠: ندم وتجاوزات", () => {
  it("backtest يستبعد المرقّب ويحترم حد العينة", () => {
    const line = (censored = false) => ({
      productId: "a", allocatedBatches: 2, desiredBatches: 5,
      netYieldQtyMilli: 10000, stockBeforeQtyMilli: 0,
      actualDemandQtyMilli: 30000, pricePiasters: 5000,
      unitCostPiasters: 2000, batchCashPiasters: 20000, censored,
    });
    const r = backtestRegret([line(), line(), line(), line(), line(), line(true)]);
    expect(r.enough).toBe(true);
    expect(r.censoredExcluded).toBe(1);
    expect(r.oracleProfitPiasters).toBeGreaterThanOrEqual(r.actualProfitPiasters);
    expect(backtestRegret([line()]).enough).toBe(false);
  });
  it("تقرير تجاوزات بلا تعديل تلقائي", () => {
    const r = summarizeOverrides([
      { field: "executedBatches", stage: "EXECUTION", fromValue: "10", toValue: "8" },
    ]);
    expect(r.total).toBe(1);
    expect(r.avgDelta).toBe(-2);
    expect(r.autoApplied).toBe(false);
  });
});

describe("١٠٠: تقويم وإنقاذ ومكوّن وتارة", () => {
  it("عامل مالك يضرب، وغيابه يوسّع σ ويعلن غير مقاس", () => {
    expect(calendarAdjust(100000, 10000, { factorBps: 15000 }))
      .toMatchObject({ muQtyMilli: 150000, sigmaQtyMilli: 15000, measured: true });
    const un = calendarAdjust(100000, 10000, { factorBps: null });
    expect(un.muQtyMilli).toBe(100000);
    expect(un.sigmaQtyMilli).toBeGreaterThan(10000);
    expect(un.measured).toBe(false);
  });
  it("إنقاذ متعلم بعينة كافية بس", () => {
    const rows = Array.from({ length: 3 }, () => ({
      qtyMilli: 1000, unitPricePiasters: 10000, revenuePiasters: 6000 }));
    expect(learnedSalvageBps(rows)?.bps).toBe(6000);
    expect(learnedSalvageBps(rows.slice(0, 2))).toBeNull();
  });
  it("تفجير مكوّن ومنع دورة وXOR", () => {
    const recipes = new Map([
      ["cake", { yieldQtyMilli: 1000, lines: [
        { componentProductId: "cream", qtyMilli: 500 },
        { ingredientId: "sugar", qtyMilli: 200 }] }],
      ["cream", { yieldQtyMilli: 1000, lines: [
        { ingredientId: "milk", qtyMilli: 800 }] }],
    ]);
    const r = explodeComponentNeed({ productId: "cake", qtyMilli: 2000, recipes });
    expect(r.ingredients.get("milk")).toBe(800);
    expect(r.ingredients.get("sugar")).toBe(400);
    const cyclic = new Map([
      ["a", { yieldQtyMilli: 1000, lines: [{ componentProductId: "b", qtyMilli: 1 }] }],
      ["b", { yieldQtyMilli: 1000, lines: [{ componentProductId: "a", qtyMilli: 1 }] }],
    ]);
    expect(() => explodeComponentNeed({ productId: "a", qtyMilli: 1000, recipes: cyclic }))
      .toThrow(/دورة/);
  });
  it("تارة تخصم من الوزن وما تنزلش تحت صفر", () => {
    expect(netWeightAfterTare(1500, 200).netQtyMilli).toBe(1300);
    expect(netWeightAfterTare(100, 200).netQtyMilli).toBe(0);
  });
});
