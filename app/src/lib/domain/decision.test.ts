import { describe, expect, it } from "vitest";
import { decideScenarios, decideTomorrow, planExecutionStatus, type DecisionItemInput } from "./decision";

const item = (p: Partial<DecisionItemInput> & { id: string }): DecisionItemInput => ({
  name: p.id, desiredBatches: 1, netYieldQtyMilli: 10000, forecastQtyMilli: 100000,
  sigmaQtyMilli: null, stockQtyMilli: 0, pricePiasters: 10000, unitCostPiasters: 4000,
  ingredients: [], ...p,
});
const flour = (stockQtyMilli: number) =>
  [{ id: "flour", name: "دقيق", baseUnit: "KG", stockQtyMilli, costPiastersPerUnit: 3000 }];
const balanced = { margin: 1, service: 0.3, waste: 0.5, cash: 0.1 };

describe("محرك قرار بكرة الموحّد — قيود صلبة وأوزان وسبب قصّ", () => {
  it("خامة نادرة بتروح للأعلى هامشًا لكل وحدة خامة، والخاسر سبب قصّه بالاسم", () => {
    // دقيق يكفي تشغيلة واحدة بس: عالي الهامش (سعر ٢٠٠ج) ضد واطي (٨٠ج)
    const r = decideTomorrow({
      items: [
        item({ id: "low", pricePiasters: 8000, ingredients: [{ ingredientId: "flour", qtyMilliPerBatch: 5000 }] }),
        item({ id: "high", pricePiasters: 20000, ingredients: [{ ingredientId: "flour", qtyMilliPerBatch: 5000 }] }),
      ],
      ingredients: flour(5000), weights: balanced,
    });
    expect(r.items.find((x) => x.id === "high")!.allocatedBatches).toBe(1);
    const low = r.items.find((x) => x.id === "low")!;
    expect(low.allocatedBatches).toBe(0);
    expect(low.cutReason).toEqual({ kind: "ingredient", ingredientId: "flour", ingredientName: "دقيق" });
    expect(r.bindingConstraints.some((b) => b.kind === "ingredient" && b.ingredientName === "دقيق")).toBe(true);
  });

  it("طاقة المصنع الصريحة بتقص، وغيابها غير مقيد ومُعلن", () => {
    const items = [item({ id: "a", desiredBatches: 3 }), item({ id: "b", desiredBatches: 3 })];
    const capped = decideTomorrow({ items, ingredients: [], weights: balanced,
      constraints: { factoryBatchesPerDay: 4 } });
    expect(capped.totals.allocatedBatches).toBe(4);
    expect(capped.capacitySet).toBe(true);
    expect(capped.items.some((x) => x.cutReason?.kind === "capacity")).toBe(true);
    expect(capped.bindingConstraints.some((b) => b.kind === "capacity")).toBe(true);
    const free = decideTomorrow({ items, ingredients: [], weights: balanced });
    expect(free.totals.allocatedBatches).toBe(6);
    expect(free.capacitySet).toBe(false);
    expect(free.cashLimitSet).toBe(false);
  });

  it("حد السيولة الصريح بيقص وسببه سيولة", () => {
    // تشغيلة نقدها ٤٠٠ج (تكلفة وحدة ٤٠ج × عائد ١٠) وحد ٥٠٠ج = تشغيلة واحدة
    const r = decideTomorrow({
      items: [item({ id: "a", desiredBatches: 3 })], ingredients: [], weights: balanced,
      constraints: { planCashLimitPiasters: 50000 },
    });
    expect(r.totals.allocatedBatches).toBe(1);
    expect(r.items[0].cutReason?.kind).toBe("cash");
    expect(r.bindingConstraints.some((b) => b.kind === "cash")).toBe(true);
  });

  it("الأوزان بتغيّر النتيجة فعلًا: خدمة عالية تنتج لطلب متذبذب والهامش الصرف يوقّف", () => {
    // توقّع ١٠، σ=١٠، مخزون ١٠: التشغيلة الإضافية مبيعاتها المتوقعة
    // صغيرة وفائضها كبير — هامش صرف يرفضها، خدمة عالية تقبلها.
    const items = [item({ id: "a", forecastQtyMilli: 10000, sigmaQtyMilli: 10000,
      stockQtyMilli: 10000, pricePiasters: 5000, unitCostPiasters: 6000 })];
    const marginOnly = decideTomorrow({ items, ingredients: [],
      weights: { margin: 1, service: 0, waste: 0, cash: 0 } });
    const serviceHeavy = decideTomorrow({ items, ingredients: [],
      weights: { margin: 0.2, service: 3, waste: 0, cash: 0 } });
    expect(marginOnly.items[0].allocatedBatches).toBe(0);
    expect(serviceHeavy.items[0].allocatedBatches).toBe(1);
  });

  it("تشغيلة قيمتها سالبة ما تتخصصش وسببها قيمة سالبة", () => {
    // سعر ٣٠ج وتكلفة وحدة ٤٠ج: كل وحدة خسارة مؤكدة
    const r = decideTomorrow({
      items: [item({ id: "loser", desiredBatches: 2, pricePiasters: 3000 })],
      ingredients: [], weights: balanced,
    });
    expect(r.items[0].allocatedBatches).toBe(0);
    expect(r.items[0].cutReason?.kind).toBe("negative-value");
  });

  it("حتمية: نفس مدخل = نفس مخرج حرفيًا", () => {
    const input = {
      items: [
        item({ id: "a", desiredBatches: 4, sigmaQtyMilli: 3000,
          ingredients: [{ ingredientId: "flour", qtyMilliPerBatch: 2000 }] }),
        item({ id: "b", desiredBatches: 4, pricePiasters: 15000, sigmaQtyMilli: 5000,
          ingredients: [{ ingredientId: "flour", qtyMilliPerBatch: 3000 }] }),
      ],
      ingredients: flour(9000), weights: balanced,
      constraints: { factoryBatchesPerDay: 5, planCashLimitPiasters: 30000 },
    };
    expect(decideTomorrow(input)).toEqual(decideTomorrow(input));
    expect(decideScenarios({ items: input.items, ingredients: input.ingredients,
      constraints: input.constraints }).map((s) => s.id))
      .toEqual(["balanced", "margin", "service-cash"]);
  });

  it("نقص الشراء للوصول للمرغوب بيتحسب بكمية وتكلفة", () => {
    // مرغوب تشغيلتين × ٥كجم = ١٠كجم، مخزون ٦كجم → نقص ٤كجم × ٣٠ج = ١٢٠ج
    const r = decideTomorrow({
      items: [item({ id: "a", desiredBatches: 2,
        ingredients: [{ ingredientId: "flour", qtyMilliPerBatch: 5000 }] })],
      ingredients: flour(6000), weights: balanced,
    });
    const g = r.ingredients.find((x) => x.id === "flour")!;
    expect(g.usedQtyMilli).toBe(5000);
    expect(g.purchaseShortfallQtyMilli).toBe(4000);
    expect(g.purchaseShortfallCostPiasters).toBe(12000);
  });

  it("ملتزم ما يتقصش بصمت: المستحيل يبان تعارض والملتزم مخصص", () => {
    // ملتزم تشغيلتين محتاج ١٠كجم والمخزون ٥كجم بس
    const r = decideTomorrow({
      items: [item({ id: "cake", desiredBatches: 1, committedBatches: 2,
        ingredients: [{ ingredientId: "flour", qtyMilliPerBatch: 5000 }] })],
      ingredients: flour(5000), weights: balanced,
    });
    expect(r.items[0].allocatedBatches).toBe(2);
    expect(r.conflicts).toEqual([{ kind: "ingredient", ingredientId: "flour",
      ingredientName: "دقيق", needed: 10000, available: 5000 }]);
  });

  it("ملتزم خاسر بيتخصص رغم القيمة السالبة، والاختياري الخاسر لا", () => {
    const r = decideTomorrow({
      items: [item({ id: "cake", desiredBatches: 2, committedBatches: 1, pricePiasters: 3000 })],
      ingredients: [], weights: balanced,
    });
    expect(r.items[0].allocatedBatches).toBe(1);
    expect(r.items[0].cutReason?.kind).toBe("negative-value");
  });

  it("قيمة حدّية متناقصة مع σ: تشغيلات أبعد من الطلب ما تتخصصش", () => {
    const r = decideTomorrow({
      items: [item({ id: "a", desiredBatches: 5, forecastQtyMilli: 10000,
        sigmaQtyMilli: 2000 })],
      ingredients: [], weights: balanced,
    });
    expect(r.items[0].allocatedBatches).toBeGreaterThanOrEqual(1);
    expect(r.items[0].allocatedBatches).toBeLessThan(5);
    expect(r.totals.expectedProfitPiasters).toBeGreaterThan(0);
  });
});

describe("حالة الخطة المعتمدة — SKIPPED بره شرط التنفيذ (٩٨)", () => {
  it("DONE + SKIPPED = منفذة، وكلها SKIPPED أو فيها PLANNED = معتمدة بس", () => {
    expect(planExecutionStatus([{ status: "DONE" }, { status: "SKIPPED" }])).toBe("EXECUTED");
    expect(planExecutionStatus([{ status: "SKIPPED" }])).toBe("APPROVED");
    expect(planExecutionStatus([{ status: "DONE" }, { status: "PLANNED" }])).toBe("APPROVED");
    expect(planExecutionStatus([])).toBe("APPROVED");
  });
});
